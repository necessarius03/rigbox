import fs from 'node:fs';
import path from 'node:path';
import { parse as parseToml } from 'smol-toml';
import { packageKey, type InstalledPackage } from '@rigbox/shared';
import { latestVersionDir, listDirs, pluginSkills, readJson, type Problems } from './fsutil';

interface CodexConfig {
  marketplaces?: Record<string, { source_type?: string; source?: string }>;
  plugins?: Record<string, { enabled?: boolean }>;
}

export function readCodexConfig(codexDir: string, problems: Problems): CodexConfig {
  const file = path.join(codexDir, 'config.toml');
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  try {
    return parseToml(text) as CodexConfig;
  } catch (e) {
    problems.add(file, `invalid TOML: ${(e as Error).message.split('\n')[0]}`);
    return {};
  }
}

/** Codex plugins: what is in the cache, with on/off from config.toml. */
export function scanCodexPlugins(codexDir: string, problems: Problems): InstalledPackage[] {
  const config = readCodexConfig(codexDir, problems);
  const flags = config.plugins ?? {};
  const cacheDir = path.join(codexDir, 'plugins', 'cache');
  const packages: InstalledPackage[] = [];

  for (const market of listDirs(cacheDir)) {
    for (const name of listDirs(path.join(cacheDir, market))) {
      const version = latestVersionDir(path.join(cacheDir, market, name));
      if (!version) continue;
      const root = path.join(cacheDir, market, name, version);
      const manifest = readJson<{ name?: string; version?: string; description?: string; interface?: { shortDescription?: string } }>(
        path.join(root, '.codex-plugin', 'plugin.json'),
        problems,
      );
      const id = `${name}@${market}`;
      packages.push({
        key: packageKey('plugin', 'codex_marketplace', market, name),
        kind: 'plugin',
        name,
        sourceKind: 'codex_marketplace',
        sourceLocator: market,
        originRepo: null,
        version: manifest?.version ?? version,
        commit: null,
        description: manifest?.description ?? manifest?.interface?.shortDescription ?? '',
        installPath: root,
        agents: ['codex'],
        enabled: flags[id]?.enabled === true,
        readOnly: false,
        skills: pluginSkills(root, problems),
        scope: 'user',
        project: null,
      });
    }
  }
  return packages;
}
