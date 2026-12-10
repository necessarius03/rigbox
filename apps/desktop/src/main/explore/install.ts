import { z } from 'zod';
import { AGENT_PROFILES, AGENTS, type InstallRequest, type ProjectRef } from '@rigbox/shared';
import type { CliCommand } from '../cli';
import type { Plan } from '../manage/actions';
import { REPO_RE, SKILL_RE } from './skillsSh';

export { commandLine } from '../cli';

const NAME = /^[A-Za-z0-9_.-]+$/;
const PROJECT_KEY = z.string().min(1).max(300);

export const installRequestSchema = z.discriminatedUnion('source', [
  z.object({ source: z.literal('claude'), name: z.string().regex(NAME), market: z.string().regex(NAME), project: PROJECT_KEY.optional() }),
  z.object({ source: z.literal('codex'), name: z.string().regex(NAME), market: z.string().regex(NAME) }),
  z.object({ source: z.literal('antigravity'), name: z.string().regex(NAME), market: z.string().regex(NAME) }),
  z.object({
    source: z.literal('skills_sh'),
    repo: z.string().regex(REPO_RE),
    skill: z.string().regex(SKILL_RE),
    agents: z.array(z.enum(AGENTS)).min(1),
    project: PROJECT_KEY.optional(),
  }),
]);

/**
 * The exact commands an install runs, and the ones that take it back out. `project` is the
 * project the user picked, resolved by main from the scan (the renderer only names its key).
 */
export function installPlan(req: InstallRequest, project: ProjectRef | null, home?: string): Plan {
  const cwd = project?.path;
  const cli = (bin: CliCommand['bin'], args: string[]): Plan['steps'][number] => ({ type: 'cli', cmd: { bin, args, ...(cwd ? { cwd } : {}) } });
  switch (req.source) {
    case 'claude': {
      const id = `${req.name}@${req.market}`;
      const scope = project ? 'project' : 'user';
      return {
        kind: 'install',
        name: req.name,
        steps: [cli('claude', ['plugin', 'install', id, '--scope', scope])],
        undo: [cli('claude', ['plugin', 'uninstall', id, '--scope', scope])],
      };
    }
    case 'codex': {
      const id = `${req.name}@${req.market}`;
      return {
        kind: 'install',
        name: req.name,
        steps: [{ type: 'cli', cmd: { bin: 'codex', args: ['plugin', 'add', id] } }],
        undo: [{ type: 'cli', cmd: { bin: 'codex', args: ['plugin', 'remove', id] } }],
      };
    }
    case 'antigravity': {
      // Downloads the plugin's archive into ~/.gemini/config/plugins: needs a signed-in agy. Uninstall takes the folder name.
      const agy = (...args: string[]): Plan['steps'][number] => ({ type: 'cli', cmd: { bin: 'agy', args: ['plugin', ...args], ...(home ? { home } : {}) } });
      return { kind: 'install', name: req.name, steps: [agy('install', `${req.name}@${req.market}`)], undo: [agy('uninstall', req.name)] };
    }
    case 'skills_sh': {
      const g = project ? [] : ['-g'];
      return {
        kind: 'install',
        name: req.skill,
        steps: [cli('npx', ['-y', 'skills', 'add', req.repo, '--skill', req.skill, ...g, '-y', ...req.agents.flatMap((a) => ['-a', AGENT_PROFILES[a].skillsCli ?? a])])],
        undo: [cli('npx', ['-y', 'skills', 'remove', req.skill, ...g, '-y'])],
      };
    }
  }
}
