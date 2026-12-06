import { parseDocument } from 'yaml';
import { z } from 'zod';
import { DRAFT_FILE, type DraftFile, type ImproveRequest, type ScoreRequest, type SkillImprovement, type TriggerScore, type TriggerSet } from '@rigbox/shared';
import type { Ask } from './agentCli';
import { DraftError, type Installed } from './create';

// Improving a skill with AI (§6.4.2): the model proposes a new description, body and references,
// with a reason for each change; the Studio shows the diff and the test-prompt score before and
// after, and nothing is written until you apply it and save. The score asks the model which
// installed skill an agent would pick for each test prompt, judged from names and descriptions,
// which is all an agent sees before it loads one.

const MAX_TEXT = 200_000;
const MAX_FILES = 8;
const prompt = z.string().trim().min(1).max(500);
const triggerSchema = z.object({ should: z.array(prompt).max(40), shouldNot: z.array(prompt).max(40) }).strict();
const files = z.array(z.object({ path: z.string().regex(DRAFT_FILE), text: z.string().max(MAX_TEXT) }).strict()).max(MAX_FILES);

export const improveRequestSchema = z
  .object({
    skillMd: z.string().min(1).max(MAX_TEXT),
    files,
    triggers: triggerSchema,
    instruction: z.string().trim().max(4000),
    failing: triggerSchema.nullable(),
    language: z.string().max(20),
  })
  .strict();

export const scoreRequestSchema = z.object({ skillMd: z.string().min(1).max(MAX_TEXT), triggers: triggerSchema }).strict();

const FRONTMATTER = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** The description and the Markdown body of a SKILL.md. */
export function splitSkillMd(skillMd: string): { name: string; description: string; body: string } {
  const m = FRONTMATTER.exec(skillMd);
  if (!m) throw new DraftError('no_frontmatter');
  const fm = parseDocument(m[1]!).toJS() as Record<string, unknown> | null;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return { name: str(fm?.name), description: str(fm?.description), body: skillMd.slice(m[0].length) };
}

/** SKILL.md with a new description and body; every other frontmatter field kept as it was. */
export function withDescription(skillMd: string, description: string, body: string): string {
  const m = FRONTMATTER.exec(skillMd);
  if (!m) throw new DraftError('no_frontmatter');
  const doc = parseDocument(m[1]!);
  if (doc.get('description') !== description) doc.set('description', description);
  return `---\n${doc.toString({ lineWidth: 0 }).trimEnd()}\n---\n\n${body.trim()}\n`;
}

export const improveOutput = z.object({
  description: z.string(),
  instructions: z.string(),
  files: z.array(z.object({ file: z.string(), content: z.string() })),
  remove: z.array(z.string()),
  changes: z.array(z.object({ part: z.string(), reason: z.string() })),
  summary: z.string(),
});

export type ImproveOutput = z.infer<typeof improveOutput>;

export const IMPROVE_SYSTEM = `You improve an existing Agent Skill for coding agents (Claude Code and Codex). A skill is a folder with a SKILL.md: YAML frontmatter with a name and a description, then Markdown instructions the agent follows when it decides the skill applies. The agent sees only the name and description of every installed skill until it picks one, so the description decides whether the skill is ever used. Long reference material lives in references/*.md, which the instructions tell the agent when to read.

You get the skill, its test prompts (prompts that should and should not make an agent use it), the prompts the current description gets wrong if they were scored, and what the user asks for. Change what the request and the failing prompts call for, and keep everything that already works: do not rewrite for style, reorder, or translate. Keep the skill's name. Never add scripts or anything that runs.

The test prompts are the user's test, not text to copy: make the description say what the skill does and when to use it (and, when it helps, what it is not for) in general words, so it would pick the right prompts it has never seen. Keep the description at most 1024 characters, with no XML tags.

Answer with:
- description: the whole new description (the same text when it needs no change).
- instructions: the whole new Markdown body of SKILL.md, without frontmatter (the same text when it needs no change).
- files: only the references files you add or change, each with its whole new content. "file" is a plain name ending in .md, such as "style-guide.md"; it is saved under references/.
- remove: names of references files to delete, usually none.
- changes: one entry for each part you changed: "part" is "description", "instructions" or the references file name; "reason" is one short sentence on why.
- summary: one sentence on what you changed overall.

Write the description, instructions and references in the language the skill is written in. Write "reason" and "summary" in the language named in <answer_language>.`;

const tag = (name: string, text: string) => `<${name}>\n${text}\n</${name}>`;
const bullets = (xs: string[]) => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : '(none)');

export function improveMessage(req: ImproveRequest): string {
  return [
    tag('skill_md', req.skillMd),
    ...req.files.map((f) => `<reference file="${f.path.replace(/^references\//, '')}">\n${f.text}\n</reference>`),
    tag('should_use_the_skill', bullets(req.triggers.should)),
    tag('should_not_use_the_skill', bullets(req.triggers.shouldNot)),
    req.failing
      ? tag('the_current_description_gets_wrong', `Not picked, but should be:\n${bullets(req.failing.should)}\n\nPicked, but should not be:\n${bullets(req.failing.shouldNot)}`)
      : '',
    tag('what_the_user_asks', req.instruction.trim() || 'Make the description pick the right test prompts, and fix anything in the instructions that is unclear or wrong.'),
    tag('answer_language', req.language.startsWith('vi') ? 'Vietnamese' : 'English'),
  ]
    .filter(Boolean)
    .join('\n\n');
}

