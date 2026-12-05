import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { InstalledPackage } from '@rigbox/shared';
import { fetchTrees, UpdateChecker, wantedTrees } from './updates';

const pkg = (repo: string, dir: string, extra: Partial<InstalledPackage> = {}) =>
  ({ key: `${repo}:${dir}`, readOnly: false, update: { via: 'github_tree', repo, path: dir, hash: 'old' }, ...extra }) as InstalledPackage;

/** A fake fetch that answers from a URL → body map and records what was asked. */
function fakeFetch(routes: Record<string, unknown>, asked: string[] = []) {
  return (async (url: string) => {
    asked.push(url);
    const body = routes[url];
    return body === undefined ? new Response('', { status: 404 }) : new Response(JSON.stringify(body), { status: 200 });
  }) as unknown as typeof fetch;
}

describe('update checks', () => {
  it('asks once per repo, only for packages a tree hash can check', () => {
    const w = wantedTrees([
      pkg('a/one', 'skills/x'),
      pkg('a/one', 'skills/y'),
      pkg('b/two', ''),
      pkg('c/ro', 'z', { readOnly: true }),
      pkg('bad repo', 'z'),
      { key: 'k', readOnly: false } as InstalledPackage,
    ]);
    expect([...w.keys()]).toEqual(['a/one', 'b/two']);
    expect([...w.get('a/one')!]).toEqual(['skills/x', 'skills/y']);
  });

  it('reads folder hashes from the whole tree, and asks per folder when GitHub cuts it short', async () => {
    const asked: string[] = [];
    const f = fakeFetch(
      {
        'https://api.github.com/repos/a/one/git/trees/HEAD?recursive=1': {
          sha: 'root1',
          tree: [{ path: 'skills/x', type: 'tree', sha: 'x2' }, { path: 'skills/x/SKILL.md', type: 'blob', sha: 'f' }],
        },
        'https://api.github.com/repos/b/two/git/trees/HEAD?recursive=1': { sha: 'root2', truncated: true, tree: [] },
        [`https://api.github.com/repos/b/two/git/trees/${encodeURIComponent('HEAD:deep/s')}`]: { sha: 's9' },
      },
      asked,
    );
    const { trees, errors } = await fetchTrees(
      new Map([
        ['a/one', new Set(['skills/x', ''])],
        ['b/two', new Set(['deep/s'])],
        ['gone/repo', new Set(['x'])],
      ]),
      f,
    );
    expect(trees).toEqual({ 'a/one': { 'skills/x': 'x2', '': 'root1' }, 'b/two': { 'deep/s': 's9' } });
    expect(errors).toEqual(['gone/repo: HTTP 404']);
    expect(asked).toHaveLength(4);
  });

  it('keeps the last answer across restarts and refreshes marketplaces only when asked', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rigbox-upd-'));
    try {
      const file = path.join(dir, 'updates.json');
      let refreshed = 0;
      const opts = {
        file,
        packages: () => [pkg('a/one', 'skills/x')],
        refreshMarketplaces: async () => void refreshed++,
        onChange: () => {},
        fetch: fakeFetch({ 'https://api.github.com/repos/a/one/git/trees/HEAD?recursive=1': { sha: 'r', tree: [{ path: 'skills/x', type: 'tree', sha: 'new' }] } }),
      };
      const c = new UpdateChecker(opts);
      expect(c.due(1000)).toBe(true);
      await c.check(false);
      expect(refreshed).toBe(0);
      await c.check(true);
      expect(refreshed).toBe(1);

      const again = new UpdateChecker({ ...opts, fetch: fakeFetch({}) });
      expect(again.trees()).toEqual({ 'a/one': { 'skills/x': 'new' } });
      expect(again.due(60_000)).toBe(false);
      // A failed repo keeps its earlier hashes.
      const s = await again.check(false);
      expect(s.errors).toEqual(['a/one: HTTP 404']);
      expect(again.trees()['a/one']).toEqual({ 'skills/x': 'new' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
