import type { PublishProblem } from './publish';

// Skill Studio (docs/SPEC.md §6.4): writing skills with Claude, through the user's own Claude Code
// login (the `claude` CLI) or their own API key.

/**
 * How the Studio reaches a model: the installed Claude Code (`claude`) or Codex (`codex`) on the
 * user's own sign-in, or the Claude API with their own key.
 */
export type StudioEngine = 'claude' | 'codex' | 'api';

export interface StudioEngineState {
  engine: StudioEngine;
  /** Which CLIs are installed. */
  installed: { claude: boolean; codex: boolean };
}

/** The user's Claude API key, as the renderer may see it: never the key itself. */
export interface ClaudeKeyState {
  set: boolean;
  /** The last 4 characters, to tell keys apart. */
  last4: string | null;
  /** false: the OS has no key store, so the key lasts only until Rigbox closes. */
  saved: boolean;
}

/** What you tell the Studio about the skill you want. */
export interface DraftRequest {
  /** What the skill is for. */
  purpose: string;
  /** Things you would type to the agent when you want it. */
  examples: string[];
  /** Anything else: conventions, a sample, a document to follow. */
  notes: string;
}

/** A file next to SKILL.md: only references/*.md, which the agent reads when SKILL.md says to. */
export interface DraftFile {
  path: string;
  text: string;
}

export interface TriggerSet {
  /** Prompts that should make the agent use the skill. */
  should: string[];
  /** Prompts that should not, some close to other installed skills. */
  shouldNot: string[];
}

export interface SkillDraft {
  /** The whole SKILL.md, frontmatter included. */
  skillMd: string;
  files: DraftFile[];
  triggers: TriggerSet;
  /** Further ideas from the model, shown as notes. */
  suggestions: string[];
  model: string;
  /** Which way it was written: on the user's Claude or ChatGPT plan through a CLI, or billed to the API key. */
  engine: StudioEngine;
  usage: { inputTokens: number; outputTokens: number; usd: number };
}

/** Where a new skill goes. both: ~/.agents/skills, which Codex reads, with a link for Claude Code. */
export type StudioTarget = 'claude' | 'codex' | 'both';

export interface DraftCheck {
  name: string;
  description: string;
  /** `metadata.version` in the frontmatter; a skill gets 1.0.0 when first saved, and one more patch each time it is saved after an edit. */
  version: string | null;
  problems: PublishProblem[];
  ok: boolean;
  /** Where the skill would be saved, for each target; null when the name is not usable yet. */
  paths: Record<StudioTarget, string> | null;
  /** Some target already has a skill of this name. */
  taken: StudioTarget[];
}

export interface SaveRequest {
  skillMd: string;
  files: DraftFile[];
  triggers: TriggerSet;
  target: StudioTarget;
}

/** An installed skill opened in the Studio. */
export interface SkillSource {
  key: string;
  name: string;
  /** Its folder (a link is followed to the real one). */
  path: string;
  /**
   * true: a skill you made, saved in place. false: one installed from somewhere that would put its
   * own version back on update, so the Studio opens a copy to save as a new skill of your own.
   */
  editable: boolean;
  skillMd: string;
  /** references/*.md, which the Studio edits. */
  files: DraftFile[];
  /** evals/triggers.json, if the skill has one. */
  triggers: TriggerSet | null;
  /** Every other file in the folder: kept as it is when saved in place, not copied by a fork. */
  others: string[];
}

export interface EditSaveRequest {
  key: string;
  skillMd: string;
  files: DraftFile[];
  triggers: TriggerSet;
}

/** Asking the model to improve a skill (§6.4.2): the skill as it is in the editor and what to change. */
export interface ImproveRequest {
  skillMd: string;
  files: DraftFile[];
  triggers: TriggerSet;
  /** What the user asks for; may be empty when the failing prompts say enough. */
  instruction: string;
  /** Test prompts the current description gets wrong, from the last score; null when not scored. */
  failing: TriggerSet | null;
  /** The app's language, for the reasons the model gives. */
  language: string;
}

/** One part the model changed, and why. `part`: "description", "instructions" or a references/ path. */
export interface ImproveChange {
  part: string;
  reason: string;
}

export interface SkillImprovement {
  /** The new SKILL.md: the same frontmatter (name and every other field kept), the new description and body. */
  skillMd: string;
  /** Every references/*.md after the change. */
  files: DraftFile[];
  changes: ImproveChange[];
  summary: string;
  model: string;
  engine: StudioEngine;
  usage: SkillDraft['usage'];
}

export interface ScoreRequest {
  skillMd: string;
  triggers: TriggerSet;
}

/** Whether an agent would pick the skill for each test prompt, judged from names and descriptions. */
export interface TriggerScore {
  /** The description that was scored. */
  description: string;
  /** For each "should" prompt: picked (right) or not. */
  should: boolean[];
  /** For each "should not" prompt: picked (wrong) or not. */
  shouldNot: boolean[];
  model: string;
  engine: StudioEngine;
  usage: SkillDraft['usage'];
}

/** A references/ file name the Studio writes. */
export const DRAFT_FILE = /^references\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.md$/;