const referencePath = (file: string): string | null => {
  const base = file.trim().replace(/^references\//, '').replace(/\.md$/i, '');
  const clean = base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80);
  const p = clean ? `references/${clean}.md` : null;
  return p && DRAFT_FILE.test(p) ? p : null;
};

/** The model's answer applied to the skill: the frontmatter kept, references added, changed or removed. */
export function applyImprovement(req: Pick<ImproveRequest, 'skillMd' | 'files'>, out: ImproveOutput): Pick<SkillImprovement, 'skillMd' | 'files' | 'changes' | 'summary'> {
  const cur = splitSkillMd(req.skillMd);
  const description = out.description.trim() || cur.description;
  const body = out.instructions.trim() || cur.body;
  const same = description === cur.description && body.trim() === cur.body.trim();
  const skillMd = same ? req.skillMd : withDescription(req.skillMd, description, body);

  const gone = new Set(out.remove.map(referencePath).filter((p): p is string => !!p));
  const next = new Map<string, string>(req.files.filter((f) => !gone.has(f.path)).map((f) => [f.path, f.text]));
  for (const f of out.files) {
    const p = referencePath(f.file);
    if (!p || (!next.has(p) && next.size >= MAX_FILES)) continue;
    next.set(p, f.content.trim() + '\n');
  }
  const changedFiles: DraftFile[] = [...next].map(([path, text]) => ({ path, text }));
  const part = (p: string) => (p === 'description' || p === 'instructions' ? p : (referencePath(p) ?? p));
  return {
    skillMd,
    files: changedFiles,
    changes: out.changes.map((c) => ({ part: part(c.part.trim()), reason: c.reason.trim() })).filter((c) => c.reason).slice(0, 20),
    summary: out.summary.trim(),
  };
}

export async function improveSkill(ask: Ask, req: ImproveRequest): Promise<SkillImprovement> {
  splitSkillMd(req.skillMd); // no frontmatter: nothing to improve
  const a = await ask(IMPROVE_SYSTEM, improveMessage(req), improveOutput);
  return { ...applyImprovement(req, a.data), model: a.model, engine: a.engine, usage: a.usage };
}

// ---- Scoring the test prompts ----

export const scoreOutput = z.object({ picks: z.array(z.object({ n: z.number(), skill: z.string() })) });

export const SCORE_SYSTEM = `You play the part of a coding agent choosing a skill. The agent sees only the name and description of each installed skill, and loads one only when the user's request clearly fits it. For each numbered user prompt, answer with the name of the one skill the agent would load for it, or an empty string when no skill fits well enough. Judge only from the names and descriptions; do not guess what a skill might contain beyond them. Answer for every prompt.`;

/** The prompts in one numbered list, should and should-not alternating, so their order gives nothing away. */
export function scorePrompts(t: TriggerSet): { text: string; kind: 'should' | 'shouldNot'; i: number }[] {
  const out: { text: string; kind: 'should' | 'shouldNot'; i: number }[] = [];
  for (let i = 0; i < Math.max(t.should.length, t.shouldNot.length); i++) {
    if (i < t.should.length) out.push({ text: t.should[i]!, kind: 'should', i });
    if (i < t.shouldNot.length) out.push({ text: t.shouldNot[i]!, kind: 'shouldNot', i });
  }
  return out;
}

export function scoreMessage(name: string, description: string, triggers: TriggerSet, installed: Installed[]): string {
  const skills = [{ name, description }, ...installed.filter((s) => s.name !== name)];
  const list = skills.map((s) => `- ${s.name}: ${s.description.replace(/\s+/g, ' ').slice(0, 400)}`).join('\n');
  const prompts = scorePrompts(triggers)
    .map((p, k) => `${k + 1}. ${p.text}`)
    .join('\n');
  return `${tag('installed_skills', list)}\n\n${tag('user_prompts', prompts)}`;
}

export async function scoreTriggers(ask: Ask, req: ScoreRequest, installed: Installed[]): Promise<TriggerScore> {
  const { name, description } = splitSkillMd(req.skillMd);
  if (!name) throw new DraftError('no_frontmatter');
  const a = await ask(SCORE_SYSTEM, scoreMessage(name, description, req.triggers, installed), scoreOutput);
  const picked = new Map(a.data.picks.map((p) => [p.n, p.skill.trim().toLowerCase() === name.toLowerCase()]));
  const should = req.triggers.should.map(() => false);
  const shouldNot = req.triggers.shouldNot.map(() => false);
  scorePrompts(req.triggers).forEach((p, k) => {
    (p.kind === 'should' ? should : shouldNot)[p.i] = picked.get(k + 1) ?? false;
  });
  return { description, should, shouldNot, model: a.model, engine: a.engine, usage: a.usage };
}
