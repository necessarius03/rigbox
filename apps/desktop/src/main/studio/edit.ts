import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { DRAFT_FILE, uuidv7, type DraftFile, type EditSaveRequest, type InstalledPackage, type SkillSource, type TriggerSet } from '@rigbox/shared';
import type { Plan } from '../manage/actions';
import { checkDraft, saveRequestSchema, type StudioPaths } from './create';
import { bumpOnSave } from './version';

// Opening an installed skill in the Studio. A skill you made (a plain folder, not installed from
// anywhere) is edited in place: the save copies the folder, writes your changes into the copy, and
// swaps it in, so the old folder goes to Rigbox's trash whole and undo puts it back. Anything else
// (skills.sh, a synced or bundled skill) would get its own version back on update, so it opens as
// a copy that you save as a new skill.

const MAX_TEXT = 200_000;
const MAX_REFS = 8;
const MAX_WALK = 500;
const TRIGGERS = 'evals/triggers.json';

export const editSaveSchema = saveRequestSchema.omit({ target: true }).extend({ key: z.string().min(1).max(400) }).strict();

/** Saved in place: a skill you made, as a real folder or a link to one. */
export const canEdit = (p: InstalledPackage): boolean => p.kind === 'skill' && p.sourceKind === 'local' && !p.readOnly;

/** The folder the skill really lives in (a link followed). */
const realDir = (p: InstalledPackage): string => fs.realpathSync(p.installPath);

/** Every file under dir, as a/b paths, sorted; folders that are never part of a skill are skipped. */
function walk(dir: string): string[] {
  const out: string[] = [];
  const go = (rel: string) => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (out.length >= MAX_WALK) return;
      if (e.name === '.git' || e.name === 'node_modules') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) go(r);
      else out.push(r);
    }
  };
  go('');
  return out.sort();
}

const readText = (file: string): string | null => {
  try {
    if (fs.statSync(file).size > MAX_TEXT) return null;
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

const triggerFile = z.object({ should: z.array(z.string()).default([]), shouldNot: z.array(z.string()).default([]) });

/** evals/triggers.json as the Studio writes it; null when missing or in some other shape (then it is left alone). */
function readTriggers(dir: string): TriggerSet | null {
  const text = readText(path.join(dir, TRIGGERS));
  if (text === null) return null;
  try {
    const t = triggerFile.safeParse(JSON.parse(text));
    return t.success ? t.data : null;
  } catch {
    return null;
  }
}

export function readSkill(p: InstalledPackage): SkillSource {
  if (p.kind !== 'skill') throw new Error('not a skill');
  const dir = realDir(p);
  const skillMd = readText(path.join(dir, 'SKILL.md'));
  if (skillMd === null) throw new Error('SKILL.md is missing or too large to edit here');
  const all = walk(dir);
  const files: DraftFile[] = [];
  for (const rel of all) {
    if (!DRAFT_FILE.test(rel) || files.length >= MAX_REFS) continue;
    const text = readText(path.join(dir, rel));
    if (text !== null) files.push({ path: rel, text });
  }
  const triggers = readTriggers(dir);
  const known = new Set(['SKILL.md', ...files.map((f) => f.path), ...(triggers ? [TRIGGERS] : [])]);
  return {
    key: p.key,
    name: path.basename(dir),
    path: dir,
    editable: canEdit(p),
    skillMd,
    files,
    triggers,
    others: all.filter((x) => !known.has(x)),
  };
}

/** The folder name the edited skill must keep. */
export const editFolder = (p: InstalledPackage): string => path.basename(realDir(p));

/**
 * Stages the edited skill (a copy of the folder with the changes written in) and returns the plan
 * that swaps it in, with its undo. `backup` is where the old folder goes.
 */
export function editPlan(paths: StudioPaths, p: InstalledPackage, req: EditSaveRequest): { plan: Plan; stage: string; dir: string; backup: string } {
  if (!canEdit(p)) throw new Error('this skill is not one you made; open it as a copy');
  const dir = realDir(p);
  const name = path.basename(dir);
  const check = checkDraft(paths, req.skillMd, req.files, name);
  if (!check.ok) throw new Error('the draft does not pass the check');
  const stage = path.join(paths.dataDir, 'studio', uuidv7(), name);
  fs.mkdirSync(path.dirname(stage), { recursive: true });
  fs.cpSync(dir, stage, { recursive: true, verbatimSymlinks: true });
  fs.writeFileSync(path.join(stage, 'SKILL.md'), bumpOnSave(readText(path.join(dir, 'SKILL.md')), req.skillMd));
  for (const f of req.files) {
    fs.mkdirSync(path.dirname(path.join(stage, f.path)), { recursive: true });
    fs.writeFileSync(path.join(stage, f.path), f.text);
  }
  // Test prompts: written when there are some or the skill had the file, unless that file is in a
  // shape the Studio does not read (then it is someone else's format, kept as it is).
  const file = path.join(dir, TRIGGERS);
  const had = fs.existsSync(file);
  const ours = had && readTriggers(dir) !== null;
  if (ours || (!had && (req.triggers.should.length || req.triggers.shouldNot.length))) {
    fs.mkdirSync(path.join(stage, 'evals'), { recursive: true });
    fs.writeFileSync(path.join(stage, TRIGGERS), JSON.stringify({ version: 1, should: req.triggers.should, shouldNot: req.triggers.shouldNot }, null, 2) + '\n');
  }
  const backup = path.join(paths.dataDir, 'trash', uuidv7(), name);
  const edited = path.join(paths.dataDir, 'trash', uuidv7(), name);
  return {
    plan: {
      kind: 'edit',
      name,
      steps: [
        { type: 'move', from: dir, to: backup },
        { type: 'move', from: stage, to: dir },
      ],
      // Undo keeps the edited version in the trash too, never deletes it.
      undo: [
        { type: 'move', from: dir, to: edited },
        { type: 'move', from: backup, to: dir },
      ],
    },
    stage,
    dir,
    backup,
  };
}
