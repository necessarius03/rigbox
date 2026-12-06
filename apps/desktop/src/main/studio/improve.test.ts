import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import type { ImproveRequest } from '@rigbox/shared';
import type { Ask } from './agentCli';
import { applyImprovement, improveMessage, improveSkill, scorePrompts, scoreTriggers, splitSkillMd, withDescription } from './improve';

const SKILL = `---
name: changelog-entry
description: Add an entry to CHANGELOG.md.
license: MIT
metadata:
  owner: me
---

# Changelog entry

Write one line.
`;

const fm = (md: string) => parseYaml(md.split('---')[1]!) as Record<string, unknown>;
const req: ImproveRequest = {
  skillMd: SKILL,
  files: [{ path: 'references/style.md', text: 'old style\n' }],
  triggers: { should: ['update the changelog'], shouldNot: ['write release notes for v2'] },
  instruction: '',
  failing: { should: [], shouldNot: ['write release notes for v2'] },
  language: 'vi',
};
const asked = <T,>(data: unknown): Ask => (async () => ({ data: data as T, model: 'm', engine: 'claude', usage: { inputTokens: 1, outputTokens: 2, usd: 0 } })) as Ask;

describe('withDescription', () => {
  it('changes the description and body and keeps every other field', () => {
    const md = withDescription(SKILL, 'New: "quoted" text', '# New body');
    expect(fm(md)).toEqual({ name: 'changelog-entry', description: 'New: "quoted" text', license: 'MIT', metadata: { owner: 'me' } });
    expect(splitSkillMd(md).body.trim()).toBe('# New body');
  });
});

describe('applyImprovement', () => {
  it('keeps the file as it is when nothing in SKILL.md changed', () => {
    const { description, body } = splitSkillMd(SKILL);
    const r = applyImprovement(req, { description, instructions: body, files: [], remove: [], changes: [], summary: '' });
    expect(r.skillMd).toBe(SKILL);
    expect(r.files).toEqual(req.files);
  });

  it('adds, rewrites and removes references with safe names', () => {
    const r = applyImprovement(req, {
      description: 'Better.',
      instructions: '# Body',
      files: [
        { file: 'examples.md', content: 'ex' },
        { file: '../../etc/passwd', content: 'x' },
      ],
      remove: ['style.md'],
      changes: [{ part: 'examples.md', reason: 'Thêm ví dụ.' }],
      summary: 'ok',
    });
    expect(r.files.map((f) => f.path)).toEqual(['references/examples.md', 'references/etc-passwd.md']);
    expect(r.changes).toEqual([{ part: 'references/examples.md', reason: 'Thêm ví dụ.' }]);
    expect(fm(r.skillMd).description).toBe('Better.');
  });
});

describe('improveSkill', () => {
  it('sends the skill, the failing prompts and the answer language', async () => {
    let sent = '';
    const ask: Ask = (async (_s: string, user: string) => {
      sent = user;
      return { data: { description: 'D', instructions: 'B', files: [], remove: [], changes: [], summary: 's' }, model: 'm', engine: 'codex', usage: { inputTokens: 0, outputTokens: 0, usd: 0 } };
    }) as Ask;
    const r = await improveSkill(ask, req);
    expect(sent).toContain('<reference file="style.md">');
    expect(sent).toContain('Picked, but should not be:\n- write release notes for v2');
    expect(sent).toContain('<answer_language>\nVietnamese');
    expect(r.engine).toBe('codex');
    expect(improveMessage({ ...req, failing: null })).not.toContain('gets_wrong');
  });

  it('refuses a SKILL.md without frontmatter', async () => {
    await expect(improveSkill(asked({}), { ...req, skillMd: '# no frontmatter' })).rejects.toThrow('no_frontmatter');
  });
});

describe('scoreTriggers', () => {
  it('maps the numbered picks back to each list', async () => {
    const triggers = { should: ['a', 'b', 'c'], shouldNot: ['x'] };
    expect(scorePrompts(triggers).map((p) => p.text)).toEqual(['a', 'x', 'b', 'c']);
    // 1 a: picked, 2 x: picked (wrong), 3 b: another skill, 4 c: missing
    const s = await scoreTriggers(
      asked({ picks: [{ n: 1, skill: 'Changelog-Entry' }, { n: 2, skill: 'changelog-entry' }, { n: 3, skill: 'release-notes' }] }),
      { skillMd: SKILL, triggers },
      [{ name: 'release-notes', description: 'Release notes.' }],
    );
    expect(s.should).toEqual([true, false, false]);
    expect(s.shouldNot).toEqual([true]);
    expect(s.description).toBe('Add an entry to CHANGELOG.md.');
  });
});
