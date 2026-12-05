import crypto from 'node:crypto';
import type { GithubRepo, RepoChange } from '@rigbox/shared';
import type { GithubAuth } from './auth';

// Writing a skill into a repository through the GitHub API (Git Data API): one commit that puts the
// skill's files under skills/<name>, removes the ones that are gone, and adds the README and
// marketplace only where the repo has none. Nothing runs on the machine; the token reaches only the
// repositories the user picked when installing the Rigbox app.

/** The id git gives a file's content: what GitHub's tree lists, so unchanged files are not sent. */
export function blobSha(data: Buffer): string {
  return crypto.createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex');
}

export interface TreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
}

export interface NewFile {
  path: string;
  data: Buffer;
  /** Generated files: written only when the repo does not have one. */
  ifMissing?: boolean;
}

export interface CommitPlan {
  changes: Record<string, RepoChange>;
  /** Files to send (new or changed), with the mode to give them. */
  write: (NewFile & { mode: string })[];
  /** Paths to delete. */
  remove: string[];
}

/** What a commit has to do, given the repo's current files (empty for a repo without commits). */
export function planCommit(existing: TreeEntry[], files: NewFile[], folder: string): CommitPlan {
  const byPath = new Map(existing.filter((e) => e.type === 'blob').map((e) => [e.path, e]));
  const changes: Record<string, RepoChange> = {};
  const write: CommitPlan['write'] = [];
  for (const f of files) {
    const cur = byPath.get(f.path);
    if (cur && f.ifMissing) changes[f.path] = 'keep';
    else if (cur && cur.sha === blobSha(f.data)) changes[f.path] = 'same';
    else {
      changes[f.path] = cur ? 'change' : 'add';
      // Keep a script's executable bit; everything else is a plain file.
      write.push({ ...f, mode: cur?.mode === '100755' ? '100755' : '100644' });
    }
  }
  const remove = [...byPath.keys()].filter((p) => p.startsWith(`${folder}/`) && !(p in changes));
  for (const p of remove) changes[p] = 'remove';
  return { changes, write, remove };
}

interface Ref {
  object: { sha: string };
}
interface Commit {
  sha: string;
  tree: { sha: string };
}
interface RepoInfo {
  full_name: string;
  private: boolean;
  default_branch: string;
  permissions?: { push?: boolean };
}

const enc = encodeURIComponent;
const route = (full: string) => `/repos/${full.split('/').map(enc).join('/')}`;

function fail(what: string, r: { status: number; data: unknown }): never {
  const msg = (r.data as { message?: string } | null)?.message;
  throw new Error(`${what}: GitHub ${r.status}${msg ? ` ${msg}` : ''}`);
}

/** The repositories the user installed Rigbox on and can push to. */
export async function listRepos(gh: GithubAuth): Promise<GithubRepo[]> {
  const inst = await gh.api<{ installations: { id: number }[] }>('GET', '/user/installations?per_page=100');
  if (inst.status !== 200) fail('installations', inst);
  const out: GithubRepo[] = [];
  for (const i of inst.data.installations) {
    for (let page = 1; page <= 10; page++) {
      const r = await gh.api<{ repositories: RepoInfo[] }>('GET', `/user/installations/${i.id}/repositories?per_page=100&page=${page}`);
      if (r.status !== 200) fail('repositories', r);
      for (const x of r.data.repositories) {
        if (x.permissions?.push !== false) out.push({ fullName: x.full_name, private: x.private, defaultBranch: x.default_branch });
      }
      if (r.data.repositories.length < 100) break;
    }
  }
  return out.sort((a, b) => a.fullName.localeCompare(b.fullName));
}

export interface RepoState {
  repo: GithubRepo;
  /** The branch tip, or null for a repo with no commits. */
  head: Commit | null;
  files: TreeEntry[];
}

/** The repo, its default branch tip and every file on it. */
export async function readRepo(gh: GithubAuth, full: string): Promise<RepoState> {
  const info = await gh.api<RepoInfo>('GET', route(full));
  if (info.status !== 200) fail('repository', info);
  const repo = { fullName: info.data.full_name, private: info.data.private, defaultBranch: info.data.default_branch };
  const ref = await gh.api<Ref>('GET', `${route(full)}/git/ref/heads/${enc(repo.defaultBranch)}`);
  // An empty repository has no branch yet (404 or 409).
  if (ref.status === 404 || ref.status === 409) return { repo, head: null, files: [] };
  if (ref.status !== 200) fail('branch', ref);
  const head = await gh.api<Commit>('GET', `${route(full)}/git/commits/${ref.data.object.sha}`);
  if (head.status !== 200) fail('commit', head);
  const tree = await gh.api<{ tree: TreeEntry[]; truncated: boolean }>('GET', `${route(full)}/git/trees/${head.data.tree.sha}?recursive=1`);
  if (tree.status !== 200) fail('files', tree);
  if (tree.data.truncated) throw new Error('the repository has too many files to read at once');
  return { repo, head: head.data, files: tree.data.tree };
}

/**
 * Makes the commit and moves the branch to it (never forced: if someone pushed meanwhile, it fails
 * and nothing changes). An empty repository first gets one file through the contents API, which
 * starts the branch; the Git Data API cannot.
 */
export async function commitFiles(gh: GithubAuth, full: string, files: NewFile[], folder: string, message: string): Promise<{ sha: string | null; plan: CommitPlan }> {
  let state = await readRepo(gh, full);
  if (!state.head) {
    const first = files.find((f) => f.path === 'README.md') ?? files[0]!;
    const put = await gh.api('PUT', `${route(full)}/contents/${first.path.split('/').map(enc).join('/')}`, { message, content: first.data.toString('base64') });
    if (put.status !== 201 && put.status !== 200) fail('first file', put);
    state = await readRepo(gh, full);
    if (!state.head) throw new Error('the repository is still empty');
  }
  const plan = planCommit(state.files, files, folder);
  if (plan.write.length === 0 && plan.remove.length === 0) return { sha: null, plan };

  const tree: { path: string; mode: string; type: 'blob'; sha: string | null }[] = [];
  for (const f of plan.write) {
    const blob = await gh.api<{ sha: string }>('POST', `${route(full)}/git/blobs`, { content: f.data.toString('base64'), encoding: 'base64' });
    if (blob.status !== 201) fail(`upload ${f.path}`, blob);
    tree.push({ path: f.path, mode: f.mode, type: 'blob', sha: blob.data.sha });
  }
  for (const p of plan.remove) tree.push({ path: p, mode: '100644', type: 'blob', sha: null });

  const t = await gh.api<{ sha: string }>('POST', `${route(full)}/git/trees`, { base_tree: state.head.tree.sha, tree });
  if (t.status !== 201) fail('tree', t);
  const c = await gh.api<{ sha: string }>('POST', `${route(full)}/git/commits`, { message, tree: t.data.sha, parents: [state.head.sha] });
  if (c.status !== 201) fail('commit', c);
  const r = await gh.api('PATCH', `${route(full)}/git/refs/heads/${enc(state.repo.defaultBranch)}`, { sha: c.data.sha, force: false });
  if (r.status !== 200) fail('branch update', r);
  return { sha: c.data.sha, plan };
}
