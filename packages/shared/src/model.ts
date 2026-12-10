// Data model shared by the desktop app (and, later, the server). See docs/SPEC.md §3.

// Adding an agent: add it here, describe where it reads skills from in agents.ts AGENT_PROFILES
// (the compiler asks for it), and give it an icon (renderer format.ts AGENT_ICON). Plugins and
// MCP servers of its own need a scanner (apps/desktop/src/main/scanner) and source labels
// (renderer i18n.ts `source.*`).
export const AGENTS = [
  'claude-code',
  'codex',
  'antigravity',
  'cursor',
  'github-copilot',
  'gemini-cli',
  'junie',
  'kiro',
  'opencode',
  'cline',
  'amp',
  'goose',
  'windsurf',
] as const;
export type Agent = (typeof AGENTS)[number];

export type PackageKind = 'plugin' | 'skill' | 'mcp';

/** Where a package came from. Determines how it can be managed. */
export type SourceKind =
  | 'claude_marketplace' // Claude Code plugin from a marketplace
  | 'codex_marketplace' // Codex plugin from a marketplace
  | 'skills_sh' // skill installed by `npx skills` into ~/.agents/skills
  | 'local' // a skill folder the user created or copied by hand
  | 'claude_ai_synced' // skill synced down from claude.ai (read-only)
  | 'codex_system' // skill bundled with Codex (read-only)
  | 'claude_config' // MCP server declared in ~/.claude.json or a project's .mcp.json
  | 'codex_config' // MCP server declared in Codex's config.toml
  | 'antigravity_plugin' // Antigravity plugin in ~/.gemini/config/plugins
  | 'antigravity_builtin' // skill bundled with Antigravity (read-only)
  | 'antigravity_config' // MCP server declared in Antigravity's mcp_config.json
  | 'agent_config'; // MCP server in another agent's JSON file (agents.ts McpFileSpec); the agent is agents[0]

export const READ_ONLY_SOURCES: ReadonlySet<SourceKind> = new Set(['claude_ai_synced', 'codex_system', 'antigravity_builtin']);

/** A skill inside a plugin, or the skill a skill-package is. */
export interface SkillComponent {
  name: string;
  description: string;
  /** Path relative to the package's install path ('' for a skill package). */
  relPath: string;
}

/** A project folder the user added, or one an agent installed something into. */
export interface ProjectRef {
  /** Stable across machines when the folder is a git repo: its origin "owner/repo"; else `local:<name>-<hash>`. */
  key: string;
  name: string;
  /** Absolute path on this machine. Index only. */
  path: string;
}

/** user: the person's own folders. project: shared with the repo. local: this checkout only (not committed). */
export type InstallScope = 'user' | 'project' | 'local';

export interface InstalledPackage {
  /** Stable identity, independent of machine paths (§3.2). */
  key: string;
  kind: PackageKind;
  name: string;
  sourceKind: SourceKind;
  /** marketplace name, "owner/repo", or a folder, depending on sourceKind. */
  sourceLocator: string;
  /** GitHub "owner/repo" the content ultimately comes from, lower-cased, if known. */
  originRepo: string | null;
  version: string | null;
  commit: string | null;
  description: string;
  /** Absolute path on this machine (for an MCP server: the config file that declares it). Index only: never synced. */
  installPath: string;
  /** Agents that can see this package on this machine. */
  agents: Agent[];
  /** null when the agent has no on/off notion for it. */
  enabled: boolean | null;
  readOnly: boolean;
  skills: SkillComponent[];
  scope: InstallScope;
  project: ProjectRef | null;
  /** How to tell whether a newer version exists; absent when there is no way to know. */
  update?: UpdateSource;
  /** For kind 'mcp': how the agent starts or reaches the server. */
  mcp?: McpServerInfo;
  /** Agents that would see this skill once a link to it is made in their own folder (skills in ~/.agents/skills). */
  linkable?: Agent[];
}

/**
 * An MCP server as its config declares it. Environment variables and headers are kept by name only,
 * and secret-looking arguments and URL parameters are masked: their values never leave the config file.
 */
export interface McpServerInfo {
  transport: 'stdio' | 'http' | 'sse';
  command: string | null;
  args: string[];
  url: string | null;
  envKeys: string[];
}

/**
 * What an update check compares against.
 * - github_tree: a skills.sh skill: its folder's git tree hash at install time, against the repo's HEAD now.
 * - marketplace: a Claude Code plugin: what the marketplace's local clone lists now, read during the scan.
 */
export type UpdateSource =
  | { via: 'github_tree'; repo: string; path: string; hash: string }
  | { via: 'marketplace'; latestVersion: string | null; latestCommit: string | null; installedCommit: string | null };

export type FindingKind =
  | 'duplicate'
  | 'missing_link'
  | 'broken_link'
  | 'orphan_plugin'
  | 'weak_description'
  | 'parse_error'
  | 'outdated';

export type Severity = 'info' | 'warn' | 'high';

export interface Finding {
  /** Stable across scans so a dismissal sticks (§3.4). */
  fingerprint: string;
  kind: FindingKind;
  severity: Severity;
  /** Package keys the finding is about. */
  targets: string[];
  /** Message parameters; the renderer turns kind + params into text. */
  params: Record<string, string>;
}

export interface ScanResult {
  scannedAt: string;
  deviceId: string;
  packages: InstalledPackage[];
  findings: Finding[];
  /** Folders that were looked at, for the watcher and for display. */
  roots: Record<string, string>;
  /** Projects that were scanned: the ones in Settings plus any an agent installed into. */
  projects: ProjectRef[];
  /** Agents whose folders exist on this machine. */
  installedAgents?: Agent[];
  /** Findings hidden by the user (only in what main sends to the window). */
  dismissedCount?: number;
}
