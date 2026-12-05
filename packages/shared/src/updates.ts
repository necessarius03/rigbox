import { shortHash } from './keys';
import type { Finding, InstalledPackage } from './model';

/** Folder tree hashes fetched from GitHub: repo ("owner/repo") → folder path → tree hash at HEAD. */
export type RemoteTrees = Record<string, Record<string, string>>;

export interface UpdateInfo {
  key: string;
  name: string;
  /** Shown to the user: a version, or a short commit for skills.sh. */
  current: string;
  /** A version when the source has one, else '' (skills.sh: "newer on GitHub"). */
  latest: string;
  /** What is new, exactly: a version, commit or tree hash. Hiding the finding hides only this one. */
  ref: string;
}

/**
 * Compares dotted versions numerically ("1.10.0" > "1.9.2"); a pre-release suffix sorts before the
 * release. Returns null when either side is not a version, so the caller can fall back to "differs".
 */
export function compareVersions(a: string, b: string): number | null {
  const parse = (v: string) => {
    const m = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(v.trim());
    return m ? { nums: m[1]!.split('.').map(Number), pre: m[2] ?? null } : null;
  };
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === null) return 1;
  if (y.pre === null) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/** Pure: which installed packages have a newer version, from the scan and the fetched trees. */
export function findUpdates(packages: InstalledPackage[], trees: RemoteTrees): UpdateInfo[] {
  const out: UpdateInfo[] = [];
  for (const p of packages) {
    const u = p.update;
    if (!u || p.readOnly) continue;
    if (u.via === 'github_tree') {
      const remote = trees[u.repo]?.[u.path];
      if (remote && remote !== u.hash) out.push({ key: p.key, name: p.name, current: (p.commit ?? u.hash).slice(0, 7), latest: '', ref: remote });
      continue;
    }
    // A pinned commit says more than a version that may not have been bumped.
    if (u.latestCommit && u.installedCommit) {
      if (u.latestCommit !== u.installedCommit) {
        out.push({ key: p.key, name: p.name, current: p.version ?? u.installedCommit.slice(0, 7), latest: u.latestVersion && u.latestVersion !== p.version ? u.latestVersion : u.latestCommit.slice(0, 7), ref: u.latestCommit });
      }
      continue;
    }
    if (u.latestVersion && p.version && u.latestVersion !== p.version) {
      const c = compareVersions(u.latestVersion, p.version);
      if (c === null || c > 0) out.push({ key: p.key, name: p.name, current: p.version, latest: u.latestVersion, ref: u.latestVersion });
    }
  }
  return out;
}

/** One finding per update; what is new is in the fingerprint, so hiding one does not hide the next. */
export const updateFindings = (updates: UpdateInfo[]): Finding[] =>
  updates.map((u) => ({
    fingerprint: `outdated:${shortHash(`${u.key}|${u.ref}`)}`,
    kind: 'outdated',
    severity: 'info',
    targets: [u.key],
    params: { name: u.name, current: u.current, latest: u.latest },
  }));
