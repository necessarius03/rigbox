import fs from 'node:fs';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { AGENT_PROFILES, MCP_FILE_AGENTS, inProject, packageKey, type McpFileSpec, type Agent, type InstallScope, type InstalledPackage, type McpServerInfo, type ProjectRef, type SourceKind } from '@rigbox/shared';
import { Problems, readJson } from './fsutil';
import { readCodexConfig } from './codexPlugins';
import { antigravityConfigDir, antigravityInstalled, readJsonOrEmpty } from './antigravity';
import { agentInstalled, mcpUserFiles } from './agents';

// MCP servers, as the agents' own config files declare them. The scan only reads; removing one
// and turning a Codex server on or off are plans in manage/actions.ts.
//
// Claude Code: ~/.claude.json `mcpServers` (user), ~/.claude.json `projects[<path>].mcpServers`
// (local: this checkout only) and <project>/.mcp.json (project: shared with the repo).
// Codex: ~/.codex/config.toml `[mcp_servers.<name>]`, and a project's .codex/config.toml.
// Antigravity: ~/.gemini/config/mcp_config.json and a project's .agents/mcp_config.json, both
// `{ mcpServers: { <name>: { command | serverUrl, disabled } } }`.
// Other agents with a JSON file of the same shape (Cursor, Copilot CLI, Junie, Kiro, Cline,
// Windsurf): the files in their profile's McpFileSpec, read only once the agent is installed.

interface ClaudeServer {
  type?: string;
  command?: string;
  args?: unknown;
  env?: Record<string, unknown>;
  url?: string;
  headers?: Record<string, unknown>;
}

interface CodexServer {
  command?: string;
  args?: unknown;
  env?: Record<string, unknown>;
  url?: string;
  enabled?: boolean;
}

interface AntigravityServer {
  command?: string;
  args?: unknown;
  env?: Record<string, unknown>;
  serverUrl?: string;
  url?: string;
  headers?: Record<string, unknown>;
  disabled?: boolean;
}

const walkKeys = (v: unknown, at: string[]): unknown => at.reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), v);

/** One entry of an agent's file in the common shape, or null when it is not a server (a Goose built-in). */
export function decodeServer(spec: McpFileSpec, s: Record<string, unknown>): { server: ClaudeServer; type: string | undefined } | null {
  const type = typeof s.type === 'string' ? s.type : undefined;
  if (spec.onlyTypes && !(type && spec.onlyTypes.includes(type))) return null;
  let command = s[spec.fields?.command ?? 'command'];
  let args = s.args;
  // OpenCode: the command and its arguments in one array.
  if (spec.commandArray && Array.isArray(command)) {
    args = command.slice(1);
    command = command[0];
  }
  const httpUrl = typeof s[spec.urlField] === 'string' ? (s[spec.urlField] as string) : undefined;
  const sseUrl = spec.sseUrlField && typeof s[spec.sseUrlField] === 'string' ? (s[spec.sseUrlField] as string) : undefined;
  const url = httpUrl ?? sseUrl ?? (typeof s.url === 'string' ? s.url : undefined);
  // Gemini CLI tells the transport by the field; Cline takes an untyped address as SSE.
  const t = type ?? (spec.sseUrlField ? (httpUrl ? 'http' : sseUrl ? 'sse' : undefined) : url ? spec.untypedRemote : undefined);
  const env = s[spec.fields?.env ?? 'env'];
  return {
    server: { command: typeof command === 'string' ? command : undefined, args, env: env as Record<string, unknown> | undefined, url, headers: s.headers as Record<string, unknown> | undefined },
    type: t,
  };
}

/** A YAML file, or null when missing; one that does not parse is reported. */
function readYaml(file: string, problems: Problems): unknown {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  try {
    return parseYaml(text) ?? null;
  } catch (e) {
    problems.add(file, `invalid YAML: ${(e as Error).message.split('\n')[0]}`);
    return null;
  }
}

interface ClaudeProjectState {
  mcpServers?: Record<string, ClaudeServer>;
  enabledMcpjsonServers?: string[];
  disabledMcpjsonServers?: string[];
  disabledMcpServers?: string[];
  enableAllProjectMcpServers?: boolean;
}

interface ClaudeJson {
  mcpServers?: Record<string, ClaudeServer>;
  projects?: Record<string, ClaudeProjectState>;
}

