import fs from 'node:fs';
import path from 'node:path';
import type Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { stringify as toYaml } from 'yaml';
import { z } from 'zod';
import { FIRST_VERSION, skillVersion, withVersion } from './version';
import {
  DRAFT_FILE,
  uuidv7,
  type DraftCheck,
  type DraftFile,
  type DraftRequest,
  type PublishProblem,
  type SaveRequest,
  type SkillDraft,
  type StudioEngine,
  type StudioTarget,
  type TriggerSet,
} from '@rigbox/shared';
import type { Plan } from '../manage/actions';
import { checkSkillMd, findSecret } from '../publish/check';

// Creating a skill with Claude (§6.4.1): you say what it is for and how you would ask for it, Claude
// writes SKILL.md (and references/ when the detail is long) plus a trigger-test set, you edit the
// draft, and Rigbox saves it as a hand-made skill. Sent to the model: what you typed, and the name
// and description of the skills already installed, so the new one does not overlap them.

/** The Studio's model (§6.4.5: the latest Sonnet for writing). */
export const STUDIO_MODEL = 'claude-sonnet-5-5';
/** USD per million tokens, input and output, for the cost shown after a draft. */
const PRICE = { input: 2, output: 10 };
const MAX_FILES = 8;
const MAX_TEXT = 200_000;

export const draftRequestSchema = z
  .object({
    purpose: z.string().trim().min(10).max(4000),
    examples: z.array(z.string().trim().min(1).max(500)).max(20),
    notes: z.string().max(20_000),
  })
  .strict();

const triggerSchema = z.object({ should: z.array(z.string().max(500)).max(40), shouldNot: z.array(z.string().max(500)).max(40) }).strict();

export const saveRequestSchema = z
  .object({
    skillMd: z.string().min(1).max(MAX_TEXT),
    files: z.array(z.object({ path: z.string().regex(DRAFT_FILE), text: z.string().max(MAX_TEXT) }).strict()).max(MAX_FILES),
    triggers: triggerSchema,
    target: z.enum(['claude', 'codex', 'both']),
  })
  .strict();

/** What the model answers with (structured output). */
export const draftOutput = z.object({
  name: z.string(),
  description: z.string(),
  instructions: z.string(),
  references: z.array(z.object({ file: z.string(), content: z.string() })),
  triggers: z.object({ should: z.array(z.string()), should_not: z.array(z.string()) }),
  suggestions: z.array(z.string()),
});

export type DraftOutput = z.infer<typeof draftOutput>;

export const SYSTEM = `You write Agent Skills for coding agents (Claude Code and Codex). A skill is a folder with a SKILL.md: YAML frontmatter with a name and a description, then Markdown instructions the agent follows when it decides the skill applies. The agent sees only the name and description of every installed skill until it picks one, so the description decides whether the skill is ever used.

Write:
- name: lowercase kebab-case, at most 64 characters, specific to what the skill does. Never use the words "claude" or "anthropic". It must not be one of the names already taken.
- description: one or two sentences, at most 1024 characters, no XML tags. Say what the skill does and when to use it, with the words a user would actually type. Make it distinct from the installed skills you are shown, so the agent does not pick the wrong one.
- instructions: the Markdown body of SKILL.md, without frontmatter. Write to the agent in the imperative. Give concrete steps in order, the checks to run, and a short example of the expected result where it helps. Keep it short: what the agent needs every time. Put long reference material (API details, style guides, tables) in references instead, and say in the instructions when to read each file.
- references: zero or more extra Markdown files. Each "file" is a plain file name ending in .md, such as "style-guide.md"; it is saved under references/. Leave the list empty when SKILL.md is enough.
- triggers: about 10 prompts that should make an agent use this skill and about 10 that should not. Make several of the "should_not" prompts close to the installed skills or to neighbouring tasks, so the test can tell them apart. Write them as a user would type them.
- suggestions: up to 3 short notes on what the user could add or decide (a script worth writing, a convention to confirm). Leave it empty when there is nothing useful to say.

Do not write scripts or anything that runs; this skill is instructions only. Do not invent facts about the user's project, tools or conventions: when the request leaves something open, write the instruction so the agent asks or checks. Write the description, instructions, references and triggers in the language the user wrote their request in.`;

