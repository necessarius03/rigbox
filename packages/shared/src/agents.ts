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
  /** A command that must also be on PATH: its folders alone may be left over from an agent no longer used. */
  detectBin?: string;
  /** Counted as reading its skill folders even when it is not detected (the agents Rigbox started with). */
  alwaysScanned?: boolean;
  /** Folders it reads skills from. */
  skills: { user: string[]; project: string[] };
  /** Its id in the skills CLI (`npx skills add -a <id>`), when that is not the same. */
  skillsCli?: string;
  /** Where a link makes a skill from `.agents/skills` visible to it, when it does not read that folder. */
  linkDir?: { user?: string; project?: string };
  /** Its MCP servers, when they are in a JSON file of their own with a `mcpServers` map. */
  mcp?: McpFileSpec;
}

/**
 * A file of MCP servers, by default JSON: `{ "mcpServers": { "<name>": { command, args, env | url, headers } } }`.
 * The fields below describe where an agent differs. Claude Code, Codex and Antigravity have code
 * of their own and no spec here.
 */
export interface McpFileSpec {
  /** YAML instead of JSON (Goose). */
  format?: 'yaml';
  /** Keys to the map of servers. Default `['mcpServers']`. */
  at?: string[];
  /** Field names for a local server, where they are not `command`, `args`, `env`. */
  fields?: { command?: string; env?: string };
  /** The command and its arguments are one array in `command` (OpenCode). */
  commandArray?: boolean;
  /** Each server also carries its own name in a `name` field (Goose). */
  nameField?: boolean;
  /** Only entries of these types are servers (Goose's map also holds built-in extensions). */
  onlyTypes?: string[];
  /** Files under home; `@app/` starts in the OS app-data folder. All are read; the first that exists is written to (or the first). */
  user: string[];
  /** The file in a project, when it has one. */
  project?: string;
  /** The field that holds a remote server's address. */
  urlField: string;
  /** The field for an SSE server's address, when it differs from `urlField` (Gemini CLI: url for SSE, httpUrl for HTTP). */
  sseUrlField?: string;
  /** The `type` it wants for each transport; none is written for a transport not listed. */
  types?: Partial<Record<'stdio' | 'http' | 'sse', string>>;
  /** How it takes a remote server written without a `type`. */
  untypedRemote?: 'sse';
  /** Connects to SSE servers (the older remote transport). */
  sse?: boolean;
  /** Fields added to every server written. */
  extra?: Record<string, unknown>;
  /**
   * How a server is turned off: a field set to a value, or its name in a list. Without it,
   * servers can only be removed.
   */
  disable?: { field: string; off: boolean } | { list: string[] };
}

export const MCP_DISABLED_FIELD = { field: 'disabled', off: true } as const;

