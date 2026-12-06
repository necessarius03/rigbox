import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { bumpOnSave, nextPatch, skillVersion, withVersion } from './version';

const md = (fm: string, body = '# Body\n') => `---\n${fm}\n---\n\n${body}`;
const fmOf = (s: string) => parseYaml(s.split('---')[1]!) as Record<string, unknown>;

describe('skill versions', () => {
  it('reads metadata.version, then a top-level version', () => {
    expect(skillVersion(md('name: a\ndescription: d\nmetadata:\n  version: 1.2.0'))).toBe('1.2.0');
    expect(skillVersion(md('name: a\nversion: 2.0.1'))).toBe('2.0.1');
    expect(skillVersion(md('name: a'))).toBeNull();
    expect(skillVersion('# no frontmatter')).toBeNull();
  });

  it('sets the version and keeps every other field and the body', () => {
    const s = withVersion(md('name: a\ndescription: "x: y"\nlicense: MIT\nmetadata:\n  owner: me'), '1.0.1');
    expect(fmOf(s)).toEqual({ name: 'a', description: 'x: y', license: 'MIT', metadata: { owner: 'me', version: '1.0.1' } });
    expect(s.endsWith('\n\n# Body\n')).toBe(true);
    // A top-level version stays where it is.
    expect(fmOf(withVersion(md('name: a\nversion: 0.3.0'), '0.3.1'))).toEqual({ name: 'a', version: '0.3.1' });
  });

  it('counts up one patch on each save, unless you set the version yourself', () => {
    expect(nextPatch('1.2.9')).toBe('1.2.10');
    expect(nextPatch('v2.0.0')).toBe('2.0.1');
    expect(nextPatch('2024-01')).toBeNull();
    const v1 = md('name: a\nmetadata:\n  version: 1.0.0');
    expect(skillVersion(bumpOnSave(v1, v1))).toBe('1.0.1');
    expect(skillVersion(bumpOnSave(v1, md('name: a\nmetadata:\n  version: 2.0.0')))).toBe('2.0.0');
    expect(skillVersion(bumpOnSave(md('name: a'), md('name: a')))).toBe('1.0.0');
    expect(skillVersion(bumpOnSave(md('name: a\nversion: beta'), md('name: a\nversion: beta')))).toBe('beta');
  });
});
