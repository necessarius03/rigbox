import { parse as parseYaml } from 'yaml';
import { packageKey, type CatalogItem } from '@rigbox/shared';

// A GitHub repository pasted into the skills.sh search: the skills it holds, found the way
// `npx skills add <owner>/<repo>` finds them (every folder with a SKILL.md). One API request for the
// tree, then each SKILL.md from raw.githubusercontent.com for its name and description.

type Fetch = typeof fetch;

const OWNER = /^[A-Za-z0-9-]{1,39}$/;
const NAME = /^[A-Za-z0-9_.-]{1,100}$/;
const SKILL = /^[A-Za-z0-9_.:-]+$/;
/** More than any real skills repo needs; the SKILL.md reads stay bounded. */
const MAX_SKILLS = 60;
/** Folders `npx skills` does not look in either. */
const SKIP = /(^|\/)(node_modules|\.git)\//;

export interface RepoInput {
  /** "owner/name". */
  repo: string;
  /** A folder inside the repo the link pointed at, or "". */
  path: string;
}

/**
 * `owner/repo`, or a github.com link to a repo or to a folder in it (…/tree/<branch>/<path>).
 * Anything else is a search for skills.sh.
 */
export function parseRepoInput(input: string): RepoInput | null {
  const s = input.trim();
  if (/\s/.test(s)) return null;
  let parts: string[];
  const url = /^(?:https?:\/\/)?(?:www\.)?github\.com\/(.+)$/i.exec(s);
  if (url) parts = url[1]!.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/');
  else if (/^[^/]+\/[^/]+$/.test(s)) parts = s.split('/');
  else return null;
  const [owner, rawName, kind, , ...rest] = parts;
  const name = rawName?.replace(/\.git$/i, '');
  if (!owner || !name || !OWNER.test(owner) || !NAME.test(name)) return null;
  const path = (kind === 'tree' || kind === 'blob') && rest.length ? rest.join('/').replace(/\/?SKILL\.md$/i, '') : '';
  if (path.split('/').some((x) => x === '..' || x === '.')) return null;
  return { repo: `${owner}/${name}`, path };
}

/** Where each skill listed from GitHub sits in its repo, by catalog id, for the preview. */
const folders = new Map<string, string>();
export const repoSkillFolder = (id: string) => folders.get(id);

export function frontmatter(md: string): { name: string | null; description: string } {
  const fm = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!fm) return { name: null, description: '' };
  try {
    const y = (parseYaml(fm[1] ?? '') ?? {}) as Record<string, unknown>;
    return { name: typeof y.name === 'string' ? y.name.trim() : null, description: typeof y.description === 'string' ? y.description.trim() : '' };
  } catch {
    return { name: null, description: '' };
  }
}

export async function listRepoSkills({ repo, path }: RepoInput, f: Fetch = fetch): Promise<CatalogItem[]> {
  const headers = { 'user-agent': 'rigbox' };
  const res = await f(`https://api.github.com/repos/${repo}/git/trees/HEAD?recursive=1`, {
    signal: AbortSignal.timeout(15_000),
    headers: { ...headers, accept: 'application/vnd.github+json' },
  });
  if (res.status === 404 || res.status === 409) throw new Error(`${repo}: no such public repository on GitHub, or it is empty`);
  if (!res.ok) throw new Error(res.status === 403 || res.status === 429 ? 'GitHub rate limit, try again later' : `GitHub: HTTP ${res.status}`);
  const tree = ((await res.json()) as { tree?: { path?: string; type?: string }[] }).tree ?? [];
  const prefix = path ? `${path}/` : '';
  const dirs = tree
    .filter((e) => e.type === 'blob' && typeof e.path === 'string' && /(^|\/)SKILL\.md$/.test(e.path) && !SKIP.test(e.path))
    .map((e) => e.path!.replace(/\/?SKILL\.md$/, ''))
    .filter((d) => !path || d === path || d.startsWith(prefix))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
    .slice(0, MAX_SKILLS);

  const read = async (dir: string): Promise<CatalogItem | null> => {
    const file = [...(dir ? dir.split('/') : []), 'SKILL.md'].map(encodeURIComponent).join('/');
    const r = await f(`https://raw.githubusercontent.com/${repo}/HEAD/${file}`, { signal: AbortSignal.timeout(15_000), headers }).catch(() => null);
    const md = r?.ok ? await r.text() : '';
    const fm = frontmatter(md);
    const skill = fm.name && SKILL.test(fm.name) ? fm.name : (dir.split('/').pop() || repo.split('/')[1]!);
    if (!SKILL.test(skill)) return null;
    const id = `skills_sh:${repo}/${skill}`;
    folders.set(id, dir);
    return {
      id,
      source: 'skills_sh',
      name: skill,
      displayName: skill,
      description: fm.description,
      locator: repo,
      version: null,
      category: null,
      author: repo.split('/')[0] ?? null,
      homepage: `https://github.com/${repo}${dir ? `/tree/HEAD/${dir}` : ''}`,
      installs: null,
      tokensAlwaysOn: null,
      components: null,
      installedKey: packageKey('skill', 'skills_sh', repo.toLowerCase(), skill),
    };
  };
  const out: CatalogItem[] = [];
  for (let i = 0; i < dirs.length; i += 8) {
    for (const item of await Promise.all(dirs.slice(i, i + 8).map(read))) if (item && !out.some((o) => o.id === item.id)) out.push(item);
  }
  return out;
}