export interface Installed {
  name: string;
  description: string;
}

export function userMessage(req: DraftRequest, installed: Installed[]): string {
  const list = installed.length ? installed.map((s) => `- ${s.name}: ${s.description.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n') : '(none)';
  return [
    `<skills_already_installed>\n${list}\n</skills_already_installed>`,
    `<what_the_skill_is_for>\n${req.purpose}\n</what_the_skill_is_for>`,
    req.examples.length ? `<prompts_the_user_would_type>\n${req.examples.map((e) => `- ${e}`).join('\n')}\n</prompts_the_user_would_type>` : '',
    req.notes.trim() ? `<notes_and_material>\n${req.notes}\n</notes_and_material>` : '',
    'Write the skill.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** SKILL.md from its parts, with the frontmatter written by a YAML library so any text is safe in it. */
export function composeSkillMd(name: string, description: string, body: string): string {
  const fm = toYaml({ name, description, metadata: { version: FIRST_VERSION } }, { lineWidth: 0 }).trimEnd();
  return `---\n${fm}\n---\n\n${body.trim()}\n`;
}

const referenceFile = (file: string): string | null => {
  const base = file.trim().replace(/^references\//, '').replace(/\.md$/i, '');
  const clean = base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80);
  return clean ? `references/${clean}.md` : null;
};

export class DraftError extends Error {}

/** One structured answer from a model, with what it cost. */
export interface Asked<T> {
  data: T;
  model: string;
  engine: StudioEngine;
  usage: SkillDraft['usage'];
}

/** One structured answer from the Claude API, on the user's key. */
export async function askApi<T>(client: Anthropic, system: string, user: string, schema: z.ZodType<T>, signal?: AbortSignal): Promise<Asked<T>> {
  const res = await client.beta.messages.parse(
    {
      model: STUDIO_MODEL,
      max_tokens: 16000,
      // If the model declines, Anthropic retries on its fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { format: betaZodOutputFormat(schema) },
    },
    { signal },
  );
  if (res.stop_reason === 'refusal') throw new DraftError('refused');
  if (res.stop_reason === 'max_tokens') throw new DraftError('too_long');
  if (!res.parsed_output) throw new DraftError('bad_output');
  const input = res.usage.input_tokens + (res.usage.cache_creation_input_tokens ?? 0) + (res.usage.cache_read_input_tokens ?? 0);
  const output = res.usage.output_tokens;
  return { data: res.parsed_output as T, model: res.model, engine: 'api', usage: { inputTokens: input, outputTokens: output, usd: (input * PRICE.input + output * PRICE.output) / 1_000_000 } };
}

export async function draftSkill(client: Anthropic, req: DraftRequest, installed: Installed[], signal?: AbortSignal): Promise<SkillDraft> {
  const res = await client.beta.messages.parse(
    {
      model: STUDIO_MODEL,
      max_tokens: 16000,
      // If the model declines, Anthropic retries on its fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content: userMessage(req, installed) }],
      output_config: { format: betaZodOutputFormat(draftOutput) },
    },
    { signal },
  );
  if (res.stop_reason === 'refusal') throw new DraftError('refused');
  if (res.stop_reason === 'max_tokens') throw new DraftError('too_long');
  if (!res.parsed_output) throw new DraftError('bad_output');
  const input = res.usage.input_tokens + (res.usage.cache_creation_input_tokens ?? 0) + (res.usage.cache_read_input_tokens ?? 0);
  const output = res.usage.output_tokens;
  return toDraft(res.parsed_output, res.model, 'api', { inputTokens: input, outputTokens: output, usd: (input * PRICE.input + output * PRICE.output) / 1_000_000 });
}

/** The model's answer as a draft: SKILL.md composed, reference names made safe, lists trimmed. */
export function toDraft(out: DraftOutput, model: string, engine: StudioEngine, usage: SkillDraft['usage']): SkillDraft {
  const files: DraftFile[] = [];
  for (const r of out.references) {
    const p = referenceFile(r.file);
    if (p && DRAFT_FILE.test(p) && !files.some((f) => f.path === p) && files.length < MAX_FILES) files.push({ path: p, text: r.content.trim() + '\n' });
  }
  const clean = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean).slice(0, 40);
  return {
    skillMd: composeSkillMd(out.name.trim(), out.description.trim(), out.instructions),
    files,
    triggers: { should: clean(out.triggers.should), shouldNot: clean(out.triggers.should_not) },
    suggestions: clean(out.suggestions).slice(0, 3),
    model,
    engine,
    usage,
  };
}

export interface StudioPaths {
  home: string;
  codexDir: string;
  /** Rigbox's own data folder: the draft is staged there, and undo moves the skill to its trash. */
  dataDir: string;
}

const exists = (p: string) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

export function targetPaths(p: StudioPaths, name: string): Record<StudioTarget, string> {
  return {
    claude: path.join(p.home, '.claude', 'skills', name),
    codex: path.join(p.codexDir, 'skills', name),
    both: path.join(p.home, '.agents', 'skills', name),
  };
}

/**
 * Is the draft fit to save, and where would it go. With `folder` (a skill saved in place) the name
 * must stay the folder's, and there is no new place to choose.
 */
export function checkDraft(p: StudioPaths, skillMd: string, files: DraftFile[], folder: string | null = null): DraftCheck {
  const c = checkSkillMd(skillMd, folder);
  const problems: PublishProblem[] = [...c.problems];
  for (const f of [{ path: 'SKILL.md', text: skillMd }, ...files]) {
    const hit = findSecret(f.text);
    if (hit) problems.push({ level: 'error', code: 'secret_text', params: { file: f.path, line: String(hit.line), kind: hit.kind } });
  }
  const ok = !problems.some((x) => x.level === 'error');
  if (folder !== null) return { name: c.name, description: c.description, version: skillVersion(skillMd), problems, ok, paths: null, taken: [] };
  const usable = !c.problems.some((x) => x.code === 'no_frontmatter' || x.code === 'bad_frontmatter' || x.code === 'no_name' || x.code === 'name_format');
  const paths = usable ? targetPaths(p, c.name) : null;
  const claudeLink = paths?.claude;
  const taken: StudioTarget[] = !paths
    ? []
    : (['claude', 'codex', 'both'] as const).filter((t) => exists(paths[t]) || (t === 'both' && !!claudeLink && exists(claudeLink)));
  return { name: c.name, description: c.description, version: skillVersion(skillMd), problems, ok, paths, taken };
}

/** Writes the draft to a staging folder and returns the plan that moves it into place, with its undo. */
export function savePlan(p: StudioPaths, req: SaveRequest): Plan {
  const check = checkDraft(p, req.skillMd, req.files);
  if (!check.ok || !check.paths) throw new Error('the draft does not pass the check');
  if (check.taken.includes(req.target)) throw new Error(`a skill named ${check.name} is already there`);
  const dest = check.paths[req.target];
  const stage = path.join(p.dataDir, 'studio', uuidv7(), check.name);
  fs.mkdirSync(path.join(stage, 'evals'), { recursive: true });
  fs.writeFileSync(path.join(stage, 'SKILL.md'), skillVersion(req.skillMd) ? req.skillMd : withVersion(req.skillMd, FIRST_VERSION));
  for (const f of req.files) {
    fs.mkdirSync(path.dirname(path.join(stage, f.path)), { recursive: true });
    fs.writeFileSync(path.join(stage, f.path), f.text);
  }
  const triggers: TriggerSet & { version: number } = { version: 1, should: req.triggers.should, shouldNot: req.triggers.shouldNot };
  fs.writeFileSync(path.join(stage, 'evals', 'triggers.json'), JSON.stringify(triggers, null, 2) + '\n');

  const link = req.target === 'both' ? check.paths.claude : null;
  const trash = path.join(p.dataDir, 'trash', uuidv7(), check.name);
  return {
    kind: 'create',
    name: check.name,
    steps: [{ type: 'move', from: stage, to: dest }, ...(link ? [{ type: 'link' as const, at: link, target: dest }] : [])],
    undo: [...(link ? [{ type: 'unlink' as const, at: link }] : []), { type: 'move', from: dest, to: trash }],
  };
}
