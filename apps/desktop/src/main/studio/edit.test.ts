import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { InstalledPackage } from '@rigbox/shared';
import { runPlan } from '../manage/actions';
import { composeSkillMd, type StudioPaths } from './create';
import { canEdit, editPlan, readSkill } from './edit';
import { withVersion } from './version';

let root: string;
let p: StudioPaths;
let dir: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'rigbox-edit-'));
  p = { home: path.join(root, 'home'), codexDir: path.join(root, 'home', '.codex'), dataDir: path.join(root, 'data') };
  dir = path.join(p.home, '.claude', 'skills', 'release-notes');
  fs.mkdirSync(path.join(dir, 'references'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'evals'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), md('# Old'));
  fs.writeFileSync(path.join(dir, 'references', 'style.md'), '# Style\n');
  fs.writeFileSync(path.join(dir, 'scripts', 'tag.sh'), 'git describe\n');
  fs.writeFileSync(path.join(dir, 'evals', 'triggers.json'), JSON.stringify({ version: 1, should: ['notes'], shouldNot: [] }));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const md = (body: string, name = 'release-notes') => composeSkillMd(name, 'Write release notes. Use before a release.', body);
const env = () => ({ codexDir: p.codexDir, backupDir: path.join(p.dataDir, 'backups') });
const pkg = (over: Partial<InstalledPackage> = {}): InstalledPackage => ({
  key: 'skill:local:x:release-notes',
  kind: 'skill',
  name: 'release-notes',
  sourceKind: 'local',
  sourceLocator: path.join(p.home, '.claude', 'skills'),
  originRepo: null,
  version: null,
  commit: null,
  description: '',
  installPath: dir,
  agents: ['claude-code'],
  enabled: null,
  readOnly: false,
  skills: [],
  scope: 'user',
  project: null,
  ...over,
});
const read = (rel: string) => fs.readFileSync(path.join(dir, rel), 'utf8');

describe('readSkill', () => {
  it('reads SKILL.md, references and test prompts, and lists the rest', () => {
    const s = readSkill(pkg());
    expect(s).toMatchObject({ name: 'release-notes', path: fs.realpathSync(dir), editable: true, skillMd: md('# Old') });
    expect(s.files).toEqual([{ path: 'references/style.md', text: '# Style\n' }]);
    expect(s.triggers).toEqual({ should: ['notes'], shouldNot: [] });
    expect(s.others).toEqual(['scripts/tag.sh']);
  });

  it('opens anything not made by hand as a copy', () => {
    expect(canEdit(pkg({ sourceKind: 'skills_sh' }))).toBe(false);
    expect(readSkill(pkg({ sourceKind: 'skills_sh' })).editable).toBe(false);
  });
});

describe('editPlan', () => {
  const req = { key: 'k', skillMd: md('# New'), files: [{ path: 'references/style.md', text: '# Style 2\n' }], triggers: { should: ['notes', 'changelog'], shouldNot: ['fix a bug'] } };

  it('saves over the folder, keeps other files, and undo puts the old one back', async () => {
    const { plan } = editPlan(p, pkg(), req);
    expect(plan.kind).toBe('edit');
    expect((await runPlan(plan, env())).ok).toBe(true);
    expect(read('SKILL.md')).toBe(withVersion(md('# New'), '1.0.1')); // saving an edit counts the version up
    expect(read('references/style.md')).toBe('# Style 2\n');
    expect(read('scripts/tag.sh')).toBe('git describe\n');
    expect(JSON.parse(read('evals/triggers.json'))).toEqual({ version: 1, ...req.triggers });
    expect((await runPlan({ ...plan, steps: plan.undo! }, env())).ok).toBe(true);
    expect(read('SKILL.md')).toBe(md('# Old'));
    expect(read('references/style.md')).toBe('# Style\n');
  });

  it('refuses a new name, a skill not made by hand, and leaves a test file in another shape alone', async () => {
    expect(() => editPlan(p, pkg(), { ...req, skillMd: md('# New', 'notes-writer') })).toThrow(/check/);
    expect(() => editPlan(p, pkg({ sourceKind: 'skills_sh' }), req)).toThrow(/copy/);
    fs.writeFileSync(path.join(dir, 'evals', 'triggers.json'), '[{"prompt":"x"}]');
    expect((await runPlan(editPlan(p, pkg(), req).plan, env())).ok).toBe(true);
    expect(read('evals/triggers.json')).toBe('[{"prompt":"x"}]');
  });
});
