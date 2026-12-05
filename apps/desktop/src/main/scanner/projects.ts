import fs from 'node:fs';
import path from 'node:path';
import { normaliseRepo, shortHash, type ProjectRef } from '@rigbox/shared';

/** The `origin` remote of a git checkout, read from .git/config without running git. */
function gitOrigin(dir: string): string | null {
  let gitDir = path.join(dir, '.git');
  try {
    // A worktree or submodule has a .git file pointing at the real git dir.
    if (fs.statSync(gitDir).isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(gitDir, 'utf8'));
      if (!m) return null;
      gitDir = path.resolve(dir, m[1]!.trim());
      const common = path.join(gitDir, 'commondir');
      if (fs.existsSync(common)) gitDir = path.resolve(gitDir, fs.readFileSync(common, 'utf8').trim());
    }
    const config = fs.readFileSync(path.join(gitDir, 'config'), 'utf8');
    const m = /\[remote "origin"\][^[]*?url\s*=\s*(\S+)/.exec(config);
    return m ? m[1]! : null;
  } catch {
    return null;
  }
}

export function projectRef(dir: string): ProjectRef {
  const abs = path.resolve(dir);
  const name = path.basename(abs);
  const repo = normaliseRepo(gitOrigin(abs));
  const norm = process.platform === 'win32' ? abs.toLowerCase() : abs;
  return { key: repo ?? `local:${name.toLowerCase()}-${shortHash(norm).slice(0, 6)}`, name, path: abs };
}

/** Unique by path, in the order given. */
export function uniqueProjects(dirs: string[]): ProjectRef[] {
  const seen = new Set<string>();
  const out: ProjectRef[] = [];
  for (const d of dirs) {
    const ref = projectRef(d);
    const k = process.platform === 'win32' ? ref.path.toLowerCase() : ref.path;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(ref);
  }
  return out;
}
