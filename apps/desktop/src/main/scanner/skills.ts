import fs from 'node:fs';
import path from 'node:path';
import {
  inProject,
  normaliseRepo,
  packageKey,
  type Agent,
  type InstalledPackage,
  type ProjectRef,
  type SourceKind,
  type UpdateSource,
} from '@rigbox/shared';
import { entryKind, listDirs, readJson, readSkillMd, realpath, samePath, type Problems } from './fsutil';

export interface LockEntry {
  source?: string;
  sourceType?: string;
  sourceUrl?: string;
  skillPath?: string;
  commit?: string;
  pluginName?: string;
  /** Git tree hash of the skill folder at install time. */
  skillFolderHash?: string;
}

export interface SkillScan {
  packages: InstalledPackage[];
  /** skills.sh skills Claude Code cannot see (no entry in .claude/skills next to them). */
  missingLinks: string[];
  /** Links in a .claude/skills folder whose target is gone. */
  brokenLinks: { name: string; path: string; project: string | null }[];
}

interface SkillDirInput {
  dir: string;
  name: string;
  sourceKind: SourceKind;
  locator: string;
  originRepo: string | null;
  commit: string | null;
  agents: Agent[];
  readOnly: boolean;
  project: ProjectRef | null;
  update?: UpdateSource;
}

function skillPackage(input: SkillDirInput, problems: Problems): InstalledPackage | null {
  const meta = readSkillMd(path.join(input.dir, 'SKILL.md'), problems);
  if (!meta) return null; // a folder without SKILL.md is not a skill
  return {
    key: inProject(packageKey('skill', input.sourceKind, input.locator, input.name), input.project?.key ?? null),
    kind: 'skill',
    name: input.name,
    sourceKind: input.sourceKind,
    sourceLocator: input.locator,
    originRepo: input.originRepo,
    version: meta.version,
    commit: input.commit,
    description: meta.description,
    installPath: input.dir,
    agents: input.agents,
    enabled: null,
    readOnly: input.readOnly,
    skills: [{ name: meta.name, description: meta.description, relPath: '' }],
    ...(input.update ? { update: input.update } : {}),
    scope: input.project ? 'project' : 'user',
    project: input.project,
  };
}

/** Like listDirs, but keeps broken links so they can be reported. */
function listDirsAndLinks(dir: string): string[] {
  const kept = new Set(listDirs(dir));
  try {
    for (const n of fs.readdirSync(dir)) {
      if (!n.startsWith('.') && entryKind(path.join(dir, n)) === 'broken_link') kept.add(n);
    }
  } catch {
    /* folder missing */
  }
  return [...kept].sort();
}

/**
 * One pair of folders as skills.sh lays them out: canonical copies in `.agents/skills` (Codex reads
 * them directly) and links to them in `.claude/skills` (how Claude Code sees them). Used for the
 * home folder and for each project.
 */
