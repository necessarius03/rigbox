import { parseDocument } from 'yaml';

// A skill you make has no manifest to carry a version, so it lives in the SKILL.md frontmatter, under
// `metadata` (the place the Agent Skills spec leaves for fields of your own): `metadata.version`.
// A top-level `version`, which some skills use, is read and kept where it is.

export const FIRST_VERSION = '1.0.0';

const FRONTMATTER = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/** The version in a parsed frontmatter: `metadata.version`, else `version`. */
export function versionOf(fm: Record<string, unknown> | null | undefined): string | null {
  const pick = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : null);
  const meta = fm?.metadata;
  return (meta && typeof meta === 'object' ? pick((meta as Record<string, unknown>).version) : null) ?? pick(fm?.version);
}

/** The version a SKILL.md says it is, or null. */
export function skillVersion(skillMd: string): string | null {
  const m = FRONTMATTER.exec(skillMd);
  if (!m) return null;
  try {
    return versionOf(parseDocument(m[1]!).toJS() as Record<string, unknown> | null);
  } catch {
    return null;
  }
}

/** SKILL.md with its version set; the rest of the frontmatter and the body as they were. */
export function withVersion(skillMd: string, version: string): string {
  const m = FRONTMATTER.exec(skillMd);
  if (!m) return skillMd;
  const doc = parseDocument(m[1]!);
  if (doc.errors.length) return skillMd;
  try {
    if (doc.has('version') && !doc.hasIn(['metadata', 'version'])) doc.set('version', version);
    else doc.setIn(['metadata', 'version'], version);
  } catch {
    return skillMd; // metadata is not a map: leave it alone
  }
  return `---\n${doc.toString({ lineWidth: 0 }).trimEnd()}\n---\n${skillMd.slice(m[0].length)}`;
}

/** 1.2.3 → 1.2.4; null for a version that is not three numbers. */
export function nextPatch(v: string): string | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? `${m[1]}.${m[2]}.${Number(m[3]) + 1}` : null;
}

/**
 * The SKILL.md to save over an edited skill: its version raised by one patch, unless you changed the
 * version yourself or it is not one we can count up. A skill without one gets the first version.
 */
export function bumpOnSave(before: string | null, after: string): string {
  const old = before === null ? null : skillVersion(before);
  const now = skillVersion(after);
  if (now !== old) return after; // you set it yourself
  if (old === null) return withVersion(after, FIRST_VERSION);
  const next = nextPatch(old);
  return next ? withVersion(after, next) : after;
}
