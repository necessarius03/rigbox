import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkSkill } from './check';
import { generatedFiles, installCommand, marketplaceJson, marketplaceName } from './generate';
import { unzip, zip } from './zip';

const dirs: string[] = [];
function skill(name: string, files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rigbox-pub-'));
  dirs.push(root);
  const dir = path.join(root, name);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const md = (fm: string, body = '# Hi\n') => `---\n${fm}\n---\n\n${body}`;
const codes = (dir: string) => checkSkill('k', dir).problems.map((p) => `${p.level}:${p.code}`);

describe('checkSkill', () => {
  it('passes a proper skill and lists its files', () => {
    const dir = skill('pdf-tools', { 'SKILL.md': md('name: pdf-tools\ndescription: Fill PDF forms. Use when the user has a PDF.'), 'scripts/fill.py': 'print(1)\n' });
    const c = checkSkill('k', dir);
    expect(c.ok).toBe(true);
    expect(c.problems).toEqual([]);
    expect(c.files.map((f) => f.path)).toEqual(['SKILL.md', 'scripts/fill.py']);
    expect(c.name).toBe('pdf-tools');
  });

  it('wants a kebab-case name that matches the folder, and a description', () => {
    expect(codes(skill('PdfTools', { 'SKILL.md': md('name: PdfTools') }))).toEqual(['error:name_format', 'error:no_description']);
    expect(codes(skill('pdf', { 'SKILL.md': md('name: pdf-tools\ndescription: x') }))).toEqual(['error:name_folder']);
    expect(codes(skill('pdf', { 'SKILL.md': '# no frontmatter' }))).toEqual(['error:no_frontmatter']);
    expect(codes(skill('pdf', { 'README.md': 'x' }))).toEqual(['error:no_skill_md']);
    expect(codes(skill('claude-helper', { 'SKILL.md': md('name: claude-helper\ndescription: x') }))).toEqual(['warn:name_reserved']);
  });

  it('blocks secret files and keys in text, but not templates', () => {
    const dir = skill('s', {
      'SKILL.md': md('name: s\ndescription: x'),
      '.env': 'TOKEN=1',
      '.env.example': 'TOKEN=',
      'ref/notes.md': `use key sk-ant-api03-${'a'.repeat(40)} here`,
    });
    const c = checkSkill('k', dir);
    expect(c.ok).toBe(false);
    expect(c.problems).toEqual([
      { level: 'error', code: 'secret_file', params: { file: '.env' } },
      { level: 'error', code: 'secret_text', params: { file: 'ref/notes.md', line: '1', kind: 'anthropic' } },
    ]);
  });

  it('leaves out .git and node_modules, saying so for node_modules', () => {
    const dir = skill('s', { 'SKILL.md': md('name: s\ndescription: x'), '.git/HEAD': 'x', 'node_modules/a/index.js': 'x' });
    const c = checkSkill('k', dir);
    expect(c.files.map((f) => f.path)).toEqual(['SKILL.md']);
    expect(c.problems).toEqual([{ level: 'warn', code: 'skipped', params: { file: 'node_modules' } }]);
    expect(c.ok).toBe(true);
  });
});

describe('generated files', () => {
  const info = { owner: 'sam', repo: 'My_Skills', skill: 'pdf-tools', description: 'Fill PDF forms.', marketplace: true };

  it('says how to install, with skills.sh and as a plugin', () => {
    const [readme, market] = generatedFiles(info, false);
    expect(readme!.path).toBe('README.md');
    expect(readme!.text).toContain(installCommand(info));
    expect(readme!.text).toContain('claude plugin install my-skills@my-skills');
    expect(market!.path).toBe('.claude-plugin/marketplace.json');
    expect(readme!.ifMissing).toBe(false);
  });

  it('only fills gaps in a repo that exists', () => {
    expect(generatedFiles({ ...info, marketplace: false }, true).map((g) => [g.path, g.ifMissing])).toEqual([['README.md', true]]);
  });

  it('makes one plugin of the whole repo', () => {
    expect(marketplaceName('My_Skills')).toBe('my-skills');
    expect(JSON.parse(marketplaceJson(info))).toEqual({
      name: 'my-skills',
      owner: { name: 'sam' },
      description: 'Skills by sam.',
      plugins: [{ name: 'my-skills', source: './', description: 'Fill PDF forms.' }],
    });
  });
});

describe('zip', () => {
  it('round-trips text and binary entries', () => {
    const entries = [
      { name: 'pdf-tools/SKILL.md', data: Buffer.from('---\nname: pdf-tools\n---\n'.repeat(50)) },
      { name: 'pdf-tools/assets/logo.bin', data: Buffer.from([0, 1, 2, 3, 255]) },
      { name: 'pdf-tools/tiếng-việt.md', data: Buffer.from('xin chào') },
    ];
    const back = unzip(zip(entries));
    expect(back.map((e) => e.name)).toEqual(entries.map((e) => e.name));
    expect(back.map((e) => e.data.toString('hex'))).toEqual(entries.map((e) => e.data.toString('hex')));
  });
});
