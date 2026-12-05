import { describe, expect, it } from 'vitest';
import type { InstalledPackage, UpdateSource } from './model';
import { compareVersions, findUpdates, updateFindings } from './updates';

const pkg = (name: string, update: UpdateSource | undefined, over: Partial<InstalledPackage> = {}): InstalledPackage => ({
  key: `k:${name}`,
  kind: 'skill',
  name,
  sourceKind: 'skills_sh',
  sourceLocator: 'acme/skills',
  originRepo: 'acme/skills',
  version: null,
  commit: 'aaaaaaa1111',
  description: '',
  installPath: '',
  agents: ['claude-code'],
  enabled: null,
  readOnly: false,
  skills: [],
  scope: 'user',
  project: null,
  update,
  ...over,
});

describe('compareVersions', () => {
  it('compares numerically, and a pre-release comes before its release', () => {
    expect(compareVersions('1.10.0', '1.9.2')).toBe(1);
    expect(compareVersions('v2.0', '2.0.0')).toBe(0);
    expect(compareVersions('1.0.0-beta.1', '1.0.0')).toBe(-1);
    expect(compareVersions('0.4.1', '0.5.0')).toBe(-1);
    expect(compareVersions('latest', '1.0.0')).toBeNull();
  });
});

describe('findUpdates', () => {
  const tree = (hash: string): UpdateSource => ({ via: 'github_tree', repo: 'acme/skills', path: 'skills/pdf', hash });

  it('flags a skills.sh skill only when its own folder changed, not when the repo moved', () => {
    const trees = { 'acme/skills': { 'skills/pdf': 'new-tree' } };
    expect(findUpdates([pkg('pdf', tree('old-tree'))], trees)).toEqual([{ key: 'k:pdf', name: 'pdf', current: 'aaaaaaa', latest: '', ref: 'new-tree' }]);
    expect(findUpdates([pkg('pdf', tree('new-tree'))], trees)).toEqual([]);
    // Not fetched yet, or the folder is gone upstream: nothing to say.
    expect(findUpdates([pkg('pdf', tree('old-tree'))], {})).toEqual([]);
  });

  it('flags a plugin when the marketplace lists a newer version, never an older one', () => {
    const m = (latestVersion: string | null): UpdateSource => ({ via: 'marketplace', latestVersion, latestCommit: null, installedCommit: null });
    const plugin = (v: string, latest: string | null) => pkg('kit', m(latest), { kind: 'plugin', sourceKind: 'claude_marketplace', version: v });
    expect(findUpdates([plugin('0.4.1', '0.5.0')], {})).toMatchObject([{ current: '0.4.1', latest: '0.5.0', ref: '0.5.0' }]);
    expect(findUpdates([plugin('0.5.0', '0.4.1')], {})).toEqual([]);
    expect(findUpdates([plugin('0.5.0', '0.5.0')], {})).toEqual([]);
    expect(findUpdates([plugin('0.5.0', null)], {})).toEqual([]);
  });

  it('uses the pinned commit when both sides have one', () => {
    const u: UpdateSource = { via: 'marketplace', latestVersion: '1.5.5', latestCommit: 'bbbbbbb2222', installedCommit: 'aaaaaaa1111' };
    expect(findUpdates([pkg('api', u, { kind: 'plugin', version: '1.5.5' })], {})).toMatchObject([{ current: '1.5.5', latest: 'bbbbbbb', ref: 'bbbbbbb2222' }]);
    expect(findUpdates([pkg('api', { ...u, latestCommit: 'aaaaaaa1111' }, { version: '1.5.5' })], {})).toEqual([]);
  });

  it('skips read-only packages', () => {
    expect(findUpdates([pkg('pdf', tree('old'), { readOnly: true })], { 'acme/skills': { 'skills/pdf': 'new' } })).toEqual([]);
  });
});

describe('updateFindings', () => {
  it('changes fingerprint when something newer arrives, so a hidden update does not hide the next', () => {
    const a = updateFindings([{ key: 'k', name: 'n', current: '1.0.0', latest: '1.1.0', ref: '1.1.0' }])[0]!;
    const b = updateFindings([{ key: 'k', name: 'n', current: '1.0.0', latest: '1.2.0', ref: '1.2.0' }])[0]!;
    expect(a.kind).toBe('outdated');
    expect(a.fingerprint).not.toBe(b.fingerprint);
  });
});
