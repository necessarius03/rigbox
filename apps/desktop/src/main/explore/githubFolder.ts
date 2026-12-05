import crypto from 'node:crypto';

// A folder of a GitHub repo at HEAD, read without git: one API request for the tree, then the files
// that differ from a local copy, from raw.githubusercontent.com (not counted against the API's
// hourly limit). Used when skills.sh cannot serve a skill's files.

type Fetch = typeof fetch;

const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
/** Same cap as the installed side (listFiles), so neither side looks shorter than it is. */
const MAX_FILES = 400;
const MAX_BYTES = 512 * 1024;

export interface GithubFile {
  /** Relative to the folder. */
  path: string;
  /** Git blob hash. */
  sha: string;
  /** null when not downloaded: same as the local copy (`same`), or larger than the review reads. */
  data: Buffer | null;
  same: boolean;
  bytes: number;
}

/** The hash git gives a file's content, to tell which files changed without downloading them. */
export const gitBlobSha = (b: Buffer) => crypto.createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');

/** `local`: path → git blob hash of the copy on this machine; those files are not downloaded. */
export async function fetchGithubFolder(repo: string, dir: string, local: Map<string, string>, f: Fetch = fetch): Promise<GithubFile[]> {
  if (!REPO.test(repo) || dir.split('/').some((s) => s === '..')) throw new Error('bad source');
  const headers = { 'user-agent': 'rigbox' };
  const res = await f(`https://api.github.com/repos/${repo}/git/trees/HEAD?recursive=1`, {
    signal: AbortSignal.timeout(15_000),
    headers: { ...headers, accept: 'application/vnd.github+json' },
  });
  if (!res.ok) throw new Error(res.status === 403 || res.status === 429 ? 'GitHub rate limit, try again later' : `GitHub: HTTP ${res.status}`);
  const tree = ((await res.json()) as { tree?: { path?: string; type?: string; size?: number; sha?: string }[] }).tree ?? [];
  const prefix = dir ? `${dir}/` : '';
  const blobs = tree.filter((e) => e.type === 'blob' && e.path?.startsWith(prefix)).slice(0, MAX_FILES);

  const out: GithubFile[] = [];
  const todo: (() => Promise<GithubFile>)[] = [];
  for (const b of blobs) {
    const rel = b.path!.slice(prefix.length);
    const sha = b.sha ?? '';
    const bytes = b.size ?? 0;
    if (sha && local.get(rel) === sha) out.push({ path: rel, sha, data: null, same: true, bytes });
    else if (bytes > MAX_BYTES) out.push({ path: rel, sha, data: null, same: false, bytes });
    else {
      todo.push(async () => {
        const url = `https://raw.githubusercontent.com/${repo}/HEAD/${b.path!.split('/').map(encodeURIComponent).join('/')}`;
        const r = await f(url, { signal: AbortSignal.timeout(20_000), headers });
        if (!r.ok) throw new Error(`GitHub: HTTP ${r.status} for ${rel}`);
        return { path: rel, sha, data: Buffer.from(await r.arrayBuffer()), same: false, bytes };
      });
    }
  }
  // A few at a time: quick, without flooding the connection.
  for (let i = 0; i < todo.length; i += 8) out.push(...(await Promise.all(todo.slice(i, i + 8).map((g) => g()))));
  return out;
}
