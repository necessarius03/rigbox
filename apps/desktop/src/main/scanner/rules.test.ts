import { describe, expect, it } from 'vitest';
import type { InstalledPackage } from '@rigbox/shared';
import { runRules } from './rules';

const pkg = (key: string, over: Partial<InstalledPackage>): InstalledPackage =>
  ({ key, name: key, kind: 'skill', sourceKind: 'local', sourceLocator: '', originRepo: null, enabled: true, agents: ['antigravity'], project: null, readOnly: true, description: 'A description that is long enough to not be flagged.', skills: [{ name: 'uv' }], ...over }) as unknown as InstalledPackage;
const dups = (packages: InstalledPackage[]) =>
  runRules({ packages, missingLinks: [], brokenLinks: [], enabledNotInstalled: [], missingInstallPaths: [], problems: [] }).filter((f) => f.kind === 'duplicate');
const plugin = (key: string, market: string) => pkg(key, { kind: 'plugin', sourceKind: 'antigravity_plugin' as InstalledPackage['sourceKind'], sourceLocator: market });

describe('duplicates', () => {
  it('leaves alone a helper skill that plugins of one marketplace each bundle', () => {
    expect(dups([plugin('chemistry', 'official'), plugin('genomics', 'official')])).toEqual([]);
  });

  it('still reports the same skill in plugins of two marketplaces, or in a plugin and a skill folder', () => {
    expect(dups([plugin('chemistry', 'official'), plugin('lab', 'other')])).toHaveLength(1);
    expect(dups([plugin('chemistry', 'official'), pkg('uv', {})])).toHaveLength(1);
  });
});
