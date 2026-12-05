import type { PackageKind, SourceKind } from './model';

/**
 * `<kind>:<source_kind>:<locator>:<name>`, lower-cased (§3.2).
 * Never contains a machine path: locators are marketplace names, repos or a `~/` folder.
 */
export function packageKey(kind: PackageKind, sourceKind: SourceKind, locator: string, name: string): string {
  return [kind, sourceKind, locator, name].map((p) => p.trim().toLowerCase()).join(':');
}

/** A package installed in a project gets the project in its key, so the same skill in two projects stays two packages. */
export function inProject(key: string, projectKey: string | null): string {
  return projectKey ? `${key}@${projectKey.toLowerCase()}` : key;
}

/** Normalise "https://github.com/Owner/Repo.git", "git@github.com:Owner/Repo" or "Owner/Repo" to "owner/repo". */
export function normaliseRepo(input: string | null | undefined): string | null {
  if (!input) return null;
  let s = input.trim();
  s = s.replace(/^git@github\.com:/i, '').replace(/^https?:\/\/(www\.)?github\.com\//i, '');
  s = s.replace(/\.git$/i, '').replace(/\/+$/, '');
  const parts = s.split('/');
  if (parts.length < 2 || !parts[0] || !parts[1]) return null;
  return `${parts[0]}/${parts[1]}`.toLowerCase();
}

/** Short, stable hash for finding fingerprints (FNV-1a, 32-bit, hex). */
export function shortHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** UUIDv7: time-ordered, so records sort by creation and merge well across devices (§3.2). */
export function uuidv7(now: number = Date.now(), random: (n: number) => Uint8Array = defaultRandom): string {
  const b = random(16);
  const ts = BigInt(now);
  for (let i = 0; i < 6; i++) b[i] = Number((ts >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function defaultRandom(n: number): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}
