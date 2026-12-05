import path from 'node:path';
import { inProject, normaliseRepo, packageKey, type InstallScope, type InstalledPackage, type ProjectRef, type SkillComponent } from '@rigbox/shared';
import { exists, pluginSkills, readJson, readSkillMd, type Problems } from './fsutil';
import { projectRef } from './projects';

interface InstalledEntry {
  scope?: string;
  projectPath?: string;
  installPath?: string;
  version?: string;
  gitCommitSha?: string;
}
interface InstalledFile {
  version?: number;
  plugins?: Record<string, InstalledEntry[]>;
}
interface KnownMarketplace {
  source?: { source?: string; repo?: string; url?: string };
  installLocation?: string;
}
interface MarketplaceEntry {
  name?: string;
  description?: string;
  version?: string;
  source?: string | { source?: string; repo?: string; url?: string };
  skills?: string[];
}
interface PluginManifest {
  name?: string;
  description?: string;
  version?: string;
}

export interface ClaudePluginScan {
  packages: InstalledPackage[];
  /** `name@market` keys enabled in settings.json that are not installed. */
  enabledNotInstalled: string[];
  /** Package keys whose installPath is gone. */
  missingInstallPaths: string[];
  /** Folders of project- and local-scope installs, so their projects get scanned too. */
  projectPaths: string[];
}

export function scanClaudePlugins(claudeDir: string, problems: Problems): ClaudePluginScan {
  const pluginsDir = path.join(claudeDir, 'plugins');
  const installed = readJson<InstalledFile>(path.join(pluginsDir, 'installed_plugins.json'), problems);
  const known = readJson<Record<string, KnownMarketplace>>(path.join(pluginsDir, 'known_marketplaces.json'), problems) ?? {};
  const settings = readJson<{ enabledPlugins?: Record<string, boolean> }>(path.join(claudeDir, 'settings.json'), problems);
  const enabledMap = settings?.enabledPlugins ?? {};

  const marketCache = new Map<string, MarketplaceEntry[]>();
  const marketEntries = (market: string): MarketplaceEntry[] => {
    if (!marketCache.has(market)) {
      const loc = known[market]?.installLocation ?? path.join(pluginsDir, 'marketplaces', market);
      const mf = readJson<{ plugins?: MarketplaceEntry[] }>(path.join(loc, '.claude-plugin', 'marketplace.json'), problems);
      marketCache.set(market, Array.isArray(mf?.plugins) ? mf.plugins : []);
    }
    return marketCache.get(market)!;
  };

  const packages: InstalledPackage[] = [];
  const missingInstallPaths: string[] = [];
  const installedIds = new Set<string>();

  const projectPaths: string[] = [];
  const projectEnabled = new Map<string, Record<string, boolean>>();
  const enabledIn = (project: ProjectRef, scope: InstallScope): Record<string, boolean> => {
    const file = path.join(project.path, '.claude', scope === 'local' ? 'settings.local.json' : 'settings.json');
    if (!projectEnabled.has(file)) {
      projectEnabled.set(file, readJson<{ enabledPlugins?: Record<string, boolean> }>(file, problems)?.enabledPlugins ?? {});
    }
    return projectEnabled.get(file)!;
  };

  for (const [id, entries] of Object.entries(installed?.plugins ?? {})) {
    const at = id.lastIndexOf('@');
    const name = at > 0 ? id.slice(0, at) : id;
    const market = at > 0 ? id.slice(at + 1) : '';
    const mEntry = marketEntries(market).find((p) => p.name === name);
    const src = mEntry?.source;
    // Where the content comes from: the plugin's own repo, else the marketplace's repo.
    const pluginRepo = typeof src === 'object' ? normaliseRepo(src.repo ?? src.url) : null;
    const marketRepo = normaliseRepo(known[market]?.source?.repo ?? known[market]?.source?.url);

    for (const entry of entries ?? []) {
      if (!entry?.installPath) continue;
      const scope: InstallScope = entry.scope === 'project' || entry.scope === 'local' ? entry.scope : 'user';
      if (scope !== 'user' && !entry.projectPath) continue;
      const project = scope === 'user' ? null : projectRef(entry.projectPath!);
      if (project) projectPaths.push(project.path);
      else installedIds.add(id);

      const root = entry.installPath;
      const manifest = readJson<PluginManifest>(path.join(root, '.claude-plugin', 'plugin.json'), problems);
      let skills: SkillComponent[];
      if (Array.isArray(mEntry?.skills) && mEntry.skills.length > 0) {
        skills = mEntry.skills.flatMap((rel) => {
          const clean = rel.replace(/^\.\//, '').replace(/\/+$/, '');
          const meta = readSkillMd(path.join(root, clean, 'SKILL.md'), problems);
          return meta ? [{ ...meta, relPath: clean }] : [];
        });
      } else {
        skills = pluginSkills(root, problems);
      }

      const key = inProject(packageKey('plugin', 'claude_marketplace', market, name), project ? `${project.key}:${scope}` : null);
      if (!exists(root)) missingInstallPaths.push(key);

      packages.push({
        key,
        kind: 'plugin',
        name,
        sourceKind: 'claude_marketplace',
        sourceLocator: market,
        originRepo: pluginRepo ?? marketRepo,
        version: entry.version ?? manifest?.version ?? mEntry?.version ?? null,
        commit: entry.gitCommitSha ?? null,
        description: manifest?.description ?? mEntry?.description ?? '',
        installPath: root,
        agents: ['claude-code'],
        enabled: (project ? enabledIn(project, scope) : enabledMap)[id] === true,
        readOnly: false,
        skills,
        scope,
        project,
      });
    }
  }

  const enabledNotInstalled = Object.entries(enabledMap)
    .filter(([id, on]) => on && !installedIds.has(id))
    .map(([id]) => id);

  return { packages, enabledNotInstalled, missingInstallPaths, projectPaths };
}
