import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { parse as parseYaml } from 'yaml';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runPlan } from '../manage/actions';
import { checkDraft, composeSkillMd, DraftError, draftSkill, savePlan, type StudioPaths } from './create';

let root: string;
let p: StudioPaths;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'rigbox-studio-'));
  p = { home: path.join(root, 'home'), codexDir: path.join(root, 'home', '.codex'), dataDir: path.join(root, 'data') };
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const env = () => ({ codexDir: p.codexDir, backupDir: path.join(p.dataDir, 'backups') });
const md = composeSkillMd('release-notes', 'Write release notes: "since the last tag". Use before a release.', '# Release notes\n\n1. Read the merged PRs.');
const triggers = { should: ['write the release notes'], shouldNot: ['fix this bug'] };

describe('composeSkillMd', () => {
  it('writes frontmatter any text is safe in', () => {
    const fm = /^---\n([\s\S]*?)\n---\n\n# Release notes/.exec(md);
    expect(parseYaml(fm![1]!)).toEqual({ name: 'release-notes', description: 'Write release notes: "since the last tag". Use before a release.', metadata: { version: '1.0.0' } });
  });
});

describe('checkDraft', () => {
  it('passes a proper draft and says where each target puts it', () => {
    const c = checkDraft(p, md, []);
    expect(c.ok).toBe(true);
    expect(c.paths).toEqual({
      claude: path.join(p.home, '.claude', 'skills', 'release-notes'),
      codex: path.join(p.codexDir, 'skills', 'release-notes'),
      both: path.join(p.home, '.agents', 'skills', 'release-notes'),
    });
    expect(c.taken).toEqual([]);
  });

  it('flags a bad name, a key pasted in, and a name already taken', () => {
    expect(checkDraft(p, composeSkillMd('Release Notes', 'x', 'y'), []).paths).toBeNull();
    const leaked = checkDraft(p, md, [{ path: 'references/env.md', text: `KEY=sk-ant-api03-${'a'.repeat(40)}` }]);
    expect(leaked.problems).toContainEqual({ level: 'error', code: 'secret_text', params: { file: 'references/env.md', line: '1', kind: 'anthropic' } });
    fs.mkdirSync(path.join(p.home, '.claude', 'skills', 'release-notes'), { recursive: true });
    // Taken for Claude Code, and for "both" too, since that links into the same place.
    expect(checkDraft(p, md, []).taken).toEqual(['claude', 'both']);
  });
});

describe('savePlan', () => {
  it('saves for Claude Code, and undo moves it to the trash', async () => {
    const plan = savePlan(p, { skillMd: md, files: [{ path: 'references/style.md', text: '# Style\n' }], triggers, target: 'claude' });
    expect(plan.kind).toBe('create');
    expect((await runPlan(plan, env())).ok).toBe(true);
    const dir = path.join(p.home, '.claude', 'skills', 'release-notes');
    expect(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8')).toBe(md);
    expect(fs.readFileSync(path.join(dir, 'references', 'style.md'), 'utf8')).toBe('# Style\n');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'evals', 'triggers.json'), 'utf8'))).toEqual({ version: 1, ...triggers });

    expect((await runPlan({ ...plan, steps: plan.undo!, undo: null }, env())).ok).toBe(true);
    expect(fs.existsSync(dir)).toBe(false);
    expect(fs.readdirSync(path.join(p.dataDir, 'trash'))).toHaveLength(1);
  });

  it('saves for both agents: ~/.agents/skills plus a link for Claude Code', async () => {
    const plan = savePlan(p, { skillMd: md, files: [], triggers, target: 'both' });
    expect((await runPlan(plan, env())).ok).toBe(true);
    const link = path.join(p.home, '.claude', 'skills', 'release-notes');
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(path.join(link, 'SKILL.md'))).toBe(true);
    expect((await runPlan({ ...plan, steps: plan.undo!, undo: null }, env())).ok).toBe(true);
    expect(fs.existsSync(link)).toBe(false);
    expect(fs.existsSync(path.join(p.home, '.agents', 'skills', 'release-notes'))).toBe(false);
  });

  it('refuses a draft that fails the check or a taken name', () => {
    expect(() => savePlan(p, { skillMd: '# no frontmatter', files: [], triggers, target: 'claude' })).toThrow(/check/);
    fs.mkdirSync(path.join(p.codexDir, 'skills', 'release-notes'), { recursive: true });
    expect(() => savePlan(p, { skillMd: md, files: [], triggers, target: 'codex' })).toThrow(/already/);
  });
});

describe('draftSkill', () => {
  const fake = (reply: Record<string, unknown>, seen: unknown[] = []) =>
    ({
      beta: {
        messages: {
          parse: async (params: unknown) => {
            seen.push(params);
            return reply;
          },
        },
      },
    }) as unknown as Anthropic;

  const output = {
    name: 'release-notes',
    description: 'Write release notes from merged PRs.',
    instructions: '# Release notes\n\nRead the PRs.',
    references: [{ file: 'Style Guide.md', content: '# Style' }, { file: '../../etc/passwd', content: 'x' }, { file: 'style-guide.md', content: 'dup' }],
    triggers: { should: [' write the notes ', ''], should_not: ['fix a bug'] },
    suggestions: ['Add a script to list PRs.'],
  };

  it('turns the model output into a draft, with safe reference names and the cost', async () => {
    const seen: unknown[] = [];
    const d = await draftSkill(
      fake({ stop_reason: 'end_turn', model: 'claude-sonnet-5-5', parsed_output: output, usage: { input_tokens: 1000, output_tokens: 2000 } }, seen),
      { purpose: 'Release notes from merged PRs', examples: ['write the notes'], notes: '' },
      [{ name: 'pdf', description: 'Work with PDFs' }],
    );
    expect(d.skillMd).toBe(composeSkillMd('release-notes', 'Write release notes from merged PRs.', '# Release notes\n\nRead the PRs.'));
    expect(d.files.map((f) => f.path)).toEqual(['references/Style-Guide.md', 'references/etc-passwd.md', 'references/style-guide.md']);
    expect(d.triggers).toEqual({ should: ['write the notes'], shouldNot: ['fix a bug'] });
    expect(d.usage.usd).toBeCloseTo((1000 * 2 + 2000 * 10) / 1e6);
    const sent = JSON.stringify(seen[0]);
    expect(sent).toContain('pdf: Work with PDFs');
    expect(sent).toContain('"fallbacks":"default"');
  });

  it('says why when there is no usable draft', async () => {
    const req = { purpose: 'Release notes from merged PRs', examples: [], notes: '' };
    await expect(draftSkill(fake({ stop_reason: 'refusal', parsed_output: null, usage: {} }), req, [])).rejects.toThrow(DraftError);
    await expect(draftSkill(fake({ stop_reason: 'max_tokens', parsed_output: null, usage: {} }), req, [])).rejects.toThrow('too_long');
    await expect(draftSkill(fake({ stop_reason: 'end_turn', parsed_output: null, usage: {} }), req, [])).rejects.toThrow('bad_output');
  });
});
