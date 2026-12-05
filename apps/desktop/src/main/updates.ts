import fs from 'node:fs';
import type { InstalledPackage, RemoteTrees } from '@rigbox/shared';

type Fetch = typeof fetch;

/** What the renderer is told about update checks. */
export interface UpdateStatus {
  checkedAt: string | null;
  checking: boolean;
  /** Repos that could not be read in the last check, with the reason. */
  errors: string[];
}

interface Cache {
  checkedAt: string | null;
  trees: RemoteTrees;
  errors: string[];
}

const API = 'https://api.github.com/repos';
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** The GitHub folders to look at: repo → folder paths, from the packages a tree hash can check. */
export function wantedTrees(packages: InstalledPackage[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const p of packages) {
    const u = p.update;
    if (u?.via !== 'github_tree' || p.readOnly || !REPO.test(u.repo)) continue;
    if (!out.has(u.repo)) out.set(u.repo, new Set());
    out.get(u.repo)!.add(u.path);
  }
  return out;
}

async function getJson(f: Fetch, url: string): Promise<Record<string, unknown>> {
  const res = await f(url, { signal: AbortSignal.timeout(15_000), headers: { 'user-agent': 'rigbox', accept: 'application/vnd.github+json' } });
  if (!res.ok) throw new Error(res.status === 403 || res.status === 429 ? 'GitHub rate limit, try again later' : `HTTP ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

/**
 * Reads the tree hash of each wanted folder at HEAD: one request per repo (the whole tree), and one
 * per folder only when GitHub cuts a very large tree short. Unauthenticated: GitHub allows 60 an hour.
 */
export async function fetchTrees(wanted: Map<string, Set<string>>, f: Fetch = fetch): Promise<{ trees: RemoteTrees; errors: string[] }> {
  const trees: RemoteTrees = {};
  const errors: string[] = [];
  for (const [repo, paths] of wanted) {
    try {
      const whole = await getJson(f, `${API}/${repo}/git/trees/HEAD?recursive=1`);
      const found: Record<string, string> = {};
      const entries = Array.isArray(whole.tree) ? (whole.tree as { path?: string; type?: string; sha?: string }[]) : [];
      for (const e of entries) if (e.type === 'tree' && e.path && e.sha && paths.has(e.path)) found[e.path] = e.sha;
      if (paths.has('') && typeof whole.sha === 'string') found[''] = whole.sha;
      if (whole.truncated) {
        for (const p of paths) {
          if (found[p]) continue;
          const one = await getJson(f, `${API}/${repo}/git/trees/${encodeURIComponent(`HEAD:${p}`)}`);
          if (typeof one.sha === 'string') found[p] = one.sha;
        }
      }
      trees[repo] = found;
    } catch (e) {
      errors.push(`${repo}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { trees, errors };
}

export interface CheckerOptions {
  /** userData/updates.json: the last check, so a restart does not ask GitHub again. */
  file: string;
  packages: () => InstalledPackage[];
  /** Pulls the Claude marketplaces (their clones say what the latest plugin versions are) and rescans. */
  refreshMarketplaces: () => Promise<void>;
  /** Called when the results change, so the window can be told. */
  onChange: () => void;
  fetch?: Fetch;
}

export class UpdateChecker {
  private cache: Cache = { checkedAt: null, trees: {}, errors: [] };
  private running: Promise<UpdateStatus> | null = null;

  constructor(private opts: CheckerOptions) {
    try {
      const raw = JSON.parse(fs.readFileSync(opts.file, 'utf8')) as Partial<Cache>;
      this.cache = { checkedAt: typeof raw.checkedAt === 'string' ? raw.checkedAt : null, trees: raw.trees ?? {}, errors: raw.errors ?? [] };
    } catch {
      /* never checked */
    }
  }

  trees(): RemoteTrees {
    return this.cache.trees;
  }

  status(): UpdateStatus {
    return { checkedAt: this.cache.checkedAt, checking: this.running !== null, errors: this.cache.errors };
  }

  /** True when the last check is older than maxAgeMs (or there was none). */
  due(maxAgeMs: number, now = Date.now()): boolean {
    return !this.cache.checkedAt || now - Date.parse(this.cache.checkedAt) > maxAgeMs;
  }

  /** One check at a time; a second call while one runs waits for it. */
  check(manual: boolean): Promise<UpdateStatus> {
    this.running ??= this.run(manual).finally(() => {
      this.running = null;
      this.opts.onChange();
    });
    this.opts.onChange(); // show "checking"
    return this.running;
  }

  private async run(manual: boolean): Promise<UpdateStatus> {
    const errors: string[] = [];
    // Pulling the marketplaces changes files under ~/.claude, so only when the user asks for it.
    if (manual) {
      try {
        await this.opts.refreshMarketplaces();
      } catch (e) {
        errors.push(`claude plugin marketplace update: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    const got = await fetchTrees(wantedTrees(this.opts.packages()), this.opts.fetch);
    // Keep the old answer for a repo that failed this time.
    const trees = { ...this.cache.trees, ...got.trees };
    this.cache = { checkedAt: new Date().toISOString(), trees, errors: [...errors, ...got.errors] };
    try {
      const tmp = `${this.opts.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.cache, null, 2));
      fs.renameSync(tmp, this.opts.file);
    } catch {
      /* the cache is only a convenience */
    }
    return { checkedAt: this.cache.checkedAt, checking: false, errors: this.cache.errors };
  }
}