function scanPair(
  base: string,
  project: ProjectRef | null,
  lockFile: string,
  problems: Problems,
  out: SkillScan,
): void {
  const agentsDir = path.join(base, '.agents', 'skills');
  const claudeSkillsDir = path.join(base, '.claude', 'skills');
  const lockSkills = readJson<{ skills?: Record<string, LockEntry> }>(lockFile, problems)?.skills ?? {};
  const prefix = project ? '' : '~/';
  const linkedFromClaude = new Set<string>();
  const agentsReal = realpath(agentsDir);

  for (const name of listDirsAndLinks(claudeSkillsDir)) {
    if (name === 'synced' && !project) continue;
    const p = path.join(claudeSkillsDir, name);
    const kind = entryKind(p);
    if (kind === 'broken_link') {
      out.brokenLinks.push({ name, path: p, project: project?.key ?? null });
      continue;
    }
    if (kind === 'link') {
      const target = realpath(p);
      if (target && samePath(path.dirname(target), agentsReal)) {
        linkedFromClaude.add(path.basename(target));
        continue;
      }
    }
    if (kind === 'dir' || kind === 'link') {
      const pkg = skillPackage(
        { dir: p, name, sourceKind: 'local', locator: `${prefix}.claude/skills`, originRepo: null, commit: null, agents: ['claude-code'], readOnly: false, project },
        problems,
      );
      if (pkg) out.packages.push(pkg);
    }
  }

  for (const name of listDirs(agentsDir)) {
    const lockEntry = lockSkills[name];
    const seenByClaude = linkedFromClaude.has(name);
    const agents: Agent[] = seenByClaude ? ['claude-code', 'codex'] : ['codex'];
    const repo = normaliseRepo(lockEntry?.sourceUrl ?? lockEntry?.source);
    const dir = path.join(agentsDir, name);
    const pkg = skillPackage(
      lockEntry
        ? { dir, name, sourceKind: 'skills_sh', locator: repo ?? lockEntry.source ?? 'unknown', originRepo: repo, commit: lockEntry.commit ?? null, agents, readOnly: false, project, update: treeUpdate(lockEntry, repo) }
        : { dir, name, sourceKind: 'local', locator: `${prefix}.agents/skills`, originRepo: null, commit: null, agents, readOnly: false, project },
      problems,
    );
    if (!pkg) continue;
    out.packages.push(pkg);
    if (!seenByClaude) out.missingLinks.push(pkg.key);
  }
}

/** A skills.sh skill from GitHub can be checked by its folder's tree hash. */
function treeUpdate(e: LockEntry, repo: string | null): UpdateSource | undefined {
  if (!repo || !e.skillFolderHash || !e.skillPath || (e.sourceType && e.sourceType !== 'github')) return undefined;
  const dir = e.skillPath.replace(/\\/g, '/').replace(/(^|\/)SKILL\.md$/i, '').replace(/\/+$/, '');
  return { via: 'github_tree', repo, path: dir, hash: e.skillFolderHash };
}

export function scanSkills(home: string, problems: Problems, projects: ProjectRef[] = []): SkillScan {
  const out: SkillScan = { packages: [], missingLinks: [], brokenLinks: [] };
  scanPair(home, null, path.join(home, '.agents', '.skill-lock.json'), problems, out);
  for (const p of projects) scanPair(p.path, p, path.join(p.path, 'skills-lock.json'), problems, out);

  const claudeSkillsDir = path.join(home, '.claude', 'skills');
  const codexSkillsDir = path.join(home, '.codex', 'skills');

  // claude.ai synced skills: ~/.claude/skills/synced/<account>/<skill>/SKILL.md (read-only).
  const syncedDir = path.join(claudeSkillsDir, 'synced');
  for (const account of listDirs(syncedDir)) {
    for (const name of listDirs(path.join(syncedDir, account))) {
      const pkg = skillPackage(
        { dir: path.join(syncedDir, account, name), name, sourceKind: 'claude_ai_synced', locator: 'claude.ai', originRepo: null, commit: null, agents: ['claude-code'], readOnly: true, project: null },
        problems,
      );
      if (pkg) out.packages.push(pkg);
    }
  }

  // Codex: bundled system skills (read-only) and the user's own folders.
  for (const name of listDirs(path.join(codexSkillsDir, '.system'))) {
    const pkg = skillPackage(
      { dir: path.join(codexSkillsDir, '.system', name), name, sourceKind: 'codex_system', locator: 'codex', originRepo: null, commit: null, agents: ['codex'], readOnly: true, project: null },
      problems,
    );
    if (pkg) out.packages.push(pkg);
  }
  for (const name of listDirs(codexSkillsDir)) {
    const pkg = skillPackage(
      { dir: path.join(codexSkillsDir, name), name, sourceKind: 'local', locator: '~/.codex/skills', originRepo: null, commit: null, agents: ['codex'], readOnly: false, project: null },
      problems,
    );
    if (pkg) out.packages.push(pkg);
  }

  return out;
}
