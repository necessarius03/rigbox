import type { Agent } from './model';

/** Where Explore finds things to install. */
export type CatalogSource = 'claude' | 'codex' | 'antigravity' | 'skills_sh';

export interface CatalogComponents {
  skills: string[];
  commands: number;
  agents: number;
  hooks: number;
  mcpServers: string[];
}

/** One installable thing in a marketplace or on skills.sh. */
export interface CatalogItem {
  /** `claude:<name>@<market>`, `codex:<name>@<market>`, `antigravity:<name>@<market>` or `skills_sh:<owner/repo>/<skill>`. */
  id: string;
  source: CatalogSource;
  name: string;
  displayName: string;
  description: string;
  /** Marketplace name, or "owner/repo" for skills.sh. */
  locator: string;
  version: string | null;
  category: string | null;
  author: string | null;
  homepage: string | null;
  installs: number | null;
  /** Tokens the plugin adds to every session (Claude catalog only). */
  tokensAlwaysOn: number | null;
  components: CatalogComponents | null;
  /** Package key it would have once installed, to tell if it already is. */
  installedKey: string;
}

export interface SkillAudit {
  provider: string;
  status: string;
  risk: string | null;
  summary: string;
}

export interface PreviewFile {
  path: string;
  bytes: number;
  /** Runs code: scripts, hooks, MCP servers. */
  executable: boolean;
}

/** A line a static scan flagged. Rules only: it never runs anything. */
export interface ScanHit {
  file: string;
  /** 1-based. */
  line: number;
  severity: 'high' | 'medium' | 'info';
  rule: string;
  text: string;
}

export type RiskLevel = 'low' | 'medium' | 'high';

/** One file's text, for the review screen. */
export interface FileContent {
  path: string;
  text: string | null;
  /** Why there is no text. */
  reason: 'binary' | 'too_large' | 'missing' | null;
}

export interface CatalogPreview {
  id: string;
  description: string;
  files: PreviewFile[];
  audits: SkillAudit[];
  hits: ScanHit[];
  risk: RiskLevel;
  /** Skills inside, with their descriptions, when the content is available. */
  skills: { name: string; description: string }[];
  /** Why some details are missing (content not downloaded yet, offline…). */
  note: string | null;
}

/** `project` is a project key from the scan; omitted means the user scope. Codex and Antigravity have no project scope. */
export type InstallRequest =
  | { source: 'claude'; name: string; market: string; project?: string }
  | { source: 'codex'; name: string; market: string }
  | { source: 'antigravity'; name: string; market: string }
  | { source: 'skills_sh'; repo: string; skill: string; agents: Agent[]; project?: string };

/** How a file differs between the installed version and the one an update would bring. */
export interface UpdateFile {
  path: string;
  status: 'added' | 'removed' | 'changed' | 'same';
  executable: boolean;
  /** Size in the new version, or the old one for a removed file. */
  bytes: number;
}

/** The review before an update: what changes, and what the scan finds in the new version. */
export interface UpdatePreview {
  key: string;
  name: string;
  current: string | null;
  latest: string | null;
  files: UpdateFile[];
  /** Scan of the new version. `isNew`: the installed version has no such line. */
  hits: (ScanHit & { isNew: boolean })[];
  audits: SkillAudit[];
  risk: RiskLevel;
  /** remote_source: the new files are not on this machine, so there is nothing to compare. */
  note: 'remote_source' | 'no_files' | null;
  steps: string[];
}

/** Both sides of one file, for the diff. */
export interface FileChange {
  path: string;
  old: FileContent;
  new: FileContent;
}
