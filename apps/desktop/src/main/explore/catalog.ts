import fs from 'node:fs';
import path from 'node:path';
import {
  packageKey,
  type CatalogComponents,
  type CatalogItem,
  type CatalogPreview,
  type FileContent,
  type PreviewFile,
} from '@rigbox/shared';
import { asText, riskOf, scanText, sortHits } from './riskScan';
import { readCodexConfig } from '../scanner/codexPlugins';
import { exists, pluginSkills, readJson, Problems } from '../scanner/fsutil';

// Explore reads the marketplaces the agents already know about. Claude Code keeps a clone of each
// in ~/.claude/plugins/marketplaces and a catalog with install counts and token costs; Codex keeps
// local marketplaces named in config.toml; Antigravity keeps the catalogs of its two Marketplaces
// in ~/.gemini/antigravity/cache/marketplaces. Nothing here touches the network.

interface ClaudeMarketEntry {
  name?: string;
  description?: string;
  version?: string;
  category?: string;
  author?: { name?: string } | string;
  homepage?: string;
  source?: string | { source?: string; url?: string; repo?: string; path?: string };
}
interface ClaudeCatalogEntry {
  unique_installs?: number;
  tokens?: Record<string, { always_on?: number }>;
  components?: { skills?: { name: string }[]; commands?: unknown[]; agents?: unknown[]; hooks?: unknown[]; mcpServers?: string[] };
}

const authorName = (a: ClaudeMarketEntry['author']) => (typeof a === 'string' ? a : a?.name) ?? null;

export function claudeMarketDirs(home: string): Record<string, string> {
  const pluginsDir = path.join(home, '.claude', 'plugins');
  const known = readJson<Record<string, { installLocation?: string }>>(path.join(pluginsDir, 'known_marketplaces.json')) ?? {};
  return Object.fromEntries(
    Object.entries(known).map(([name, m]) => [name, m.installLocation ?? path.join(pluginsDir, 'marketplaces', name)]),
  );
}

/** Where a plugin that lives outside its marketplace comes from, to show before installing. */
function sourceUrl(src: ClaudeMarketEntry['source']): string | null {
  if (!src || typeof src === 'string') return null;
  if (src.url) return src.url;
  if (src.repo) return `https://github.com/${src.repo}${src.path ? `/tree/HEAD/${src.path}` : ''}`;
  return null;
}

function readClaudeMarket(dir: string): ClaudeMarketEntry[] {
  const mf = readJson<{ plugins?: ClaudeMarketEntry[] }>(path.join(dir, '.claude-plugin', 'marketplace.json'));
  return Array.isArray(mf?.plugins) ? mf.plugins.filter((p) => typeof p.name === 'string') : [];
}

export function listClaudeCatalog(home: string): CatalogItem[] {
  const catalog =
    readJson<{ catalog?: { plugins?: Record<string, ClaudeCatalogEntry> } }>(
      path.join(home, '.claude', 'plugins', 'plugin-catalog-cache.json'),
    )?.catalog?.plugins ?? {};
  const items: CatalogItem[] = [];
  for (const [market, dir] of Object.entries(claudeMarketDirs(home))) {
    for (const p of readClaudeMarket(dir)) {
      const name = p.name!;
      const c = catalog[`${name}@${market}`];
      const tokens = c?.tokens ? Object.values(c.tokens).map((t) => t.always_on ?? 0) : [];
      const comp = c?.components;
      items.push({
        id: `claude:${name}@${market}`,
        source: 'claude',
        name,
        displayName: name,
        description: p.description ?? '',
        locator: market,
        version: p.version ?? null,
        category: p.category ?? null,
        author: authorName(p.author),
        homepage: p.homepage ?? sourceUrl(p.source),
        installs: c?.unique_installs ?? null,
        tokensAlwaysOn: tokens.length ? Math.min(...tokens) : null,
        components: comp
          ? {
              skills: (comp.skills ?? []).map((s) => s.name),
              commands: comp.commands?.length ?? 0,
              agents: comp.agents?.length ?? 0,
              hooks: comp.hooks?.length ?? 0,
              mcpServers: comp.mcpServers ?? [],
            }
          : null,
        installedKey: packageKey('plugin', 'claude_marketplace', market, name),
      });
    }
  }
  return items;
}

interface CodexMarketEntry {
  name?: string;
  category?: string;
  source?: { source?: string; path?: string };
  policy?: { installation?: string };
}
interface CodexManifest {
  name?: string;
  version?: string;
  description?: string;
  homepage?: string;
  author?: { name?: string } | string;
  interface?: { displayName?: string; shortDescription?: string; longDescription?: string; developerName?: string; category?: string };
}

/** Local Codex marketplaces: `[marketplaces.X] source_type = "local"`, manifest in `.agents/plugins/marketplace.json`. */
export function codexMarketDirs(home: string): Record<string, string> {
  const config = readCodexConfig(path.join(home, '.codex'), new Problems());
  const out: Record<string, string> = {};
  for (const [name, m] of Object.entries(config.marketplaces ?? {})) {
    if (m.source_type === 'local' && m.source) out[name] = m.source.replace(/^\\\\\?\\/, '');
  }
  return out;
}

