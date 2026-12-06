import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import type { DraftRequest, SkillDraft, StudioEngine } from '@rigbox/shared';
import { resolveBin } from '../cli';
import { DraftError, draftOutput, SYSTEM, toDraft, userMessage, type Asked, type Installed } from './create';

// Writing the draft through an agent CLI the user already has signed in: Claude Code (`claude -p`)
// or Codex (`codex exec`). No API key, and the call counts against the user's own plan. Rigbox never
// reads their credentials; it only starts the program. Each run is shut in: a new, empty temporary
// folder, no saved session, none of the user's own config, and no way to change files (Claude Code:
// no tools at all; Codex: its read-only sandbox in that empty folder).

export type AgentBin = 'claude' | 'codex';

/** How to start the CLI: the program, and arguments that go before Rigbox's own. */
export interface AgentExe {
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

/** Where npm puts each CLI's real program next to its Windows .cmd shim. */
const NPM_PACKAGE: Record<AgentBin, { dir: string[]; exe: string[]; js: string[] }> = {
  claude: { dir: ['@anthropic-ai', 'claude-code'], exe: [path.join('bin', 'claude.exe'), 'claude.exe'], js: ['cli.js'] },
  codex: { dir: ['@openai', 'codex'], exe: [], js: [path.join('bin', 'codex.js')] },
};

/**
 * Finds the CLI. The prompt is free text, so it must run without a shell: npm's Windows .cmd shim
 * is followed to the program it starts instead of going through cmd.exe.
 */
export function findAgent(bin: AgentBin, env: NodeJS.ProcessEnv = process.env): AgentExe | null {
  const p = resolveBin(bin, env);
  if (!p) return null;
  if (!/\.(cmd|bat|ps1)$/i.test(p)) return { file: p, args: [] };
  const npm = NPM_PACKAGE[bin];
  const pkg = path.join(path.dirname(p), 'node_modules', ...npm.dir);
  for (const exe of npm.exe.map((x) => path.join(pkg, x))) if (isFile(exe)) return { file: exe, args: [] };
  // Electron runs a script as plain Node with ELECTRON_RUN_AS_NODE.
  for (const js of npm.js.map((x) => path.join(pkg, x))) if (isFile(js)) return { file: process.execPath, args: [js], env: { ELECTRON_RUN_AS_NODE: '1' } };
  return null;
}

export interface RunOutput {
  code: number | null;
  stdout: string;
  stderr: string;
}

export interface RunSpec {
  /** The arguments, given the run's own temporary folder (files are written there first). */
  args(dir: string): string[];
  /** Files to write into that folder before the run, such as a schema. */
  files?: Record<string, string>;
}

/** Runs the CLI once, with the input on stdin, working in an empty folder. */
export type AgentRun = (spec: RunSpec, input: string, signal?: AbortSignal) => Promise<RunOutput>;

const MAX_OUT = 8 * 1024 * 1024;

export function agentRunner(exe: AgentExe, timeoutMs = 5 * 60_000): AgentRun {
  return (spec, input, signal) =>
    new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new Error('cancelled'));
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigbox-studio-'));
      const cwd = path.join(dir, 'work');
      fs.mkdirSync(cwd);
      for (const [name, text] of Object.entries(spec.files ?? {})) fs.writeFileSync(path.join(dir, name), text);
      const env: NodeJS.ProcessEnv = { ...process.env, ...exe.env, NO_COLOR: '1' };
      delete env.CLAUDECODE; // started from inside a Claude Code session (development): still a fresh run
      const child = spawn(exe.file, [...exe.args, ...spec.args(dir)], { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      let done = false;
      const finish = (fn: () => void) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        fs.rmSync(dir, { recursive: true, force: true });
        fn();
      };
      const onAbort = () => {
        child.kill();
        finish(() => reject(new Error('cancelled')));
      };
      const timer = setTimeout(() => {
        child.kill();
        finish(() => reject(new Error('the agent did not answer in time')));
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

/** Makes every object closed and every property required, as strict structured output (Codex) wants. */
function strict(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strict);
  if (!node || typeof node !== 'object') return node;
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) if (k !== '$schema') o[k] = strict(v);
  if (o.type === 'object' && o.properties && typeof o.properties === 'object') {
    o.required = Object.keys(o.properties);
    o.additionalProperties = false;
  }
  return o;
}

/** A schema as the strict JSON Schema the CLIs take. */
export function jsonSchemaOf(schema: z.ZodType): string {
  return JSON.stringify(strict(z.toJSONSchema(schema)));
}

/** The draft schema as JSON Schema. */
export function draftJsonSchema(): string {
  return jsonSchemaOf(draftOutput);
}

const LOGIN = /not logged in|\/login|log ?in again|codex login|authenticat|invalid api key|unauthori[sz]ed|\b401\b|oauth/i;

const fail = (text: string, code: number | null): never => {
  if (LOGIN.test(text)) throw new DraftError('cli_login');
  throw new Error(text.slice(-600) || `exited with code ${code}`);
};

// ---- Claude Code ----

export function claudeArgs(system = SYSTEM, schema = draftJsonSchema()): string[] {
  return [
    '-p',
    '--output-format', 'json',
    '--model', 'sonnet',
    '--tools', '', // no tools at all: it can only write text
    '--setting-sources', '', // none of the user's settings, so none of their hooks or plugins
    '--strict-mcp-config', // and no MCP servers
    '--no-session-persistence',
    '--system-prompt', system,
    '--json-schema', schema,
  ];
}

const claudeResult = z.object({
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

/** The JSON lines of the output, last first. */
function jsonLines(stdout: string): unknown[] {
  const out: unknown[] = [];
  for (const line of stdout.trim().split(/\r?\n/).reverse()) {
    if (!line.trim().startsWith('{')) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* not JSON */
    }
  }
  return out;
}

/** One structured answer from Claude Code. */
export async function askClaude<T>(run: AgentRun, system: string, user: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<Asked<T>> {
  const json = jsonSchemaOf(schema);
  const out = await run({ args: () => claudeArgs(system, json) }, user, signal);
  const r = jsonLines(out.stdout)
    .map((x) => claudeResult.safeParse(x))
    .find((x) => x.success)?.data;
  if (!r) return fail(`${out.stderr}\n${out.stdout}`.trim(), out.code);
  if (r.is_error || (r.subtype && r.subtype !== 'success')) {
    const msg = r.result ?? r.subtype ?? 'error';
    if (/structured_output/.test(r.subtype ?? '')) throw new DraftError('bad_output');
    return fail(msg, out.code);
  }
  const parsed = schema.safeParse(r.structured_output);
  if (!parsed.success) throw new DraftError('bad_output');
  const u = r.usage ?? {};
  const input = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
  const model = Object.keys(r.modelUsage ?? {})[0] ?? 'sonnet';
  return { data: parsed.data, model, engine: 'claude', usage: { inputTokens: input, outputTokens: u.output_tokens ?? 0, usd: r.total_cost_usd ?? 0 } };
}

export async function draftWithClaude(run: AgentRun, req: DraftRequest, installed: Installed[], signal?: AbortSignal): Promise<SkillDraft> {
  const a = await askClaude(run, SYSTEM, userMessage(req, installed), draftOutput, signal);
  return toDraft(a.data, a.model, 'claude', a.usage);
}

// ---- Codex ----

export function codexArgs(dir: string): string[] {
  return [
    'exec',
    '--ephemeral', // no saved session
    '--skip-git-repo-check', // the empty folder is not a repository
    '--ignore-user-config', // none of the user's config.toml (MCP servers, profiles); sign-in still works
    '--ignore-rules',
    '--sandbox', 'read-only', // it may look around the empty folder, never change anything
    '--color', 'never',
    '--json',
    '--output-schema', path.join(dir, 'schema.json'),
    '-', // the prompt comes on stdin
  ];
}

const codexEvent = z.object({
  type: z.string(),
  item: z.object({ type: z.string(), text: z.string().optional() }).optional(),
  usage: z.object({ input_tokens: z.number().optional(), cached_input_tokens: z.number().optional(), output_tokens: z.number().optional() }).optional(),
  message: z.string().optional(),
  error: z.object({ message: z.string().optional() }).optional(),
});

/** One structured answer from Codex. It has no separate system prompt here: the instructions go first in the one message. */
export async function askCodex<T>(run: AgentRun, system: string, user: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<Asked<T>> {
  const prompt = `${system}\n\nAnswer only with the JSON the output schema describes. Do not run commands or read files: everything you need is below.\n\n${user}`;
  const out = await run({ args: codexArgs, files: { 'schema.json': jsonSchemaOf(schema) } }, prompt, signal);
  const events = jsonLines(out.stdout)
    .map((x) => codexEvent.safeParse(x))
    .flatMap((x) => (x.success ? [x.data] : []));
  const failed = events.find((e) => e.type === 'error' || e.type === 'turn.failed');
  const message = events.find((e) => e.type === 'item.completed' && e.item?.type === 'agent_message')?.item?.text;
  if (!message) return fail(failed?.message ?? failed?.error?.message ?? `${out.stderr}\n${out.stdout}`.trim(), out.code);
  let json: unknown;
  try {
    json = JSON.parse(message);
  } catch {
    throw new DraftError('bad_output');
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) throw new DraftError('bad_output');
  const u = events.find((e) => e.type === 'turn.completed')?.usage ?? {};
  return { data: parsed.data, model: 'Codex', engine: 'codex', usage: { inputTokens: u.input_tokens ?? 0, outputTokens: u.output_tokens ?? 0, usd: 0 } };
}

export async function draftWithCodex(run: AgentRun, req: DraftRequest, installed: Installed[], signal?: AbortSignal): Promise<SkillDraft> {
  const a = await askCodex(run, SYSTEM, userMessage(req, installed), draftOutput, signal);
  return toDraft(a.data, a.model, 'codex', a.usage);
}

/** A way to ask for one structured answer, on whichever engine the Studio uses. */
export type Ask = <T>(system: string, user: string, schema: z.ZodType<T>) => Promise<Asked<T>>;

export function cliAsker(engine: Exclude<StudioEngine, 'api'>, run: AgentRun, signal?: AbortSignal): Ask {
  return (system, user, schema) => (engine === 'claude' ? askClaude(run, system, user, schema, signal) : askCodex(run, system, user, schema, signal));
}
