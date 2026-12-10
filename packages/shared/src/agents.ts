import { AGENTS, type Agent } from './model';

/**
 * What Rigbox needs to know about an agent to find what it loads. Paths use `/` and are relative
 * to the home folder (`user`) or to a project folder (`project`).
 *
 * `.agents/skills` is the shared folder skills.sh installs canonical copies into; an agent that
 * reads it lists it. An agent that reads only a folder of its own sees a skill there when it is
 * linked into that folder, which is what `linkDir` is for.
 */
export interface AgentProfile {
  label: string;
  /** Home folder shown in Settings. */
  root: string;
  /** The agent counts as installed when one of these exists under home. */
  detect: string[];
  /** Counted as reading its skill folders even when it is not detected (the agents Rigbox started with). */
  alwaysScanned?: boolean;
  /** Folders it reads skills from. */
  skills: { user: string[]; project: string[] };
  /** Where a link makes a skill from `.agents/skills` visible to it, when it does not read that folder. */
  linkDir?: { user?: string; project?: string };
}

export const SHARED_SKILLS_DIR = '.agents/skills';

export const AGENT_PROFILES: Record<Agent, AgentProfile> = {
  'claude-code': {
    label: 'Claude Code',
    root: '.claude',
    detect: ['.claude'],
    alwaysScanned: true,
    skills: { user: ['.claude/skills'], project: ['.claude/skills'] },
    linkDir: { user: '.claude/skills', project: '.claude/skills' },
  },
  codex: {
    label: 'Codex',
    root: '.codex',
    detect: ['.codex'],
    alwaysScanned: true,
    skills: { user: [SHARED_SKILLS_DIR, '.codex/skills'], project: [SHARED_SKILLS_DIR] },
  },
  antigravity: {
    label: 'Antigravity',
    root: '.gemini',
    // ~/.gemini alone is not enough: Gemini CLI uses it too.
    detect: ['.gemini/config', '.gemini/antigravity'],
    skills: { user: ['.gemini/config/skills'], project: [SHARED_SKILLS_DIR] },
    linkDir: { user: '.gemini/config/skills' },
  },
};

/** Every folder some agent reads skills from, other than the shared one, in one scope. */
export function agentSkillDirs(scope: 'user' | 'project'): string[] {
  return [...new Set(AGENTS.flatMap((a) => AGENT_PROFILES[a].skills[scope]))].filter((d) => d !== SHARED_SKILLS_DIR);
}

export const AGENT_LABEL = Object.fromEntries(AGENTS.map((a) => [a, AGENT_PROFILES[a].label])) as Record<Agent, string>;
