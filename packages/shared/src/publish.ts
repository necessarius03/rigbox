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
    | 'description_short'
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

/** Rigbox's own GitHub sign-in (the "Rigbox" GitHub App). */
export interface GithubAccount {
  /** no_app: this build has no GitHub App configured. */
  status: 'no_app' | 'signed_out' | 'signing_in' | 'signed_in';
  login: string | null;
  /** The code to type on github.com/login/device while signing in. */
  userCode: string | null;
  /** Why the last sign-in ended: denied, expired, or GitHub's message. */
  error: string | null;
  /** The app's slug, for its pages on github.com. */
  slug: string;
}

/** A repository the user let Rigbox write to. */
export interface GithubRepo {
  fullName: string;
  private: boolean;
  defaultBranch: string;
}

export interface PublishTarget {
  /** "owner/name", one of the repositories Rigbox may write to. */
  repo: string;
  /** Also make the repo a Claude Code marketplace (when it does not have one yet). */
  marketplace: boolean;
}

/** A file the publish writes besides the skill itself. */
export interface GeneratedFile {
  path: string;
  text: string;
  /** Written only when the repo does not have this file yet. */
  ifMissing: boolean;
}

/** What the commit does to one path of the repository. */
export type RepoChange = 'add' | 'change' | 'same' | 'remove' | 'keep';

export interface PublishPreview {
  check: PublishCheck;
  /** "owner/name". */
  repo: string;
  branch: string;
  /** No commits yet: the first file is written on its own to start the branch. */
  empty: boolean;
  /** A private repo: `npx skills add` will not work for other people. */
  private: boolean;
  /** Where the skill goes in the repo: `skills/<name>`. */
  folder: string;
  generated: GeneratedFile[];
  /** Every path the commit touches or keeps, by repo path. "keep": a generated file the repo already has. */
  changes: Record<string, RepoChange>;
  /** The commit message. */
  message: string;
  installCommand: string;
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