function codexPluginDir(marketDir: string, entry: CodexMarketEntry): string | null {
  if (entry.source?.source !== 'local' || !entry.source.path) return null;
  const dir = path.resolve(marketDir, entry.source.path);
  // Never follow a manifest out of its marketplace folder.
  return dir.startsWith(path.resolve(marketDir) + path.sep) ? dir : null;
}

export function listCodexCatalog(home: string): CatalogItem[] {
  const items: CatalogItem[] = [];
  for (const [market, dir] of Object.entries(codexMarketDirs(home))) {
    const mf = readJson<{ plugins?: CodexMarketEntry[] }>(path.join(dir, '.agents', 'plugins', 'marketplace.json'));
    for (const e of mf?.plugins ?? []) {
      if (!e.name || e.policy?.installation === 'NOT_AVAILABLE') continue;
      const pdir = codexPluginDir(dir, e);
      const m = pdir ? readJson<CodexManifest>(path.join(pdir, '.codex-plugin', 'plugin.json')) : null;
      const skills = pdir ? pluginSkills(pdir, new Problems()).map((s) => s.name) : [];
      items.push({
        id: `codex:${e.name}@${market}`,
        source: 'codex',
        name: e.name,
        displayName: m?.interface?.displayName ?? e.name,
        description: m?.interface?.shortDescription ?? m?.description ?? '',
        locator: market,
        version: m?.version ?? null,
        category: e.category ?? m?.interface?.category ?? null,
        author: m?.interface?.developerName ?? authorName(m?.author),
        homepage: m?.homepage ?? null,
        installs: null,
        tokensAlwaysOn: null,
        components: { skills, commands: 0, agents: 0, hooks: 0, mcpServers: [] },
        installedKey: packageKey('plugin', 'codex_marketplace', market, e.name),
      });
    }
  }
  return items;
}

interface AntigravityMarketEntry {
  name?: string;
  displayName?: string;
  version?: string;
  description?: string;
  author?: { name?: string } | string;
  homepage?: string;
  repository?: string;
  keywords?: string[];
}

const MARKET_NAME = /^[A-Za-z0-9_.-]+$/;
export const antigravityMarketsDir = (home: string) => path.join(home, '.gemini', 'antigravity', 'cache', 'marketplaces');

function readAntigravityMarket(home: string, market: string): AntigravityMarketEntry[] {
  const mf = readJson<{ plugins?: AntigravityMarketEntry[] }>(path.join(antigravityMarketsDir(home), market, 'marketplace.json'));
  return Array.isArray(mf?.plugins) ? mf.plugins.filter((p) => typeof p.name === 'string' && MARKET_NAME.test(p.name)) : [];
}

/** Antigravity's Marketplaces, from the copy of their catalogs the app keeps. Plugins come as archives it downloads. */
export function listAntigravityCatalog(home: string): CatalogItem[] {
  const items: CatalogItem[] = [];
  let markets: string[] = [];
  try {
    markets = fs.readdirSync(antigravityMarketsDir(home)).filter((m) => MARKET_NAME.test(m)).sort();
  } catch {
    return [];
  }
  for (const market of markets) {
    for (const p of readAntigravityMarket(home, market)) {
      const name = p.name!;
      const dir = antigravityCachedDir(home, market, p);
      items.push({
        id: `antigravity:${name}@${market}`,
        source: 'antigravity',
        name,
        displayName: p.displayName ?? name,
        description: p.description ?? '',
        locator: market,
        version: p.version ?? null,
        category: null,
        author: authorName(p.author) ?? (market.endsWith('-official') ? 'Google' : null),
        homepage: p.homepage ?? p.repository ?? null,
        installs: null,
        tokensAlwaysOn: null,
        components: dir ? { skills: pluginSkills(dir, new Problems()).map((s) => s.name), commands: 0, agents: 0, hooks: 0, mcpServers: [] } : null,
        installedKey: packageKey('plugin', 'antigravity_plugin', market, name),
      });
    }
  }
  return items;
}

/** The unpacked copy Antigravity keeps of a plugin version it has downloaded, if any. */
function antigravityCachedDir(home: string, market: string, entry: AntigravityMarketEntry): string | null {
  if (!entry.version || !MARKET_NAME.test(entry.version)) return null;
  const dir = path.join(antigravityMarketsDir(home), market, 'plugins', entry.name!, entry.version);
  return exists(path.join(dir, 'plugin.json')) || exists(path.join(dir, 'skills')) ? dir : null;
}

const EXEC_EXT = /\.(sh|bash|zsh|ps1|psm1|bat|cmd|exe|py|js|mjs|cjs|ts|rb|pl)$/i;
const EXEC_NAMES = /(^|\/)(hooks\.json|\.mcp\.json|\.app\.json)$/i;
export const isExecutable = (rel: string) => EXEC_EXT.test(rel) || EXEC_NAMES.test(rel);

