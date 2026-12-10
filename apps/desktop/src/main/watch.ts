import fs from 'node:fs';
import path from 'node:path';
import { agentSkillDirs } from '@rigbox/shared';

export interface WatchTarget {
  dir: string;
  /** Only these file names matter; omit to react to any child. */
  files?: RegExp;
}

/**
 * Folders whose direct children decide what is installed. Watched non-recursively:
 * ~/.claude and ~/.codex also hold busy session logs we must not react to.
 */
export function watchTargets(home: string, projects: string[]): WatchTarget[] {
  const claude = path.join(home, '.claude');
  const agents = path.join(home, '.agents');
  const codex = path.join(home, '.codex');
  const gemini = path.join(home, '.gemini', 'config');
  return [
    { dir: claude, files: /^settings\.json$/ },
    { dir: path.join(claude, 'plugins'), files: /\.json$/ },
    { dir: agents, files: /^\.skill-lock\.json$/ },
    { dir: path.join(agents, 'skills') },
    { dir: codex, files: /^config\.toml$/ },
    { dir: gemini, files: /^(config|mcp_config)\.json$/ },
    { dir: path.join(gemini, 'plugins') },
    // Every folder an agent reads skills from.
    ...agentSkillDirs('user').map((rel) => ({ dir: path.join(home, ...rel.split('/')) })),
    ...projects.flatMap((p) => [
      { dir: p, files: /^(skills-lock|\.mcp)\.json$/ },
      { dir: path.join(p, '.codex'), files: /^config\.toml$/ },
      { dir: path.join(p, '.claude'), files: /^settings(\.local)?\.json$/ },
      { dir: path.join(p, '.agents'), files: /^mcp_config\.json$/ },
      { dir: path.join(p, '.agents', 'skills') },
      ...agentSkillDirs('project').map((rel) => ({ dir: path.join(p, ...rel.split('/')) })),
    ]),
  ];
}

export function watchFolders(targets: WatchTarget[], onChange: () => void, delayMs = 800): () => void {
  let timer: NodeJS.Timeout | null = null;
  const fire = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      try {
        onChange();
      } catch (e) {
        console.error('rescan failed', e);
      }
    }, delayMs);
  };
  const watchers: fs.FSWatcher[] = [];
  for (const t of targets) {
    try {
      watchers.push(
        fs.watch(t.dir, (_event, name) => {
          if (!t.files || (name && t.files.test(name.toString()))) fire();
        }),
      );
    } catch {
      /* folder missing: that agent or project folder is not there */
    }
  }
  return () => {
    if (timer) clearTimeout(timer);
    for (const w of watchers) w.close();
  };
}
