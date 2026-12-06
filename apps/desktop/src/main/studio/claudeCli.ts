import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { DraftRequest, SkillDraft } from '@rigbox/shared';
import { resolveBin } from '../cli';
import { DraftError, draftOutput, SYSTEM, toDraft, userMessage, type Installed } from './create';

// Writing the draft through the installed Claude Code CLI (`claude -p`), on the user's own login:
// no API key, and the call counts against their Claude plan. Rigbox never reads their credentials;
// it only starts the program. The run is shut in: an empty temporary folder, no tools (so it cannot
// read or write files or run commands), none of the user's settings, hooks, plugins or MCP servers,
// and no saved session.

/** How to start `claude`: the program, and arguments that go before Rigbox's own. */
export interface ClaudeExe {
  file: string;
  args: string[];
  env?: Record<string, string>;
}

const isFile = (p: string) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

/**
 * Finds `claude`. The prompt and schema are free text, so it must run without a shell: npm's
 * Windows .cmd shim is followed to the program it starts instead of going through cmd.exe.
 */
export function findClaude(env: NodeJS.ProcessEnv = process.env): ClaudeExe | null {
  const p = resolveBin('claude', env);
  if (!p) return null;
  if (!/\.(cmd|bat|ps1)$/i.test(p)) return { file: p, args: [] };
  const pkg = path.join(path.dirname(p), 'node_modules', '@anthropic-ai', 'claude-code');
  for (const exe of [path.join(pkg, 'bin', 'claude.exe'), path.join(pkg, 'claude.exe')]) if (isFile(exe)) return { file: exe, args: [] };
  const js = path.join(pkg, 'cli.js');
  // Electron runs a script as plain Node with ELECTRON_RUN_AS_NODE.
  if (isFile(js)) return { file: process.execPath, args: [js], env: { ELECTRON_RUN_AS_NODE: '1' } };
  return null;
}

export interface RunOutput {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs the CLI once, with the input on stdin. */
export type ClaudeRun = (args: string[], input: string, signal?: AbortSignal) => Promise<RunOutput>;

const MAX_OUT = 8 * 1024 * 1024;

export function claudeRunner(exe: ClaudeExe, timeoutMs = 5 * 60_000): ClaudeRun {
  return (args, input, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new Error('cancelled'));
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'rigbox-studio-'));
      const env: NodeJS.ProcessEnv = { ...process.env, ...exe.env, NO_COLOR: '1' };
      delete env.CLAUDECODE; // started from inside a Claude Code session (development): still a fresh run
      const child = spawn(exe.file, [...exe.args, ...args], { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      let done = false;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        fs.rmSync(cwd, { recursive: true, force: true });
        fn();
      };
      const onAbort = () => {
        child.kill();
        finish(() => reject(new Error('cancelled')));
      };
      const timer = setTimeout(() => {
        child.kill();
        finish(() => reject(new Error('Claude Code did not answer in time')));
      }, timeoutMs);
      signal?.addEventListener('abort', onAbort);
      child.stdout.on('data', (b: Buffer) => {
        if (stdout.length < MAX_OUT) stdout += b.toString('utf8');
      });
      child.stderr.on('data', (b: Buffer) => {
        if (stderr.length < 64 * 1024) stderr += b.toString('utf8');
      });
      child.on('error', (e) => finish(() => reject(e)));
      child.on('close', (code) => finish(() => resolve({ code, stdout, stderr })));
      child.stdin.on('error', () => {}); // the program may exit before reading it all
      child.stdin.end(input);
    });
}

/** The draft schema as JSON Schema, for --json-schema. */
export function draftJsonSchema(): string {
  const { $schema: _, ...schema } = z.toJSONSchema(draftOutput) as Record<string, unknown>;
  return JSON.stringify(schema);
}

export function cliArgs(): string[] {
  return [
    '-p',
    '--output-format', 'json',
    '--model', 'sonnet',
    '--tools', '', // no tools at all: it can only write text
    '--setting-sources', '', // none of the user's settings, so none of their hooks or plugins
    '--strict-mcp-config', // and no MCP servers
    '--no-session-persistence',
    '--system-prompt', SYSTEM,
    '--json-schema', draftJsonSchema(),
  ];
}

const resultSchema = z.object({
  is_error: z.boolean().optional(),
  subtype: z.string().optional(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(),
  total_cost_usd: z.number().optional(),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().optional(),
      cache_read_input_tokens: z.number().optional(),
    })
    .optional(),
  modelUsage: z.record(z.string(), z.unknown()).optional(),
});

const LOGIN = /not logged in|\/login|log ?in again|authenticat|invalid api key|oauth/i;

/** The last line of the output that is the JSON result. */
function parseResult(stdout: string) {
  const lines = stdout.trim().split(/\r?\n/).reverse();
  for (const line of lines) {
    if (!line.trim().startsWith('{')) continue;
    try {
      const r = resultSchema.safeParse(JSON.parse(line));
      if (r.success) return r.data;
    } catch {
      /* not JSON */
    }
  }
  return null;
}

export async function draftSkillCli(run: ClaudeRun, req: DraftRequest, installed: Installed[], signal?: AbortSignal): Promise<SkillDraft> {
  const out = await run(cliArgs(), userMessage(req, installed), signal);
  const r = parseResult(out.stdout);
  if (!r) {
    const text = `${out.stderr}\n${out.stdout}`.trim();
    if (LOGIN.test(text)) throw new DraftError('cli_login');
    throw new Error(text.slice(-600) || `claude exited with code ${out.code}`);
  }
  if (r.is_error || (r.subtype && r.subtype !== 'success')) {
    const msg = r.result ?? r.subtype ?? 'error';
    if (LOGIN.test(msg)) throw new DraftError('cli_login');
    if (/structured_output/.test(r.subtype ?? '')) throw new DraftError('bad_output');
    throw new Error(msg.slice(0, 600));
  }
  const parsed = draftOutput.safeParse(r.structured_output);
  if (!parsed.success) throw new DraftError('bad_output');
  const u = r.usage ?? {};
  const input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
  const model = Object.keys(r.modelUsage ?? {})[0] ?? 'sonnet';
  return toDraft(parsed.data, model, 'cli', { inputTokens: input, outputTokens: u.output_tokens ?? 0, usd: r.total_cost_usd ?? 0 });
}