/** Files of a folder, relative and sorted, capped so a huge repo cannot stall the UI. */
export function listFiles(root: string, cap = 400): PreviewFile[] {
  const out: PreviewFile[] = [];
  const walk = (dir: string, rel: string) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= cap) return;
      if (e.name === '.git' || e.name === 'node_modules') continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, r);
      else if (e.isFile()) out.push({ path: r, bytes: fs.statSync(full).size, executable: isExecutable(r) });
    }
  };
  walk(root, '');
  return out;
}

/** Where a marketplace plugin's files are, when they live in the local clone of the marketplace. */
function resolveLocal(home: string, id: string): { dir: string | null; description: string } {
  const m = /^(claude|codex|antigravity):(.+)@([^@]+)$/.exec(id);
  if (!m) throw new Error('bad id');
  const [, source, name, market] = m as unknown as [string, 'claude' | 'codex' | 'antigravity', string, string];
  if (source === 'antigravity') {
    if (!MARKET_NAME.test(market)) throw new Error('bad id');
    const entry = readAntigravityMarket(home, market).find((p) => p.name === name);
    if (!entry) throw new Error('not in catalog');
    return { dir: antigravityCachedDir(home, market, entry), description: entry.description ?? '' };
  }
  if (source === 'claude') {
    const marketDir = claudeMarketDirs(home)[market];
    const entry = marketDir ? readClaudeMarket(marketDir).find((p) => p.name === name) : undefined;
    if (!marketDir || !entry) throw new Error('not in catalog');
    let dir: string | null = null;
    if (typeof entry.source === 'string') {
      const d = path.resolve(marketDir, entry.source);
      if (d === path.resolve(marketDir) || d.startsWith(path.resolve(marketDir) + path.sep)) dir = d;
    }
    return { dir, description: entry.description ?? '' };
  }
  const marketDir = codexMarketDirs(home)[market];
  const mf = marketDir ? readJson<{ plugins?: CodexMarketEntry[] }>(path.join(marketDir, '.agents', 'plugins', 'marketplace.json')) : null;
  const entry = mf?.plugins?.find((p) => p.name === name);
  if (!marketDir || !entry) throw new Error('not in catalog');
  const dir = codexPluginDir(marketDir, entry);
  const man = dir ? readJson<CodexManifest>(path.join(dir, '.codex-plugin', 'plugin.json')) : null;
  return { dir, description: man?.interface?.longDescription ?? man?.description ?? '' };
}

/** The plugin's folder in the local marketplace clone, or null when it lives elsewhere. */
export const localPluginDir = (home: string, id: string): string | null => {
  const { dir } = resolveLocal(home, id);
  return dir && exists(dir) ? dir : null;
};

/** What is inside a marketplace plugin, read from the local clone when the plugin lives in it. */
export function previewLocal(home: string, id: string): CatalogPreview {
  const { dir, description } = resolveLocal(home, id);
  if (!dir || !exists(dir)) {
    // An Antigravity plugin is an archive its app downloads; the cache holds only the versions already fetched.
    return { id, description, files: [], audits: [], hits: [], risk: 'low', skills: [], note: id.startsWith('antigravity:') ? 'remote_archive' : 'remote_source' };
  }
  const files = listFiles(dir);
  const hits = sortHits(
    files.flatMap((f) => {
      if (f.bytes > MAX_TEXT) return [];
      const text = asText(fs.readFileSync(path.join(dir, f.path)));
      return text === null ? [] : scanText(f.path, text);
    }),
  );
  return {
    id,
    description,
    files,
    audits: [],
    hits,
    risk: riskOf(hits, []),
    skills: pluginSkills(dir, new Problems()).map(({ name: n, description: d }) => ({ name: n, description: d })),
    note: null,
  };
}

export const MAX_TEXT = 512 * 1024;

/** One file of a marketplace plugin, read from its local clone. The path must stay inside it. */
export function localFile(home: string, id: string, rel: string): FileContent {
  const dir = localPluginDir(home, id);
  if (!dir) return { path: rel, text: null, reason: 'missing' };
  const full = path.resolve(dir, rel);
  if (!full.startsWith(path.resolve(dir) + path.sep)) throw new Error('path outside the plugin');
  let st: fs.Stats;
  try {
    st = fs.lstatSync(full);
  } catch {
    return { path: rel, text: null, reason: 'missing' };
  }
  if (!st.isFile()) return { path: rel, text: null, reason: 'missing' };
  if (st.size > MAX_TEXT) return { path: rel, text: null, reason: 'too_large' };
  const text = asText(fs.readFileSync(full));
  return { path: rel, text, reason: text === null ? 'binary' : null };
}

export function emptyComponents(): CatalogComponents {
  return { skills: [], commands: 0, agents: 0, hooks: 0, mcpServers: [] };
}
