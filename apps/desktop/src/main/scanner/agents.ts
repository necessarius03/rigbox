import path from 'node:path';
import { AGENT_PROFILES, AGENTS, type Agent } from '@rigbox/shared';
import { exists } from './fsutil';

/** The agent has been run on this machine: one of its folders is in the home folder. */
export const agentInstalled = (home: string, agent: Agent): boolean => {
  const p = AGENT_PROFILES[agent];
  return p.detect.some((d) => exists(path.join(home, d))) || (p.detectApp ?? []).some((d) => exists(path.join(appDataDir(home), d)));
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
