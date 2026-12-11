import os from 'node:os';
import path from 'node:path';
import { AGENT_PROFILES, AGENTS, APP_DATA_PREFIX, type Agent } from '@rigbox/shared';
import { resolveBin } from '../cli';
import { exists } from './fsutil';

/**
 * Whether a command is on PATH. Only for the user's own home: PATH says nothing about a test or
 * capture home, where the folders alone decide.
 */
const hasBin = (home: string, bin: string): boolean => path.resolve(home) !== path.resolve(os.homedir()) || resolveBin(bin) !== null;

/** The agent has been run on this machine: one of its folders is in the home folder (and its command is there, when the profile names one). */
export const agentInstalled = (home: string, agent: Agent, bin: (home: string, bin: string) => boolean = hasBin): boolean => {
  const p = AGENT_PROFILES[agent];
  const found = p.detect.some((d) => exists(path.join(home, d))) || (p.detectApp ?? []).some((d) => exists(path.join(appDataDir(home), d)));
  return found && (!p.detectBin || bin(home, p.detectBin));
};

/** Where desktop apps keep their data, worked out from home so a test or capture home has its own. */
export function appDataDir(home: string, platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') return path.join(home, 'AppData', 'Roaming');
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support');
  return path.join(home, '.config');
}

export const installedAgents = (home: string): Agent[] => AGENTS.filter((a) => agentInstalled(home, a));

/** The agents whose skill folders the scan reads: installed ones, and those it always reads. */
export const scannedAgents = (home: string): Agent[] =>
  AGENTS.filter((a) => AGENT_PROFILES[a].alwaysScanned || agentInstalled(home, a));

/** A profile path under home, where `@app/` starts in the OS app-data folder. */
export function homePath(home: string, rel: string): string {
  return rel.startsWith(APP_DATA_PREFIX)
    ? path.join(appDataDir(home), ...rel.slice(APP_DATA_PREFIX.length).split('/'))
    : path.join(home, ...rel.split('/'));
}

/** The agent's user MCP files that exist, without the same file twice (`@app/` is ~/.config on Linux). */
export function mcpUserFiles(home: string, agent: Agent): string[] {
  const files = (AGENT_PROFILES[agent].mcp?.user ?? []).map((rel) => homePath(home, rel));
  return [...new Set(files.map((f) => path.resolve(f)))].filter((f) => exists(f));
}

/** Where a new user server goes: the first file that exists, or the first the agent reads. */
export function mcpUserTarget(home: string, agent: Agent): string | null {
  const spec = AGENT_PROFILES[agent].mcp;
  if (!spec) return null;
  return mcpUserFiles(home, agent)[0] ?? homePath(home, spec.user[0]!);
}
