import { parse as parseYaml } from 'yaml';
import { packageKey, type CatalogItem, type CatalogPreview, type FileContent, type SkillAudit } from '@rigbox/shared';
import { isExecutable } from './catalog';
import { fetchGithubFolder } from './githubFolder';
import { listRepoSkills, parseRepoInput, repoSkillFolder } from './githubRepo';
import { asText, riskOf, scanText, sortHits } from './riskScan';

// skills.sh public API, the same endpoints `npx skills find/add` uses. Called from main only:
// the renderer has no network access. No user data is sent, only the search text.

const BASE = 'https://skills.sh';
export const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
export const SKILL_RE = /^[A-Za-z0-9_.:-]+$/;

type Fetch = typeof fetch;

async function getJson(f: Fetch, url: string, timeoutMs = 10_000): Promise<unknown> {
  const res = await f(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': 'rigbox' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

interface RawSkill {
  id?: string;
  source?: string;
  skillId?: string;
  name?: string;
  installs?: number;
}

export function parseSearch(data: unknown): CatalogItem[] {
  const skills = (data as { skills?: RawSkill[] })?.skills;
  if (!Array.isArray(skills)) return [];
  return skills.flatMap((s): CatalogItem[] => {
    const repo = s.source ?? '';
    const skill = s.skillId ?? s.name ?? '';
    if (!REPO_RE.test(repo) || !SKILL_RE.test(skill)) return [];
    return [
      {
        id: `skills_sh:${repo}/${skill}`,
        source: 'skills_sh',
        name: skill,
        displayName: s.name ?? skill,
        description: '',
        locator: repo,
        version: null,
        category: null,
        author: repo.split('/')[0] ?? null,
        homepage: `${BASE}/${repo}/${skill}`,
        installs: typeof s.installs === 'number' ? s.installs : null,
        tokensAlwaysOn: null,
        components: null,
        installedKey: packageKey('skill', 'skills_sh', repo.toLowerCase(), skill),
      },
    ];
  });
}

export async function searchSkillsSh(query: string, f: Fetch = fetch): Promise<CatalogItem[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  // A repo pasted in: its skills, read from GitHub, even ones the search would not surface.
  const repo = parseRepoInput(q);
  if (repo) return listRepoSkills(repo, f);
  return parseSearch(await getJson(f, `${BASE}/api/search?${new URLSearchParams({ q })}`));
}

interface RawFile {
  path?: string;
  contents?: string;
}
interface RawAudit {
  provider?: string;
  status?: string;
  riskLevel?: string;
  summary?: string;
}

export function parsePreview(id: string, download: unknown, audit: unknown): CatalogPreview {
  const files = ((download as { files?: RawFile[] })?.files ?? []).filter((x) => typeof x.path === 'string');
  const skillMd = files.find((x) => x.path === 'SKILL.md')?.contents ?? '';
  let name = id.split('/').pop() ?? '';
  let description = '';
  const fm = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(skillMd);
  if (fm) {
    try {
      const y = (parseYaml(fm[1] ?? '') ?? {}) as Record<string, unknown>;
      if (typeof y.name === 'string') name = y.name;
      if (typeof y.description === 'string') description = y.description.trim();
    } catch {
      /* show the files anyway */
    }
  }
  const audits: SkillAudit[] = ((audit as { audits?: RawAudit[] })?.audits ?? []).map((a) => ({
    provider: a.provider ?? '?',
    status: a.status ?? '?',
    risk: a.riskLevel ?? null,
    summary: a.summary ?? '',
  }));
  const hits = sortHits(files.flatMap((x) => scanText(x.path!, x.contents ?? '')));
  return {
    id,
    description,
    files: files
      .map((x) => ({ path: x.path!, bytes: Buffer.byteLength(x.contents ?? ''), executable: isExecutable(x.path!) }))
      .sort((a, b) => Number(b.path === 'SKILL.md') - Number(a.path === 'SKILL.md') || a.path.localeCompare(b.path)),
    audits,
    hits,
    risk: riskOf(hits, audits),
    skills: [{ name, description }],
    note: files.length === 0 ? 'no_files' : null,
  };
}

/** `github`: read the skill from GitHub when skills.sh has no copy (Explore); the update review reads GitHub itself. */
export async function previewSkillsSh(repo: string, skill: string, f: Fetch = fetch, github = true): Promise<CatalogPreview> {
  if (!REPO_RE.test(repo) || !SKILL_RE.test(skill)) throw new Error('bad id');
  const [owner, name] = repo.split('/') as [string, string];
  const enc = encodeURIComponent;
  const id = `skills_sh:${repo}/${skill}`;
  const [shDownload, audit] = await Promise.all([
    getJson(f, `${BASE}/api/download/${enc(owner)}/${enc(name)}/${enc(skill)}`, 20_000).catch((e: Error) => {
      if (/HTTP 404/.test(e.message)) return null;
      throw e;
    }),
    getJson(f, `${BASE}/api/v1/skills/audit/${enc(repo)}/${enc(skill)}`).catch(() => null),
  ]);
  let download: unknown = shDownload;
  let fromGithub = false;
  // skills.sh has not seen this repo yet: read the skill's folder from GitHub, as `npx skills add` will.
  if (github && !((shDownload as { files?: unknown[] } | null)?.files?.length)) {
    const files = await githubSkillFiles(repo, id, f);
    if (files) {
      download = { files };
      fromGithub = true;
    }
  }
  remember(id, download);
  const preview = parsePreview(id, download, audit);
  return fromGithub && preview.files.length ? { ...preview, note: 'github' } : preview;
}

/** The files of one skill of a GitHub repo, in the shape skills.sh's download returns; null when the repo has no such skill. */
async function githubSkillFiles(repo: string, id: string, f: Fetch): Promise<RawFile[] | null> {
  let dir = repoSkillFolder(id);
  if (dir === undefined) {
    await listRepoSkills({ repo, path: '' }, f);
    dir = repoSkillFolder(id);
  }
  if (dir === undefined) return null;
  const files = await fetchGithubFolder(repo, dir, new Map(), f);
  return files.map((x) => ({ path: x.path, contents: x.data ? (asText(x.data) ?? '') : '' }));
}

// The downloaded files, so the review screen can show each one without fetching again.
const contents = new Map<string, Map<string, string>>();
function remember(id: string, download: unknown): void {
  const files = new Map<string, string>();
  for (const x of (download as { files?: RawFile[] })?.files ?? []) {
    if (typeof x.path === 'string') files.set(x.path, x.contents ?? '');
  }
  contents.delete(id);
  contents.set(id, files);
  if (contents.size > 20) contents.delete(contents.keys().next().value!);
}

/** The preview and every downloaded file's text, by path. */
export async function fetchSkillsSh(repo: string, skill: string, f: Fetch = fetch): Promise<{ preview: CatalogPreview; files: Map<string, string> }> {
  const preview = await previewSkillsSh(repo, skill, f, false);
  return { preview, files: contents.get(preview.id) ?? new Map() };
}

export async function skillsShFile(repo: string, skill: string, file: string): Promise<FileContent> {
  const id = `skills_sh:${repo}/${skill}`;
  if (!contents.has(id)) await previewSkillsSh(repo, skill);
  const text = contents.get(id)?.get(file);
  if (text === undefined) return { path: file, text: null, reason: 'missing' };
  return { path: file, text, reason: null };
}