export const APP_DATA_PREFIX = '@app/';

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
    // Turned on and off in its own settings, not in the file.
    mcp: { user: ['.cursor/mcp.json'], project: '.cursor/mcp.json', urlField: 'url' },
  },
  'github-copilot': {
    label: 'GitHub Copilot',
    root: '.copilot',
    detect: ['.copilot'],
    skills: { user: ['.copilot/skills', SHARED_SKILLS_DIR], project: ['.github/skills', SHARED_SKILLS_DIR, '.claude/skills'] },
    // Copilot CLI. In a project it reads .mcp.json, Claude Code's file, so that is left to Claude Code.
    mcp: { user: ['.copilot/mcp-config.json'], urlField: 'url', types: { stdio: 'local', http: 'http', sse: 'sse' }, sse: true, extra: { tools: ['*'] } },
  },
  'gemini-cli': {
    label: 'Gemini CLI',
    root: '.gemini',
    // Its settings file: the rest of ~/.gemini is shared with Antigravity. Google moved most users
    // to Antigravity in 2026 and the file often stays behind, so the `gemini` command must be there too.
    detect: ['.gemini/settings.json'],
    detectBin: 'gemini',
    skills: { user: ['.gemini/skills', SHARED_SKILLS_DIR], project: ['.gemini/skills', SHARED_SKILLS_DIR] },
    // In settings.json, with every other setting. `gemini mcp disable` keeps its own list in
    // ~/.gemini/mcp-server-enablement.json, whose shape is not documented: only mcp.excluded is read.
    mcp: {
      user: ['.gemini/settings.json'],
      project: '.gemini/settings.json',
      urlField: 'httpUrl',
      sseUrlField: 'url',
      sse: true,
      disable: { list: ['mcp', 'excluded'] },
    },
  },
  junie: {
    label: 'Junie',
    root: '.junie',
    detect: ['.junie'],
    skills: { user: ['.junie/skills', SHARED_SKILLS_DIR], project: ['.junie/skills', SHARED_SKILLS_DIR] },
    mcp: { user: ['.junie/mcp/mcp.json'], project: '.junie/mcp/mcp.json', urlField: 'url' },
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
    mcp: { user: ['.kiro/settings/mcp.json'], project: '.kiro/settings/mcp.json', urlField: 'url', disable: MCP_DISABLED_FIELD },
  },
  opencode: {
    label: 'OpenCode',
    root: '.config/opencode',
    detect: ['.config/opencode'],
    skills: { user: ['.config/opencode/skills', '.claude/skills', SHARED_SKILLS_DIR], project: ['.opencode/skills', '.claude/skills', SHARED_SKILLS_DIR] },
    // Config V2: servers under mcp.servers, the command and its arguments in one array.
    mcp: {
      user: ['.config/opencode/opencode.json', '.config/opencode/opencode.jsonc'],
      project: 'opencode.json',
      at: ['mcp', 'servers'],
      fields: { env: 'environment' },
      commandArray: true,
      urlField: 'url',
      types: { stdio: 'local', http: 'remote' },
      disable: MCP_DISABLED_FIELD,
    },
  },
  cline: {
    label: 'Cline',
    root: '.cline',
    detect: ['.cline'],
    // The VS Code extension keeps its data in VS Code's global storage.
    detectApp: ['Code/User/globalStorage/saoudrizwan.claude-dev'],
    skills: { user: ['.cline/skills', SHARED_SKILLS_DIR], project: ['.cline/skills', '.clinerules/skills', '.claude/skills', SHARED_SKILLS_DIR] },
    mcp: {
      // Cline CLI's file, then the VS Code extension's.
      user: ['.cline/data/settings/cline_mcp_settings.json', '@app/Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json'],
      urlField: 'url',
      // A remote server without a type is taken as SSE.
      types: { http: 'streamableHttp', sse: 'sse' },
      untypedRemote: 'sse',
      sse: true,
      disable: MCP_DISABLED_FIELD,
    },
  },
  amp: {
    label: 'Amp',
    root: '.config/amp',
    detect: ['.config/amp'],
    skills: { user: ['.config/agents/skills', SHARED_SKILLS_DIR, '.config/amp/skills', '.claude/skills'], project: [SHARED_SKILLS_DIR, '.claude/skills'] },
    // One dotted key in its settings file. A workspace's .amp/settings.json needs `amp mcp approve`: left out.
    mcp: { user: ['.config/amp/settings.json', '.config/amp/settings.jsonc'], at: ['amp.mcpServers'], urlField: 'url' },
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
    // Extensions in config.yaml, next to provider and model settings. No SSE.
    mcp: {
      user: ['.config/goose/config.yaml', '@app/Block/goose/config/config.yaml'],
      format: 'yaml',
      at: ['extensions'],
      fields: { command: 'cmd', env: 'envs' },
      nameField: true,
      onlyTypes: ['stdio', 'streamable_http'],
      urlField: 'uri',
      types: { stdio: 'stdio', http: 'streamable_http' },
      extra: { enabled: true, timeout: 300 },
      disable: { field: 'enabled', off: false },
    },
  },
  windsurf: {
    // Windsurf is now Devin Desktop; it still reads the Windsurf folders.
    label: 'Windsurf',
    root: '.config/devin',
    detect: ['.config/devin', '.codeium/windsurf'],
    detectApp: ['Windsurf', 'Devin'],
    skills: { user: ['.config/devin/skills', SHARED_SKILLS_DIR, '.codeium/windsurf/skills'], project: ['.devin/skills', SHARED_SKILLS_DIR, '.windsurf/skills'] },
    // Devin Desktop's file (%APPDATA%\devin on Windows), then the one older Windsurf builds read.
    mcp: { user: ['@app/devin/mcp_config.json', '.config/devin/mcp_config.json', '.codeium/windsurf/mcp_config.json'], project: '.devin/mcp_config.json', urlField: 'serverUrl' },
  },
};

/** Every folder some agent reads skills from, other than the shared one, in one scope. */
export function agentSkillDirs(scope: 'user' | 'project'): string[] {
  return [...new Set(AGENTS.flatMap((a) => AGENT_PROFILES[a].skills[scope]))].filter((d) => d !== SHARED_SKILLS_DIR);
}

export const AGENT_LABEL = Object.fromEntries(AGENTS.map((a) => [a, AGENT_PROFILES[a].label])) as Record<Agent, string>;

/** The agents whose MCP servers are in a JSON file Rigbox reads with the shared code. */
export const MCP_FILE_AGENTS = AGENTS.filter((a) => AGENT_PROFILES[a].mcp);

/** Whether the agent can connect to SSE servers, for the install dialog. */
export function mcpSse(agent: Agent): boolean {
  if (agent === 'claude-code') return true;
  return AGENT_PROFILES[agent].mcp?.sse === true;
}
