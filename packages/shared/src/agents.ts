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
  /** The agent counts as installed when one of these exists under home… */
  detect: string[];
  /** …or one of these app folders exists in the OS app-data folder (%APPDATA%, ~/Library/Application Support, ~/.config). */
  detectApp?: string[];
  /** Counted as reading its skill folders even when it is not detected (the agents Rigbox started with). */
  alwaysScanned?: boolean;
  /** Folders it reads skills from. */
  skills: { user: string[]; project: string[] };
  /** Its id in the skills CLI (`npx skills add -a <id>`), when that is not the same. */
  skillsCli?: string;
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
  // The agents below only read skills (MCP servers come later). Sources: each agent's docs, and the
  // agent table of the skills CLI (github.com/vercel-labs/skills, src/agents/definitions.ts).
  cursor: {
    label: 'Cursor',
    root: '.cursor',
    detect: ['.cursor'],
    detectApp: ['Cursor'],
    // It also reads Claude Code's and Codex's folders, for compatibility.
    skills: { user: [SHARED_SKILLS_DIR, '.cursor/skills', '.claude/skills', '.codex/skills'], project: [SHARED_SKILLS_DIR, '.cursor/skills', '.claude/skills', '.codex/skills'] },
  },
  'github-copilot': {
    label: 'GitHub Copilot',
    root: '.copilot',
    detect: ['.copilot'],
    skills: { user: ['.copilot/skills', SHARED_SKILLS_DIR], project: ['.github/skills', SHARED_SKILLS_DIR, '.claude/skills'] },
  },
  'gemini-cli': {
    label: 'Gemini CLI',
    root: '.gemini',
    // Its settings file: the rest of ~/.gemini is shared with Antigravity.
    detect: ['.gemini/settings.json'],
    skills: { user: ['.gemini/skills', SHARED_SKILLS_DIR], project: ['.gemini/skills', SHARED_SKILLS_DIR] },
  },
  junie: {
    label: 'Junie',
    root: '.junie',
    detect: ['.junie'],
    skills: { user: ['.junie/skills', SHARED_SKILLS_DIR], project: ['.junie/skills', SHARED_SKILLS_DIR] },
  },
  kiro: {
    label: 'Kiro',
    root: '.kiro',
    detect: ['.kiro'],
    detectApp: ['Kiro'],
    skillsCli: 'kiro-cli',
    // Kiro CLI reads .agents/skills only from 3.7.1, so a skill there gets a link to be sure.
    skills: { user: ['.kiro/skills'], project: ['.kiro/skills'] },
    linkDir: { user: '.kiro/skills', project: '.kiro/skills' },
  },
  opencode: {
    label: 'OpenCode',
    root: '.config/opencode',
    detect: ['.config/opencode'],
    skills: { user: ['.config/opencode/skills', '.claude/skills', SHARED_SKILLS_DIR], project: ['.opencode/skills', '.claude/skills', SHARED_SKILLS_DIR] },
  },
  cline: {
    label: 'Cline',
    root: '.cline',
    detect: ['.cline'],
    skills: { user: ['.cline/skills', SHARED_SKILLS_DIR], project: ['.cline/skills', '.clinerules/skills', '.claude/skills', SHARED_SKILLS_DIR] },
  },
  amp: {
    label: 'Amp',
    root: '.config/amp',
    detect: ['.config/amp'],
    skills: { user: ['.config/agents/skills', SHARED_SKILLS_DIR, '.config/amp/skills', '.claude/skills'], project: [SHARED_SKILLS_DIR, '.claude/skills'] },
  },
  goose: {
    label: 'Goose',
    root: '.config/goose',
    // On Windows its config folder is %APPDATA%\Block\goose\config.
    detect: ['.config/goose', 'AppData/Roaming/Block/goose'],
    skills: {
      user: [SHARED_SKILLS_DIR, '.config/goose/skills', 'AppData/Roaming/Block/goose/config/skills', '.claude/skills', '.config/agents/skills'],
      project: [SHARED_SKILLS_DIR, '.goose/skills', '.claude/skills'],
    },
  },
  windsurf: {
    // Windsurf is now Devin Desktop; it still reads the Windsurf folders.
    label: 'Windsurf',
    root: '.config/devin',
    detect: ['.config/devin', '.codeium/windsurf'],
    detectApp: ['Windsurf', 'Devin'],
    skills: { user: ['.config/devin/skills', SHARED_SKILLS_DIR, '.codeium/windsurf/skills'], project: ['.devin/skills', SHARED_SKILLS_DIR, '.windsurf/skills'] },
  },
};

/** Every folder some agent reads skills from, other than the shared one, in one scope. */
export function agentSkillDirs(scope: 'user' | 'project'): string[] {
  return [...new Set(AGENTS.flatMap((a) => AGENT_PROFILES[a].skills[scope]))].filter((d) => d !== SHARED_SKILLS_DIR);
}

export const AGENT_LABEL = Object.fromEntries(AGENTS.map((a) => [a, AGENT_PROFILES[a].label])) as Record<Agent, string>;
