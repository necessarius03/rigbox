import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  findUpdates,
  type FileChange,
  type FileContent,
  type InstalledPackage,
  type RemoteTrees,
  type ScanHit,
  type SkillAudit,
  type UpdateFile,
  type UpdatePreview,
} from '@rigbox/shared';
import { isExecutable, listFiles, localPluginDir, MAX_TEXT } from '../explore/catalog';
import { asText, riskOf, scanText, sortHits } from '../explore/riskScan';
import { fetchSkillsSh, REPO_RE } from '../explore/skillsSh';
import { fetchGithubFolder, gitBlobSha, type GithubFile } from '../explore/githubFolder';

// Before an update: the installed files next to the ones the update would bring, so a package that
// was clean when it was installed cannot slip a script or a hook in later without being seen.

/** One side of the comparison: each file's text (null for binary or too large) and a content hash. */
export interface Side {
  files: Map<string, { text: string | null; hash: string; bytes: number; reason?: FileContent['reason']; gitSha?: string }>;
}

const hashOf = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
type Entry = Side['files'] extends Map<string, infer E> ? E : never;

/**
 * One file's entry. Text is hashed with LF line ends: a skill checked out on Windows may have CRLF
 * where the repo has LF, and that is not a change worth showing.
 */
function entryOf(buf: Buffer): Entry {
  const text = asText(buf);
  const canon = text === null ? buf : Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8');
  return { text, hash: hashOf(canon), bytes: buf.length, reason: text === null ? 'binary' : null, gitSha: gitBlobSha(canon) };
}

/** Reads a folder as one side. Same caps as the install preview. */
export function readSide(dir: string): Side {
  const files: Side['files'] = new Map();
  for (const f of listFiles(dir)) {
    const full = path.join(dir, f.path);
    if (f.bytes > MAX_TEXT) {
      files.set(f.path, { text: null, hash: `size:${f.bytes}`, bytes: f.bytes, reason: 'too_large' });
      continue;
    }
    files.set(f.path, entryOf(fs.readFileSync(full)));
  }
  return { files };
}

export function textSide(files: Map<string, string>): Side {
  const out: Side['files'] = new Map();
  for (const [p, text] of files) out.set(p, entryOf(Buffer.from(text, 'utf8')));
  return { files: out };
}

/** The GitHub side; files GitHub has the same as the installed copy are taken from it, not downloaded. */
export function githubSide(files: GithubFile[], old: Side): Side {
  const out: Side['files'] = new Map();
  for (const f of files) {
    const same = f.same ? old.files.get(f.path) : undefined;
    if (same) {
      out.set(f.path, same);
      continue;
    }
    if (!f.data) {
      out.set(f.path, { text: null, hash: `size:${f.bytes}`, bytes: f.bytes, reason: 'too_large' });
      continue;
    }
    out.set(f.path, entryOf(f.data));
  }
  return { files: out };
}

const scanSide = (s: Side): ScanHit[] => [...s.files].flatMap(([p, f]) => (f.text === null ? [] : scanText(p, f.text)));

/** Pure: compares two sides. `next` null means the new files cannot be seen from here. */
export function compare(old: Side, next: Side | null): { files: UpdateFile[]; hits: UpdatePreview['hits'] } {
  if (!next) {
    const files = [...old.files].map(([p, f]) => ({ path: p, status: 'same' as const, executable: isExecutable(p), bytes: f.bytes }));
    return { files, hits: [] };
  }
  const paths = [...new Set([...old.files.keys(), ...next.files.keys()])];
  const files: UpdateFile[] = paths.map((p) => {
    const a = old.files.get(p);
    const b = next.files.get(p);
    const status = !a ? 'added' : !b ? 'removed' : a.hash === b.hash ? 'same' : 'changed';
    return { path: p, status, executable: isExecutable(p), bytes: (b ?? a)!.bytes };
  });
  // Changes first, scripts among them first; then what stays the same.
  const order = { added: 0, changed: 0, removed: 1, same: 2 } as const;
  files.sort((x, y) => order[x.status] - order[y.status] || Number(y.executable) - Number(x.executable) || x.path.localeCompare(y.path));

  const before = new Set(scanSide(old).map((h) => `${h.file}\0${h.rule}\0${h.text}`));
  const hits = sortHits(scanSide(next)).map((h) => ({ ...h, isNew: !before.has(`${h.file}\0${h.rule}\0${h.text}`) }));
  return { files, hits };
}

export interface ReviewDeps {
  home: string;
  trees: () => RemoteTrees;
  steps: (p: InstalledPackage) => string[];
  fetch?: typeof fetch;
}

interface Cached {
  old: Side;
  next: Side | null;
}

/** Builds update previews and keeps the last few, so each file of the diff can be read after. */
export class UpdateReviewer {
  private cache = new Map<string, Cached>();

  constructor(private deps: ReviewDeps) {}

  async preview(p: InstalledPackage): Promise<UpdatePreview> {
    const old = readSide(p.installPath);
    let next: Side | null = null;
    let audits: SkillAudit[] = [];
    if (p.sourceKind === 'skills_sh') {
      if (!REPO_RE.test(p.sourceLocator)) throw new Error('unknown source repo');
      let failure: unknown = null;
      try {
        const got = await fetchSkillsSh(p.sourceLocator, p.name, this.deps.fetch);
        next = got.files.size ? textSide(got.files) : null;
        audits = got.preview.audits;
      } catch (e) {
        failure = e;
      }
      // skills.sh does not serve every skill it lists; the lock says where the folder is on GitHub.
      if (!next && p.update?.via === 'github_tree') {
        const local = new Map([...old.files].flatMap(([rel, x]) => (x.gitSha ? [[rel, x.gitSha] as [string, string]] : [])));
        next = githubSide(await fetchGithubFolder(p.update.repo, p.update.path, local, this.deps.fetch), old);
      } else if (failure) {
        throw failure;
      }
    } else if (p.sourceKind === 'claude_marketplace') {
      const dir = localPluginDir(this.deps.home, `claude:${p.name}@${p.sourceLocator}`);
      next = dir ? readSide(dir) : null;
    } else {
      throw new Error('no update source');
    }

    this.cache.delete(p.key);
    this.cache.set(p.key, { old, next });
    if (this.cache.size > 10) this.cache.delete(this.cache.keys().next().value!);

    const { files, hits } = compare(old, next);
    const known = findUpdates([p], this.deps.trees())[0];
    return {
      key: p.key,
      name: p.name,
      current: known?.current ?? p.version ?? p.commit?.slice(0, 7) ?? null,
      latest: known?.latest || null,
      files,
      hits,
      audits,
      risk: riskOf(hits, audits),
      note: next ? null : p.sourceKind === 'skills_sh' ? 'no_files' : 'remote_source',
      steps: this.deps.steps(p),
    };
  }

  /** Both sides of one file from the last preview of this package. */
  file(key: string, rel: string): FileChange {
    const c = this.cache.get(key);
    if (!c) throw new Error('open the review again');
    const side = (s: Side | null): FileContent => {
      const f = s?.files.get(rel);
      if (!f) return { path: rel, text: null, reason: 'missing' };
      return { path: rel, text: f.text, reason: f.text === null ? (f.reason ?? 'binary') : null };
    };
    if (!c.old.files.has(rel) && !c.next?.files.has(rel)) throw new Error('not in this package');
    return { path: rel, old: side(c.old), new: side(c.next) };
  }
}
