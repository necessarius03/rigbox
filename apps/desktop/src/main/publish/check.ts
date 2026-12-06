import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { SKILL_NAME, type PublishCheck, type PublishFile, type PublishProblem } from '@rigbox/shared';
import { asText } from '../explore/riskScan';
import { WEAK_DESCRIPTION_CHARS } from '../scanner/rules';

// What has to be true before a skill leaves the machine (§6.5): a proper name and description,
// nothing secret, a reasonable size. Errors block; warnings are shown next to the button.

export const MAX_FILES = 300;
export const MAX_BYTES = 20 * 1024 * 1024;
const WARN_BYTES = 5 * 1024 * 1024;
/** Text files bigger than this are not searched for secrets (they are still counted). */
const SCAN_BYTES = 1024 * 1024;

/** Left out of the published copy without a word: tooling clutter. */
const IGNORED = new Set(['.git', '.DS_Store', 'Thumbs.db', 'desktop.ini']);
/** Left out, and said so: these belong to the machine, not to the skill. */
const SKIPPED = new Set(['node_modules', '__pycache__', '.venv', 'venv']);

/** File names that hold credentials. */
const SECRET_FILE =
  /(^|\/)(\.env(\..+)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|credentials(\.json)?|id_(rsa|dsa|ecdsa|ed25519)|[^/]*\.(pem|key|p12|pfx|keystore|jks|ppk))$/i;
/** `.env.example` and friends are templates, not secrets. */
const SECRET_TEMPLATE = /\.(example|sample|template|dist)$/i;

/** Text that looks like a live credential. */
const SECRET_TEXT: [string, RegExp][] = [
  ['anthropic', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['openai', /\bsk-(proj-)?[A-Za-z0-9_-]{32,}/],
  ['github', /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{40,}/],
  ['aws', /\bAKIA[0-9A-Z]{16}\b/],
  ['slack', /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ['google', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['private_key', /-----BEGIN ([A-Z]+ )?PRIVATE KEY-----/],
];

/** The first line that looks like a live credential. */
export function findSecret(text: string): { line: number; kind: string } | null {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const hit = SECRET_TEXT.find(([, re]) => re.test(lines[i]!));
    if (hit) return { line: i + 1, kind: hit[0] };
  }
  return null;
}

export function fmtBytes(b: number): string {
  return b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`;
}

/** Every file of the skill, relative and with forward slashes, plus what was left out and why. */
export function listSkillFiles(dir: string): { files: PublishFile[]; links: string[]; skipped: string[] } {
  const files: PublishFile[] = [];
  const links: string[] = [];
  const skipped: string[] = [];
  const walk = (rel: string) => {
    for (const ent of fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = rel ? `${rel}/${ent.name}` : ent.name;
      if (IGNORED.has(ent.name)) continue;
      if (SKIPPED.has(ent.name)) {
        skipped.push(p);
        continue;
      }
      if (ent.isSymbolicLink()) links.push(p);
      else if (ent.isDirectory()) walk(p);
      else if (ent.isFile()) files.push({ path: p, bytes: fs.statSync(path.join(dir, p)).size });
      if (files.length > MAX_FILES) return;
    }
  };
  walk('');
  // SKILL.md first, then the other top-level files, then the folders.
  const rank = (p: string) => (p === 'SKILL.md' ? 0 : p.includes('/') ? 2 : 1);
  files.sort((a, b) => rank(a.path) - rank(b.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, links, skipped };
}

interface Frontmatter {
  ok: boolean;
  data: Record<string, unknown>;
}

function frontmatter(text: string): Frontmatter | null {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!m) return null;
  try {
    const data = parseYaml(m[1] ?? '') as unknown;
    return { ok: true, data: data && typeof data === 'object' ? (data as Record<string, unknown>) : {} };
  } catch {
    return { ok: false, data: {} };
  }
}

/** Checks the skill folder `dir` (a package of the library with this key). */
/** The frontmatter of a SKILL.md: a usable name and description. `folder`: the folder it must match, if any. */
export function checkSkillMd(text: string, folder: string | null): { name: string; description: string; problems: PublishProblem[] } {
  const problems: PublishProblem[] = [];
  const err = (code: PublishProblem['code'], params: Record<string, string> = {}) => problems.push({ level: 'error', code, params });
  const warn = (code: PublishProblem['code'], params: Record<string, string> = {}) => problems.push({ level: 'warn', code, params });
  let name = '';
  let description = '';
  const fm = frontmatter(text);
  if (!fm) err('no_frontmatter');
  else if (!fm.ok) err('bad_frontmatter');
  else {
    name = typeof fm.data.name === 'string' ? fm.data.name.trim() : '';
    description = typeof fm.data.description === 'string' ? fm.data.description.trim() : '';
    if (!name) err('no_name');
    else {
      if (!SKILL_NAME.test(name) || name.length > 64) err('name_format', { name });
      if (folder !== null && name !== folder) err('name_folder', { name, folder });
      if (/anthropic|claude/.test(name)) warn('name_reserved', { name });
    }
    if (!description) err('no_description');
    else {
      if (description.length > 1024) err('description_long', { length: String(description.length) });
      // Agents pick a skill by its description; a few words rarely say when to use it. The Library warns at the same length.
      if (description.length < WEAK_DESCRIPTION_CHARS) warn('description_short', { length: String(description.length) });
      if (/<\/?[A-Za-z][^>]*>/.test(description)) warn('description_xml');
    }
  }
  return { name, description, problems };
}

export function checkSkill(key: string, dir: string): PublishCheck {
  const problems: PublishProblem[] = [];
  const err = (code: PublishProblem['code'], params: Record<string, string> = {}) => problems.push({ level: 'error', code, params });
  const warn = (code: PublishProblem['code'], params: Record<string, string> = {}) => problems.push({ level: 'warn', code, params });
  const folder = path.basename(dir);

  const { files, links, skipped } = listSkillFiles(dir);
  const totalBytes = files.reduce((s, f) => s + f.bytes, 0);

  let name = '';
  let description = '';
  const md = files.find((f) => f.path === 'SKILL.md');
  if (!md) err('no_skill_md');
  else {
    const c = checkSkillMd(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), folder);
    ({ name, description } = c);
    problems.push(...c.problems);
  }

  for (const l of links) err('link', { file: l });
  for (const s of skipped) warn('skipped', { file: s });
  if (files.length > MAX_FILES) err('too_many_files', { count: String(MAX_FILES) });
  if (totalBytes > MAX_BYTES) err('too_large', { size: fmtBytes(totalBytes), max: fmtBytes(MAX_BYTES) });
  else if (totalBytes > WARN_BYTES) warn('too_large', { size: fmtBytes(totalBytes), max: fmtBytes(MAX_BYTES) });

  for (const f of files) {
    if (SECRET_FILE.test(f.path) && !SECRET_TEMPLATE.test(f.path)) {
      err('secret_file', { file: f.path });
      continue;
    }
    if (f.bytes > SCAN_BYTES) continue;
    const text = asText(fs.readFileSync(path.join(dir, f.path)));
    if (text === null) continue;
    const hit = findSecret(text); // one per file is enough to stop it
    if (hit) err('secret_text', { file: f.path, line: String(hit.line), kind: hit.kind });
  }

  return { key, name: name || folder, description, files: files.slice(0, MAX_FILES), totalBytes, problems, ok: !problems.some((p) => p.level === 'error') };
}
