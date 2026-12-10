import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { versionOf } from '../studio/version';
import { parse as parseJsonc, printParseErrorCode, type ParseError } from 'jsonc-parser';

export interface Problem {
  path: string;
  message: string;
}

/** Collects non-fatal problems found while scanning; a bad file never stops a scan. */
export class Problems {
  readonly list: Problem[] = [];
  add(p: string, message: string): void {
    this.list.push({ path: p, message });
  }
}

export function exists(p: string): boolean {
  try {
    fs.statSync(p);
    return true;
  } catch {
    return false;
  }
}

export function readJson<T = unknown>(p: string, problems?: Problems): T | null {
  let text: string;
  try {
    text = fs.readFileSync(p, 'utf8');
  } catch {
    return null; // missing is normal
  }
  // Comments and trailing commas are allowed: several agents write JSONC (Copilot, OpenCode, VS Code).
  const errors: ParseError[] = [];
  const value = parseJsonc(text.replace(/^﻿/, ''), errors, { allowTrailingComma: true }) as T;
  if (errors.length) {
    problems?.add(p, `invalid JSON: ${printParseErrorCode(errors[0]!.error)} at offset ${errors[0]!.offset}`);
    return null;
  }
  return value;
}

/** Child directory names (following links), sorted. Hidden entries are skipped unless asked. */
export function listDirs(dir: string, includeHidden = false): string[] {
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return [];
  }
  return entries
    .filter((n) => includeHidden || !n.startsWith('.'))
    .filter((n) => {
      try {
        return fs.statSync(path.join(dir, n)).isDirectory();
      } catch {
        return false;
      }
    })
    .sort();
}

export type EntryKind = 'dir' | 'link' | 'broken_link' | 'file' | 'missing';

/** What an entry is, without following it first. Windows junctions count as links. */
export function entryKind(p: string): EntryKind {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(p);
  } catch {
    return 'missing';
  }
  if (st.isSymbolicLink()) return exists(p) ? 'link' : 'broken_link';
  return st.isDirectory() ? 'dir' : 'file';
}

export function realpath(p: string): string | null {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
}

/** Case-insensitive on Windows, separator-agnostic. */
export function samePath(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const norm = (s: string) => {
    const r = path.resolve(s).replace(/[\\/]+$/, '');
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}

export interface SkillMeta {
  name: string;
  description: string;
  /** `metadata.version` (or `version`) in the frontmatter, for a skill with no manifest. */
  version: string | null;
}

/** Reads the YAML frontmatter of a SKILL.md. Falls back to the folder name. */
export function readSkillMd(file: string, problems: Problems): SkillMeta | null {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const fallback = path.basename(path.dirname(file));
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) {
    problems.add(file, 'no YAML frontmatter');
    return { name: fallback, description: '', version: null };
  }
  try {
    const fm = (parseYaml(m[1] ?? '') ?? {}) as Record<string, unknown>;
    const name = typeof fm.name === 'string' && fm.name.trim() ? fm.name.trim() : fallback;
    const description = typeof fm.description === 'string' ? fm.description.trim() : '';
    return { name, description, version: versionOf(fm) };
  } catch (e) {
    problems.add(file, `invalid frontmatter: ${(e as Error).message.split('\n')[0]}`);
    return { name: fallback, description: '', version: null };
  }
}

/** Skills a plugin ships: `<root>/skills/<dir>/SKILL.md`. */
export function pluginSkills(root: string, problems: Problems) {
  const skillsDir = path.join(root, 'skills');
  return listDirs(skillsDir).flatMap((dir) => {
    const meta = readSkillMd(path.join(skillsDir, dir, 'SKILL.md'), problems);
    return meta ? [{ name: meta.name, description: meta.description, relPath: `skills/${dir}` }] : [];
  });
}

/** Highest version folder: semver-ish compare, then name. */
export function latestVersionDir(dir: string): string | null {
  const versions = listDirs(dir);
  if (versions.length === 0) return null;
  const parts = (v: string) => v.split(/[.\-+]/).map((x) => (/^\d+$/.test(x) ? Number(x) : x));
  versions.sort((a, b) => {
    const pa = parts(a);
    const pb = parts(b);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = pa[i];
      const y = pb[i];
      if (x === undefined) return -1;
      if (y === undefined) return 1;
      if (x === y) continue;
      if (typeof x === 'number' && typeof y === 'number') return x - y;
      return String(x).localeCompare(String(y));
    }
    return 0;
  });
  return versions[versions.length - 1] ?? null;
}
