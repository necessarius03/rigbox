import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { claudeArgs, codexArgs, draftJsonSchema, draftWithClaude, draftWithCodex, findAgent, type AgentRun, type RunOutput, type RunSpec } from './agentCli';
import { composeSkillMd, DraftError } from './create';

const req = { purpose: 'Release notes from merged PRs', examples: ['write the notes'], notes: '' };
const output = {
  name: 'release-notes',
  description: 'Write release notes from merged PRs.',
  instructions: '# Release notes\n\nRead the PRs.',
  references: [{ file: 'style.md', content: '# Style' }],
  triggers: { should: ['write the notes'], should_not: ['fix a bug'] },
  suggestions: [],
};
const fake = (out: Partial<RunOutput>, seen: { args: string[]; input: string; spec: RunSpec }[] = []): AgentRun =>
  async (spec, input) => {
    seen.push({ args: spec.args('/tmp/run'), input, spec });
    return { code: 0, stdout: '', stderr: '', ...out };
  };
const result = (r: Record<string, unknown>) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, ...r });

describe('claudeArgs', () => {
  it('runs print mode with no tools, no user settings or MCP, no saved session, and the draft schema', () => {
    const a = claudeArgs();
    const val = (flag: string) => a[a.indexOf(flag) + 1];
    expect(a[0]).toBe('-p');
    expect(val('--tools')).toBe('');
    expect(val('--setting-sources')).toBe('');
    expect(a).toContain('--strict-mcp-config');
    expect(a).toContain('--no-session-persistence');
    expect(val('--output-format')).toBe('json');
    expect(JSON.parse(val('--json-schema')!)).toMatchObject({ type: 'object', required: expect.arrayContaining(['name', 'description', 'instructions']) });
    expect(draftJsonSchema()).not.toContain('$schema');
  });
});

describe('draftWithClaude', () => {
  it('reads the structured output, the tokens and the model', async () => {
    const seen: { args: string[]; input: string; spec: RunSpec }[] = [];
    const d = await draftWithClaude(
      fake({ stdout: result({ structured_output: output, total_cost_usd: 0.03, usage: { input_tokens: 2, cache_creation_input_tokens: 1400, output_tokens: 900 }, modelUsage: { 'claude-sonnet-5-5': {} } }) }, seen),
      req,
      [{ name: 'pdf', description: 'Work with PDFs' }],
    );
    expect(d.skillMd).toBe(composeSkillMd('release-notes', 'Write release notes from merged PRs.', '# Release notes\n\nRead the PRs.'));
    expect(d.files).toEqual([{ path: 'references/style.md', text: '# Style\n' }]);
    expect(d).toMatchObject({ engine: 'claude', model: 'claude-sonnet-5-5', usage: { inputTokens: 1402, outputTokens: 900, usd: 0.03 } });
    // The request goes on stdin, not on the command line.
    expect(seen[0]!.input).toContain('pdf: Work with PDFs');
    expect(seen[0]!.args.join(' ')).not.toContain('Release notes from merged PRs');
  });

  it('says when Claude Code is not signed in', async () => {
    await expect(draftWithClaude(fake({ stdout: result({ is_error: true, result: 'Not logged in · Please run /login' }) }), req, [])).rejects.toThrow('cli_login');
    await expect(draftWithClaude(fake({ code: 1, stderr: 'Invalid API key · Please run /login' }), req, [])).rejects.toThrow(DraftError);
  });

  it('refuses output that does not fit the schema, and passes other errors on', async () => {
    await expect(draftWithClaude(fake({ stdout: result({ structured_output: { name: 'x' } }) }), req, [])).rejects.toThrow('bad_output');
    await expect(draftWithClaude(fake({ stdout: result({ subtype: 'error_max_structured_output_retries', is_error: true }) }), req, [])).rejects.toThrow('bad_output');
    await expect(draftWithClaude(fake({ stdout: result({ is_error: true, result: 'API Error: 529 Overloaded' }) }), req, [])).rejects.toThrow('Overloaded');
  });
});

describe('findClaude', () => {
  it('follows an npm .cmd shim to the program, never cmd.exe', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigbox-bin-'));
    try {
      const env = { PATH: dir, PATHEXT: '.EXE;.CMD' };
      expect(findAgent('claude', env)).toBeNull();
      const shim = process.platform === 'win32' ? 'claude.cmd' : 'claude';
      fs.writeFileSync(path.join(dir, shim), '');
      if (process.platform !== 'win32') {
        expect(findAgent('claude', env)).toEqual({ file: path.join(dir, 'claude'), args: [] });
        return;
      }
      expect(findAgent('claude', env)).toBeNull(); // a shim with nothing behind it
      const pkg = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code');
      fs.mkdirSync(pkg, { recursive: true });
      fs.writeFileSync(path.join(pkg, 'cli.js'), '');
      expect(findAgent('claude', env)).toEqual({ file: process.execPath, args: [path.join(pkg, 'cli.js')], env: { ELECTRON_RUN_AS_NODE: '1' } });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('draftWithCodex', () => {
  const events = (...e: Record<string, unknown>[]) => e.map((x) => JSON.stringify(x)).join('\n');

  it('runs exec ephemeral, read-only, without the user config, with the schema written next to the run', async () => {
    const a = codexArgs('/tmp/run');
    expect(a.slice(0, 1)).toEqual(['exec']);
    expect(a).toEqual(expect.arrayContaining(['--ephemeral', '--ignore-user-config', '--skip-git-repo-check', '--json', '-']));
    expect(a[a.indexOf('--sandbox') + 1]).toBe('read-only');
    expect(a[a.indexOf('--output-schema') + 1]).toMatch(/schema\.json$/);
    // Strict output: every object closed, every property required.
    const schema = JSON.parse(draftJsonSchema()) as { additionalProperties: boolean; required: string[]; properties: Record<string, unknown> };
    expect(schema.additionalProperties).toBe(false);
    expect(schema.required.sort()).toEqual(Object.keys(schema.properties).sort());
  });

  it('reads the last agent message and the usage', async () => {
    const seen: { args: string[]; input: string; spec: RunSpec }[] = [];
    const d = await draftWithCodex(
      fake(
        {
          stdout: events(
            { type: 'thread.started' },
            { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(output) } },
            { type: 'turn.completed', usage: { input_tokens: 15000, cached_input_tokens: 0, output_tokens: 800 } },
          ),
        },
        seen,
      ),
      req,
      [],
    );
    expect(d).toMatchObject({ engine: 'codex', model: 'Codex', usage: { inputTokens: 15000, outputTokens: 800, usd: 0 } });
    expect(d.files.map((f) => f.path)).toEqual(['references/style.md']);
    expect(seen[0]!.spec.files?.['schema.json']).toBe(draftJsonSchema());
    expect(seen[0]!.input).toContain('Release notes from merged PRs');
  });

  it('says when Codex is not signed in, and refuses output that is not the draft', async () => {
    await expect(draftWithCodex(fake({ code: 1, stdout: events({ type: 'error', message: 'Not logged in. Run codex login.' }) }), req, [])).rejects.toThrow('cli_login');
    await expect(
      draftWithCodex(fake({ stdout: events({ type: 'item.completed', item: { type: 'agent_message', text: 'Sure! Here is your skill.' } }) }), req, []),
    ).rejects.toThrow('bad_output');
  });
});
