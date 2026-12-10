import path from 'node:path';
import { AGENT_PROFILES, AGENTS, type ScanResult } from '@rigbox/shared';
import { installedAgents } from './agents';
import { antigravityProjects, scanAntigravityPlugins } from './antigravity';
import { scanClaudePlugins } from './claudePlugins';
import { scanCodexPlugins } from './codexPlugins';
import { Problems } from './fsutil';
import { claudeMcpProjects, scanMcpServers } from './mcpServers';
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
    gemini: path.join(home, '.gemini'),
    // Each agent's home folder, by agent id, for Settings.
    ...Object.fromEntries(AGENTS.map((a) => [a, path.join(home, AGENT_PROFILES[a].root)])),
  };
}

/** Reads everything installed or declared for Claude Code, Codex and Antigravity. Read-only: never writes to the agents' folders. */
export function scan({ home, deviceId, projects: projectDirs = [], now = new Date() }: ScanOptions): ScanResult {
  const roots = scanRoots(home);
  const problems = new Problems();
  const claude = scanClaudePlugins(roots.claude!, problems);
  // Projects: the ones in Settings, plus any Claude Code installed a plugin or an MCP server into,
  // plus the folders of the Antigravity app's projects.
  const projects = uniqueProjects([...projectDirs, ...claude.projectPaths, ...claudeMcpProjects(home), ...antigravityProjects(home)]);
  const skills = scanSkills(home, problems, projects);
  const codex = scanCodexPlugins(roots.codex!, problems);
  const antigravity = scanAntigravityPlugins(home, problems);
  const mcp = scanMcpServers(home, problems, projects);
  const packages = [...claude.packages, ...codex, ...antigravity, ...skills.packages, ...mcp].sort((a, b) => a.key.localeCompare(b.key));

  const findings = runRules({
    packages,
    missingLinks: skills.missingLinks,
    brokenLinks: skills.brokenLinks,
    enabledNotInstalled: claude.enabledNotInstalled,
    missingInstallPaths: claude.missingInstallPaths,
    problems: problems.list,
  });

  return { scannedAt: now.toISOString(), deviceId, packages, findings, roots, projects, installedAgents: installedAgents(home) };
}
