import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { packageKey, type InstalledPackage } from '@rigbox/shared';
import { exists, listDirs, pluginSkills, readJson, type Problems } from './fsutil';

// Google Antigravity (https://antigravity.google/docs/customization-discovery/). Personal things live
// in ~/.gemini/config, laid out like a project's .agents folder:
//   skills/<name>/SKILL.md   skills.sh puts links to ~/.agents/skills here
//   plugins/<name>/          plugin.json, skills/, rules/, mcp_config.json
//   mcp_config.json          { mcpServers: { <name>: { command | serverUrl, ... } } }
//   config.json              plugins.<name>.enabled and where each came from
//   projects/<id>.json       the app's projects: projectResources.resources[].gitFolder.folderUri
// Skills that ship with the app sit in ~/.gemini/antigravity/builtin/skills.
// In a project it reads .agents/skills and .agents/mcp_config.json, the same folder Codex reads.

export const geminiDir = (home: string) => path.join(home, '.gemini');
export const antigravityConfigDir = (home: string) => path.join(home, '.gemini', 'config');

/** Antigravity (the app or its CLI) has been run on this machine. */
export function antigravityInstalled(home: string): boolean {
  return exists(antigravityConfigDir(home)) || exists(path.join(geminiDir(home), 'antigravity'));
}

/** Reads a JSON file that may be empty: Antigravity creates mcp_config.json with nothing in it. */
export function readJsonOrEmpty<T>(file: string, problems: Problems): T | null {
  try {
    if (fs.readFileSync(file, 'utf8').trim() === '') return null;
  } catch {
    return null;
  }
  return readJson<T>(file, problems);
}

interface AntigravityConfig {
  plugins?: Record<string, { enabled?: boolean; installedFrom?: { marketplace?: string; id?: string; version?: string } }>;
}

interface PluginManifest {
  name?: string;
  displayName?: string;
  version?: string;
  description?: string;
}

/** Project folders the Antigravity app knows about, so they show up as projects. */
export function antigravityProjects(home: string): string[] {
  const dir = path.join(antigravityConfigDir(home), 'projects');
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const f of files.sort()) {
    const json = readJson<{ projectResources?: { resources?: { gitFolder?: { folderUri?: unknown } }[] } }>(path.join(dir, f));
    for (const r of json?.projectResources?.resources ?? []) {
      const uri = r?.gitFolder?.folderUri;
      if (typeof uri !== 'string') continue;
      let p: string;
      try {
        p = uri.startsWith('file:') ? fileURLToPath(uri) : uri;
      } catch {
        continue;
      }
      if (exists(p)) out.push(p);
    }
  }
  return out;
}

/**
 * Plugins in ~/.gemini/config/plugins, with on/off from config.json. A plugin with no `enabled` there
 * is on: the parts of a bundle (science installs chemistry, genomics…) are listed without it.
 */
export function scanAntigravityPlugins(home: string, problems: Problems): InstalledPackage[] {
  const configDir = antigravityConfigDir(home);
  const config = readJson<AntigravityConfig>(path.join(configDir, 'config.json'), problems) ?? {};
  const flags = config.plugins ?? {};
  const pluginsDir = path.join(configDir, 'plugins');
  const out: InstalledPackage[] = [];
  for (const dir of listDirs(pluginsDir)) {
    const root = path.join(pluginsDir, dir);
    const manifestFile = [path.join(root, 'plugin.json'), path.join(root, '.antigravity-plugin', 'plugin.json')].find(exists);
    const manifest = manifestFile ? readJson<PluginManifest>(manifestFile, problems) : null;
    const flag = flags[dir];
    if (!manifest && !flag) continue; // not a plugin: some other folder
    const from = flag?.installedFrom;
    const market = from?.marketplace ?? 'local';
    const name = manifest?.name ?? dir;
    out.push({
      key: packageKey('plugin', 'antigravity_plugin', market, name),
      kind: 'plugin',
      name,
      sourceKind: 'antigravity_plugin',
      sourceLocator: market,
      originRepo: null,
      version: manifest?.version ?? from?.version ?? null,
      commit: null,
      description: manifest?.description ?? '',
      installPath: root,
      agents: ['antigravity'],
      enabled: flag?.enabled !== false,
      // Not read-only, but actionsFor offers nothing yet: on/off and removal will go through `agy plugin`.
      readOnly: false,
      skills: pluginSkills(root, problems),
      scope: 'user',
      project: null,
    });
  }
  return out;
}
