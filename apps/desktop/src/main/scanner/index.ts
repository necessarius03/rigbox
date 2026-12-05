import path from 'node:path';
import type { ScanResult } from '@rigbox/shared';
import { scanClaudePlugins } from './claudePlugins';
import { scanCodexPlugins } from './codexPlugins';
import { Problems } from './fsutil';
import { runRules } from './rules';
import { uniqueProjects } from './projects';
import { scanSkills } from './skills';

export interface ScanOptions {
  home: string;
  deviceId: string;
  /** Project folders from Settings. */
  projects?: string[];
  now?: Date;
}

export function scanRoots(home: string): Record<string, string> {
  return {
    claude: path.join(home, '.claude'),
    agents: path.join(home, '.agents'),
    codex: path.join(home, '.codex'),
  };
}

/** Reads everything installed for Claude Code and Codex. Read-only: never writes to the agents' folders. */
export function scan({ home, deviceId, projects: projectDirs = [], now = new Date() }: ScanOptions): ScanResult {
  const roots = scanRoots(home);
  const problems = new Problems();
  const claude = scanClaudePlugins(roots.claude!, problems);
  // Projects: the ones in Settings, plus any Claude Code installed a plugin into.
  const projects = uniqueProjects([...projectDirs, ...claude.projectPaths]);
  const skills = scanSkills(home, problems, projects);
  const codex = scanCodexPlugins(roots.codex!, problems);
  const packages = [...claude.packages, ...codex, ...skills.packages].sort((a, b) => a.key.localeCompare(b.key));

  const findings = runRules({
    packages,
    missingLinks: skills.missingLinks,
    brokenLinks: skills.brokenLinks,
    enabledNotInstalled: claude.enabledNotInstalled,
    missingInstallPaths: claude.missingInstallPaths,
    problems: problems.list,
  });

  return { scannedAt: now.toISOString(), deviceId, packages, findings, roots, projects };
}