const MASK = '***';
const SECRET_NAME = /key|token|secret|passw|auth|bearer|cred|sig/i;
// Values that are secrets whatever they are passed as: API keys and tokens with a known prefix.
const SECRET_VALUE = /^(sk-|sk_|pk_|ghp_|gho_|ghs_|github_pat_|glpat-|xox[abpr]-|AKIA|AIza|ya29\.)/;

/** Masks secret-looking arguments: `--api-key=x`, the value after `--token`, `TOKEN=x`, and known key formats. */
export function maskArgs(args: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    const prev = i > 0 ? args[i - 1]! : '';
    const eq = /^([^=\s]+)=(.*)$/.exec(a);
    if (eq && SECRET_NAME.test(eq[1]!) && eq[2]) out.push(`${eq[1]}=${MASK}`);
    else if (prev.startsWith('-') && !prev.includes('=') && SECRET_NAME.test(prev) && !a.startsWith('-')) out.push(MASK);
    else if (SECRET_VALUE.test(a)) out.push(MASK);
    else out.push(a);
  }
  return out;
}

/** Drops a user and password, and masks secret-looking query parameters. */
export function maskUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return raw.replace(/\?.*$/, '?…');
  }
  u.username = '';
  u.password = '';
  for (const [k, v] of [...u.searchParams]) if (SECRET_NAME.test(k) || SECRET_VALUE.test(v)) u.searchParams.set(k, MASK);
  return u.toString();
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const keysOf = (v: unknown): string[] => (v && typeof v === 'object' ? Object.keys(v).sort() : []);

function info(s: ClaudeServer | CodexServer, type?: string): McpServerInfo {
  const url = typeof s.url === 'string' && s.url ? maskUrl(s.url) : null;
  // Agents name the remote transports differently: http, streamableHttp, streamable_http, remote.
  const http = !!type && /^(http|remote|streamable[-_]?http)$/i.test(type);
  const transport = type === 'sse' ? 'sse' : http || (url && !s.command) ? 'http' : 'stdio';
  return {
    transport,
    command: transport === 'stdio' && typeof s.command === 'string' ? s.command : null,
    args: transport === 'stdio' ? maskArgs(strings(s.args)) : [],
    url: transport === 'stdio' ? null : url,
    envKeys: keysOf(s.env),
  };
}

interface Declared {
  name: string;
  server: McpServerInfo;
  sourceKind: SourceKind;
  locator: string;
  file: string;
  agent: Agent;
  scope: InstallScope;
  project: ProjectRef | null;
  enabled: boolean | null;
}

function toPackage(d: Declared): InstalledPackage {
  return {
    key: inProject(packageKey('mcp', d.sourceKind, d.locator, d.name), d.project?.key ?? null),
    kind: 'mcp',
    name: d.name,
    sourceKind: d.sourceKind,
    sourceLocator: d.locator,
    originRepo: null,
    version: null,
    commit: null,
    description: '',
    installPath: d.file,
    agents: [d.agent],
    enabled: d.enabled,
    readOnly: false,
    skills: [],
    scope: d.scope,
    project: d.project,
    mcp: d.server,
  };
}

const entries = <T>(v: unknown): [string, T][] =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? Object.entries(v as Record<string, T>).filter(([, s]) => s && typeof s === 'object').sort(([a], [b]) => a.localeCompare(b))
    : [];

