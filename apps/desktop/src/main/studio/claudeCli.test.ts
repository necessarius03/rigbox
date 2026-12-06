import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cliArgs, draftJsonSchema, draftSkillCli, findClaude, type ClaudeRun, type RunOutput } from './claudeCli';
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
const fake = (out: Partial<RunOutput>, seen: { args: string[]; input: string }[] = []): ClaudeRun =>
  async (args, input) => {
    seen.push({ args, input });
    return { code: 0, stdout: '', stderr: '', ...out };
  };
const result = (r: Record<string, unknown>) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, ...r });

describe('cliArgs', () => {
  it('runs print mode with no tools, no user settings or MCP, no saved session, and the draft schema', () => {
    const a = cliArgs();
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

describe('draftSkillCli', () => {
  it('reads the structured output, the tokens and the model', async () => {
    const seen: { args: string[]; input: string }[] = [];
    const d = await draftSkillCli(
      fake({ stdout: result({ structured_output: output, total_cost_usd: 0.03, usage: { input_tokens: 2, cache_creation_input_tokens: 1400, output_tokens: 900 }, modelUsage: { 'claude-sonnet-5-5': {} } }) }, seen),
      req,
      [{ name: 'pdf', description: 'Work with PDFs' }],
    );
    expect(d.skillMd).toBe(composeSkillMd('release-notes', 'Write release notes from merged PRs.', '# Release notes\n\nRead the PRs.'));
    expect(d.files).toEqual([{ path: 'references/style.md', text: '# Style\n' }]);
    expect(d).toMatchObject({ engine: 'cli', model: 'claude-sonnet-5-5', usage: { inputTokens: 1402, outputTokens: 900, usd: 0.03 } });
    // The request goes on stdin, not on the command line.
    expect(seen[0]!.input).toContain('pdf: Work with PDFs');
    expect(seen[0]!.args.join(' ')).not.toContain('Release notes from merged PRs');
  });

  it('says when Claude Code is not signed in', async () => {
    await expect(draftSkillCli(fake({ stdout: result({ is_error: true, result: 'Not logged in · Please run /login' }) }), req, [])).rejects.toThrow('cli_login');
    await expect(draftSkillCli(fake({ code: 1, stderr: 'Invalid API key · Please run /login' }), req, [])).rejects.toThrow(DraftError);
  });

  it('refuses output that does not fit the schema, and passes other errors on', async () => {
    await expect(draftSkillCli(fake({ stdout: result({ structured_output: { name: 'x' } }) }), req, [])).rejects.toThrow('bad_output');
    await expect(draftSkillCli(fake({ stdout: result({ subtype: 'error_max_structured_output_retries', is_error: true }) }), req, [])).rejects.toThrow('bad_output');
    await expect(draftSkillCli(fake({ stdout: result({ is_error: true, result: 'API Error: 529 Overloaded' }) }), req, [])).rejects.toThrow('Overloaded');
  });
});

describe('findClaude', () => {
  it('follows an npm .cmd shim to the program, never cmd.exe', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigbox-bin-'));
    try {
      const env = { PATH: dir, PATHEXT: '.EXE;.CMD' };
      expect(findClaude(env)).toBeNull();
      const shim = process.platform === 'win32' ? 'claude.cmd' : 'claude';
      fs.writeFileSync(path.join(dir, shim), '');
      if (process.platform !== 'win32') {
        expect(findClaude(env)).toEqual({ file: path.join(dir, 'claude'), args: [] });
        return;
      }
      expect(findClaude(env)).toBeNull(); // a shim with nothing behind it
      const pkg = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code');
      fs.mkdirSync(pkg, { recursive: true });
      fs.writeFileSync(path.join(pkg, 'cli.js'), '');
      expect(findClaude(env)).toEqual({ file: process.execPath, args: [path.join(pkg, 'cli.js')], env: { ELECTRON_RUN_AS_NODE: '1' } });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
