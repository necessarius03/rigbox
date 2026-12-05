// Publishing one of your own skills (docs/SPEC.md §6.5): to a GitHub repo that `npx skills add`
// can install from, optionally also a Claude Code marketplace, or as a .zip for claude.ai.

/** Something the check found. Errors block publishing; warnings are shown. */
export interface PublishProblem {
  level: 'error' | 'warn';
  code:
    | 'no_skill_md'
    | 'no_frontmatter'
    | 'bad_frontmatter'
    | 'no_name'
    | 'name_format'
    | 'name_folder'
    | 'name_reserved'
    | 'no_description'
    | 'description_long'
    | 'description_xml'
    | 'secret_file'
    | 'secret_text'
    | 'link'
    | 'too_many_files'
    | 'too_large'
    | 'skipped';
  /** Message parameters (file, line, size…). */
  params: Record<string, string>;
}

export interface PublishFile {
  /** Path inside the skill folder, with forward slashes. */
  path: string;
  bytes: number;
}

export interface PublishCheck {
  key: string;
  name: string;
  description: string;
  files: PublishFile[];
  totalBytes: number;
  problems: PublishProblem[];
  ok: boolean;
}

export interface PublishTarget {
  /** The repository name on the signed-in GitHub account. */
  repo: string;
  /** Also make the repo a Claude Code marketplace (when it does not have one yet). */
  marketplace: boolean;
}

/** A file the publish writes besides the skill itself. */
export interface GeneratedFile {
  path: string;
  text: string;
  /** In a repo that exists: written only when the repo does not have this file. */
  ifMissing: boolean;
}

export interface PublishPreview {
  check: PublishCheck;
  /** The GitHub account `gh` is signed in to, or null with the reason in `account`. */
  owner: string | null;
  account: 'ok' | 'no_gh' | 'signed_out';
  repo: string;
  /** null while the account is unknown. */
  exists: boolean | null;
  /** A repo that exists but is private: `npx skills add` will not work for other people. */
  private: boolean;
  /** Where the skill goes in the repo: `skills/<name>`. */
  folder: string;
  generated: GeneratedFile[];
  commands: string[];
  installCommand: string | null;
  marketplaceCommand: string | null;
}

export interface PublishResult {
  ok: boolean;
  /** The repo page, when the push worked. */
  url: string | null;
  installCommand: string | null;
  marketplaceCommand: string | null;
  /** Nothing to push: the repo already has exactly this. */
  unchanged: boolean;
  /** Whether `npx skills add <repo> --list` found the skill after the push. */
  verified: boolean | null;
  log: string;
}

export interface ZipResult {
  /** null when the save dialog was cancelled. */
  file: string | null;
  bytes: number;
}

/** Names the Claude Code marketplace refuses or keeps for Anthropic. */
export const RESERVED_MARKETPLACES = [
  'claude-plugins-official',
  'claude-code-marketplace',
  'claude-code-plugins',
  'claude-marketplace',
  'anthropic-marketplace',
  'anthropic-plugins',
  'agent-skills',
];

/** kebab-case, the form skills.sh and Claude expect for a skill name. */
export const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** A GitHub repository name. */
export const REPO_NAME = /^[A-Za-z0-9._-]{1,100}$/;