const samePath = (a: string, b: string) => (process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

/** Project folders with servers of their own in ~/.claude.json, so they show up as projects. */
export function claudeMcpProjects(home: string): string[] {
  const json = readJson<ClaudeJson>(path.join(home, '.claude.json'));
  return entries<ClaudeProjectState>(json?.projects)
    .filter(([dir, st]) => entries(st.mcpServers).length > 0 && fs.existsSync(dir))
    .map(([dir]) => dir);
}

export function scanMcpServers(home: string, problems: Problems, projects: ProjectRef[]): InstalledPackage[] {
  const out: Declared[] = [];
  const claudeFile = path.join(home, '.claude.json');
  const claude = readJson<ClaudeJson>(claudeFile, problems) ?? {};
  const state = (p: ProjectRef): ClaudeProjectState =>
    entries<ClaudeProjectState>(claude.projects).find(([dir]) => samePath(dir, p.path))?.[1] ?? {};

  for (const [name, s] of entries<ClaudeServer>(claude.mcpServers)) {
    out.push({ name, server: info(s, s.type), sourceKind: 'claude_config', locator: '~/.claude.json', file: claudeFile, agent: 'claude-code', scope: 'user', project: null, enabled: true });
  }
  for (const p of projects) {
    const st = state(p);
    const off = new Set(st.disabledMcpServers ?? []);
    for (const [name, s] of entries<ClaudeServer>(st.mcpServers)) {
      out.push({ name, server: info(s, s.type), sourceKind: 'claude_config', locator: '~/.claude.json', file: claudeFile, agent: 'claude-code', scope: 'local', project: p, enabled: !off.has(name) });
    }
    // A project's .mcp.json runs only once you approve it in Claude Code: until then it is neither on nor off.
    const mcpJson = path.join(p.path, '.mcp.json');
    const shared = readJson<{ mcpServers?: unknown }>(mcpJson, problems);
    for (const [name, s] of entries<ClaudeServer>(shared?.mcpServers)) {
      const enabled = (st.disabledMcpjsonServers ?? []).includes(name) || off.has(name)
        ? false
        : st.enableAllProjectMcpServers || (st.enabledMcpjsonServers ?? []).includes(name)
          ? true
          : null;
      out.push({ name, server: info(s, s.type), sourceKind: 'claude_config', locator: '.mcp.json', file: mcpJson, agent: 'claude-code', scope: 'project', project: p, enabled });
    }
  }

  const codex = (dir: string, locator: string, scope: InstallScope, project: ProjectRef | null) => {
    // ~/.codex/config.toml is read for plugins too, which already reports it if it does not parse.
    const config = readCodexConfig(dir, project ? problems : new Problems()) as { mcp_servers?: unknown };
    for (const [name, s] of entries<CodexServer>(config.mcp_servers)) {
      out.push({ name, server: info(s), sourceKind: 'codex_config', locator, file: path.join(dir, 'config.toml'), agent: 'codex', scope, project, enabled: s.enabled !== false });
    }
  };
  codex(path.join(home, '.codex'), '~/.codex/config.toml', 'user', null);
  for (const p of projects) codex(path.join(p.path, '.codex'), '.codex/config.toml', 'project', p);

  const antigravity = (file: string, locator: string, scope: InstallScope, project: ProjectRef | null) => {
    const json = readJsonOrEmpty<{ mcpServers?: unknown }>(file, problems);
    for (const [name, s] of entries<AntigravityServer>(json?.mcpServers)) {
      const server = info({ ...s, url: s.serverUrl ?? s.url });
      out.push({ name, server, sourceKind: 'antigravity_config', locator, file, agent: 'antigravity', scope, project, enabled: s.disabled !== true });
    }
  };
  if (antigravityInstalled(home)) {
    antigravity(path.join(antigravityConfigDir(home), 'mcp_config.json'), '~/.gemini/config/mcp_config.json', 'user', null);
    for (const p of projects) antigravity(path.join(p.path, '.agents', 'mcp_config.json'), '.agents/mcp_config.json', 'project', p);
  }

  // Agents with a file of their own, read as their profile's McpFileSpec says.
  for (const agent of MCP_FILE_AGENTS) {
    if (!agentInstalled(home, agent)) continue;
    const spec = AGENT_PROFILES[agent].mcp!;
    const read = (file: string, locator: string, scope: InstallScope, project: ProjectRef | null) => {
      const data = spec.format === 'yaml' ? readYaml(file, problems) : readJsonOrEmpty<unknown>(file, problems);
      const off = new Set(spec.disable && 'list' in spec.disable ? strings(walkKeys(data, spec.disable.list)) : []);
      for (const [name, s] of entries<Record<string, unknown>>(walkKeys(data, spec.at ?? ['mcpServers']))) {
        const d = decodeServer(spec, s);
        if (!d) continue;
        const dis = spec.disable;
        const enabled = !dis ? true : 'list' in dis ? !off.has(name) : s[dis.field] !== dis.off;
        out.push({ name, server: info(d.server, d.type), sourceKind: 'agent_config', locator, file, agent, scope, project, enabled });
      }
    };
    for (const file of mcpUserFiles(home, agent)) read(file, `~/${path.relative(home, file).split(path.sep).join('/')}`, 'user', null);
    if (spec.project) for (const p of projects) read(path.join(p.path, ...spec.project.split('/')), spec.project, 'project', p);
  }

  return out.map(toPackage);
}
