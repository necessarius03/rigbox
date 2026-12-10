import path from 'node:path';
import { AGENT_PROFILES, AGENTS, type Agent } from '@rigbox/shared';
import { exists } from './fsutil';

/** The agent has been run on this machine: one of its folders is in the home folder. */
export const agentInstalled = (home: string, agent: Agent): boolean =>
  AGENT_PROFILES[agent].detect.some((d) => exists(path.join(home, d)));

export const installedAgents = (home: string): Agent[] => AGENTS.filter((a) => agentInstalled(home, a));

/** The agents whose skill folders the scan reads: installed ones, and those it always reads. */
export const scannedAgents = (home: string): Agent[] =>
  AGENTS.filter((a) => AGENT_PROFILES[a].alwaysScanned || agentInstalled(home, a));
