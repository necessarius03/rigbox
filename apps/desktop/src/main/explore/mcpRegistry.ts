import path from 'node:path';
import {
  AGENT_PROFILES,
  AGENTS,
  MCP_NAME,
  type McpFileSpec,
  type InstalledPackage,
  type McpCatalogItem,
  type McpInput,
  type McpInstallRequest,
  type McpOption,
  type ProjectRef,
} from '@rigbox/shared';
import { z } from 'zod';
import { SAFE_ARG } from '../cli';
import type { Plan, Step } from '../manage/actions';
import { mcpUserTarget } from '../scanner/agents';

// The official MCP Registry (registry.modelcontextprotocol.io): a public list of MCP servers, with
// the package or address each runs from and the values it needs. Called from main only; only the
// search text is sent. The registry lists servers, it does not vouch for them.

const BASE = 'https://registry.modelcontextprotocol.io/v0.1';
type Fetch = typeof fetch;

async function getJson(f: Fetch, url: string): Promise<unknown> {
  const res = await f(url, { signal: AbortSignal.timeout(12_000), headers: { 'user-agent': 'rigbox', accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export interface RawInput {
  type?: string;
  name?: string;
  value?: string;
  valueHint?: string;
  description?: string;
  isRequired?: boolean;
  isSecret?: boolean;
  isRepeated?: boolean;
  default?: string;
  choices?: string[];
}
interface RawPackage {
  registryType?: string;
  identifier?: string;
  version?: string;
  runtimeHint?: string;
  transport?: { type?: string };
  runtimeArguments?: RawInput[];
  packageArguments?: RawInput[];
  environmentVariables?: RawInput[];
}
interface RawRemote {
  type?: string;
  url?: string;
  headers?: RawInput[];
  variables?: Record<string, RawInput>;
}
export interface RawServer {
  name?: string;
  title?: string;
  description?: string;
  version?: string;
  websiteUrl?: string;
  repository?: { url?: string };
  packages?: RawPackage[];
  remotes?: RawRemote[];
}
type RawEntry = { server?: RawServer; _meta?: Record<string, { status?: string }> };

/** Runtimes Rigbox knows how to start: the same `npx` and `uvx` the registry's own examples use. */
const RUNTIME: Record<string, { command: string; spec: (id: string, v: string | null) => string }> = {
  npm: { command: 'npx', spec: (id, v) => (v ? `${id}@${v}` : id) },
  pypi: { command: 'uvx', spec: (id, v) => (v ? `${id}==${v}` : id) },
};

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as T[]) : []);

function input(kind: McpInput['kind'], id: string, name: string, r: RawInput): McpInput {
  return {
    id,
    kind,
    name,
    description: str(r.description),
    required: !!r.isRequired,
    secret: !!r.isSecret,
    default: typeof r.default === 'string' ? r.default : null,
    choices: Array.isArray(r.choices) ? r.choices.filter((c): c is string => typeof c === 'string') : [],
  };
}

/** Arguments with a fixed value need nothing; the others become inputs. */
function argInputs(prefix: string, args: RawInput[]): McpInput[] {
  return args.flatMap((a, i) =>
    typeof a.value === 'string' && !a.value.includes('{')
      ? []
      : [input('arg', `arg:${prefix}${i}`, a.type === 'named' ? str(a.name) : str(a.valueHint) || str(a.name) || `arg ${i + 1}`, a)],
  );
}

function parseOptions(s: RawServer): McpOption[] {
  const packages = list<RawPackage>(s.packages).map((p): McpOption => {
    const type = str(p.registryType);
    const stdio = (p.transport?.type ?? 'stdio') === 'stdio';
    return {
      kind: 'package',
      transport: 'stdio',
      registryType: type || null,
      identifier: str(p.identifier),
      version: str(p.version) || null,
      unsupported: RUNTIME[type] && stdio ? null : 'registry_type',
      inputs: [
        ...argInputs('r', list(p.runtimeArguments)),
        ...argInputs('p', list(p.packageArguments)),
        ...list<RawInput>(p.environmentVariables).filter((e) => str(e.name)).map((e) => input('env', `env:${e.name}`, str(e.name), e)),
      ],
    };
  });
  const remotes = list<RawRemote>(s.remotes)
    .filter((r) => /^https:\/\//.test(str(r.url)))
    .map((r): McpOption => ({
      kind: 'remote',
      transport: r.type === 'sse' ? 'sse' : 'http',
      registryType: null,
      identifier: str(r.url),
      version: null,
      unsupported: null,
      inputs: [
        ...Object.entries(r.variables && typeof r.variables === 'object' ? r.variables : {}).map(([k, v]) => input('var', `var:${k}`, k, v ?? {})),
        ...list<RawInput>(r.headers).filter((h) => str(h.name)).map((h) => input('header', `header:${h.name}`, str(h.name), h)),
      ],
    }));
  return [...packages.filter((o) => o.identifier), ...remotes];
}

/** `io.github.acme/mcp-server-notes` → `notes`. */
export function suggestName(id: string): string {
  const last = id.split('/').pop() ?? id;
  const short = last
    .toLowerCase()
    .replace(/^(mcp-server-|server-|mcp-)/, '')
    .replace(/(-mcp-server|-mcp|-server)$/, '')
    .replace(/[^a-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return short || 'server';
}

export function parseServer(entry: RawEntry): McpCatalogItem | null {
  const s = entry.server;
  if (!s || !str(s.name) || !str(s.version)) return null;
  const status = entry._meta?.['io.modelcontextprotocol.registry/official']?.status;
  if (status && status !== 'active') return null;
  const options = parseOptions(s);
  if (options.length === 0) return null;
  return {
    id: str(s.name),
    title: str(s.title) || str(s.name).split('/').pop()!,
    description: str(s.description),
    version: str(s.version),
    repository: /^https:\/\//.test(str(s.repository?.url)) ? str(s.repository?.url) : null,
    website: /^https:\/\//.test(str(s.websiteUrl)) ? str(s.websiteUrl) : null,
    options,
    suggestedName: suggestName(str(s.name)),
  };
}

export async function searchMcpRegistry(query: string, f: Fetch = fetch): Promise<McpCatalogItem[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const data = (await getJson(f, `${BASE}/servers?search=${encodeURIComponent(q)}&version=latest&limit=60`)) as { servers?: RawEntry[] };
  const out = list<RawEntry>(data?.servers).map(parseServer).filter((x): x is McpCatalogItem => !!x);
  // Unique by name: the registry can list one server under several versions.
  const unique = [...new Map(out.map((i) => [i.id, i])).values()];
  // The registry answers in name order. Put the closest names first, then the MCP project's own
  // reference servers, then the ones Rigbox can install; ties keep the registry's order.
  const lq = q.toLowerCase();
  const rank = (i: McpCatalogItem) =>
    (i.title.toLowerCase() === lq || i.suggestedName === lq ? 0 : i.title.toLowerCase().includes(lq) || i.suggestedName.includes(lq) ? 2 : 4) +
    (i.id.startsWith('io.github.modelcontextprotocol/') ? -1 : 0) +
    (i.options.some((o) => !o.unsupported) ? 0 : 5);
  return unique.map((i, n) => ({ i, n, r: rank(i) })).sort((a, b) => a.r - b.r || a.n - b.n).map((x) => x.i);
}

/** One server as the registry has it now, parsed, with the raw argument lists the install needs. */
export async function getMcpServer(id: string, version: string, f: Fetch = fetch): Promise<{ item: McpCatalogItem; raw: RawServer }> {
  const data = (await getJson(f, `${BASE}/servers/${encodeURIComponent(id)}/versions/${encodeURIComponent(version)}`)) as RawEntry;
  const item = parseServer(data);
  if (!item || item.id !== id) throw new Error('not in the registry');
  return { item, raw: data.server! };
}

/** The fixed and asked-for arguments of a package option, in the registry's order. */
export function rawArgsOf(raw: RawServer, option: number): { runtime: RawInput[]; pkg: RawInput[] } {
  const p = list<RawPackage>(raw.packages).filter((x) => str(x.identifier))[option];
  return { runtime: list(p?.runtimeArguments), pkg: list(p?.packageArguments) };
}

// ---- Installing ----

export const mcpInstallSchema = z
  .object({
    id: z.string().min(3).max(200),
    version: z.string().min(1).max(100),
    option: z.number().int().min(0).max(50),
    agent: z.enum(AGENTS),
    scope: z.enum(['user', 'local', 'project']),
    project: z.string().min(1).max(300).optional(),
    name: z.string().regex(MCP_NAME).max(80),
    values: z.record(z.string().max(200), z.string().max(4000)),
  })
  .strict();

/** What the server is, independent of the agent: how it starts or where it is. */
export interface McpEntry {
  transport: 'stdio' | 'http' | 'sse';
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** Builds the entry from an option and the values typed in. Throws on a missing or malformed value. */
export function buildEntry(o: McpOption, values: Record<string, string>, raw?: { runtime?: RawInput[]; pkg?: RawInput[] }): McpEntry {
  const val = (i: McpInput): string[] => {
    const v = (values[i.id] ?? '').trim() || i.default || '';
    if (!v) {
      if (i.required) throw new Error(`${i.name} is required`);
      return [];
    }
    // A repeated argument takes one value per line; nothing else may hold a line break.
    const parts = i.kind === 'arg' ? v.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) : [v];
    for (const p of parts) if (CONTROL.test(p)) throw new Error(`${i.name}: control characters are not allowed`);
    if (i.choices.length && !parts.every((p) => i.choices.includes(p))) throw new Error(`${i.name}: not one of ${i.choices.join(', ')}`);
    return parts;
  };
  const byId = new Map(o.inputs.map((i) => [i.id, i]));

  if (o.kind === 'remote') {
    let url = o.identifier;
    for (const i of o.inputs.filter((x) => x.kind === 'var')) {
      const [v = ''] = val(i);
      if (!/^[A-Za-z0-9._~-]*$/.test(v)) throw new Error(`${i.name}: only letters, digits and . _ ~ -`);
      url = url.split(`{${i.name}}`).join(v);
    }
    if (/[{}]/.test(url)) throw new Error('the address still has a {placeholder}');
    const headers: Record<string, string> = {};
    for (const i of o.inputs.filter((x) => x.kind === 'header')) {
      const [v] = val(i);
      if (v) headers[i.name] = v;
    }
    return { transport: o.transport, url, ...(Object.keys(headers).length ? { headers } : {}) };
  }

  const rt = RUNTIME[o.registryType ?? ''];
  if (!rt || o.unsupported) throw new Error(`Rigbox cannot start a ${o.registryType ?? 'this'} package`);
  const args = (prefix: string, rawArgs: RawInput[]) =>
    rawArgs.flatMap((a, n): string[] => {
      const i = byId.get(`arg:${prefix}${n}`);
      const vs = i ? val(i) : typeof a.value === 'string' ? [a.value] : [];
      if (!vs.length) return [];
      return a.type === 'named' ? vs.flatMap((v) => [str(a.name), v]) : vs;
    });
  const runtime = args('r', raw?.runtime ?? []);
  if (rt.command === 'npx' && !runtime.includes('-y') && !runtime.includes('--yes')) runtime.unshift('-y');
  const env: Record<string, string> = {};
  for (const i of o.inputs.filter((x) => x.kind === 'env')) {
    const [v] = val(i);
    if (v) env[i.name] = v;
  }
  return {
    transport: 'stdio',
    command: rt.command,
    args: [...runtime, rt.spec(o.identifier, o.version), ...args('p', raw?.pkg ?? [])],
    ...(Object.keys(env).length ? { env } : {}),
  };
}

const tomlKey = (k: string) => (/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k));
const tomlStr = (s: string) => JSON.stringify(s);
const inlineTable = (o: Record<string, string>) => `{ ${Object.entries(o).map(([k, v]) => `${tomlKey(k)} = ${tomlStr(v)}`).join(', ')} }`;

/** The `[mcp_servers.<name>]` table Codex reads. */
export function codexTable(name: string, e: McpEntry): string {
  if (e.transport === 'sse') throw new Error('Codex does not connect to SSE servers');
  const head = `[mcp_servers.${tomlKey(name)}]`;
  if (e.url) return [head, `url = ${tomlStr(e.url)}`, ...(e.headers ? [`http_headers = ${inlineTable(e.headers)}`] : [])].join('\n');
  return [
    head,
    `command = ${tomlStr(e.command!)}`,
    `args = [${(e.args ?? []).map(tomlStr).join(', ')}]`,
    ...(e.env ? [`env = ${inlineTable(e.env)}`] : []),
  ].join('\n');
}

/** The entry as Claude Code keeps it in ~/.claude.json and .mcp.json. */
export function claudeJson(e: McpEntry, win = process.platform === 'win32'): Record<string, unknown> {
  if (e.url) return { type: e.transport, url: e.url, ...(e.headers ? { headers: e.headers } : {}) };
  // On Windows Claude Code starts npx and uvx through cmd, as its own docs say: they are .cmd shims.
  const wrap = win && (e.command === 'npx' || e.command === 'uvx');
  return {
    type: 'stdio',
    command: wrap ? 'cmd' : e.command,
    args: wrap ? ['/c', e.command!, ...(e.args ?? [])] : (e.args ?? []),
    env: e.env ?? {},
  };
}

/**
 * The entry as Antigravity keeps it in mcp_config.json: a remote server is `serverUrl` (Streamable
 * HTTP only). On Windows npx and uvx go through cmd, as for Claude Code: they are .cmd shims.
 */
export function antigravityJson(e: McpEntry, win = process.platform === 'win32'): Record<string, unknown> {
  if (e.transport === 'sse') throw new Error('Antigravity does not connect to SSE servers');
  if (e.url) return { serverUrl: e.url, ...(e.headers ? { headers: e.headers } : {}) };
  const wrap = win && (e.command === 'npx' || e.command === 'uvx');
  return {
    command: wrap ? 'cmd' : e.command,
    args: wrap ? ['/c', e.command!, ...(e.args ?? [])] : (e.args ?? []),
    ...(e.env ? { env: e.env } : {}),
  };
}

/**
 * The entry as another agent keeps it in its JSON file, from its profile: the address field, the
 * `type` it wants and any fields it adds. npx and uvx go through cmd on Windows, as for Claude Code.
 */
export function agentJson(e: McpEntry, spec: McpFileSpec, label: string, win = process.platform === 'win32', name?: string): Record<string, unknown> {
  if (e.transport === 'sse' && !spec.sse) throw new Error(`${label} does not connect to SSE servers`);
  const type = spec.types?.[e.transport];
  const head = { ...(spec.nameField && name ? { name } : {}), ...(type ? { type } : {}) };
  if (e.url) {
    const field = e.transport === 'sse' && spec.sseUrlField ? spec.sseUrlField : spec.urlField;
    return { ...head, [field]: e.url, ...(e.headers ? { headers: e.headers } : {}), ...spec.extra };
  }
  const wrap = win && (e.command === 'npx' || e.command === 'uvx');
  const command = wrap ? 'cmd' : e.command!;
  const args = wrap ? ['/c', e.command!, ...(e.args ?? [])] : (e.args ?? []);
  return {
    ...head,
    // OpenCode wants the command and its arguments as one array.
    ...(spec.commandArray ? { command: [command, ...args] } : { [spec.fields?.command ?? 'command']: command, args }),
    ...(e.env ? { [spec.fields?.env ?? 'env']: e.env } : {}),
    ...spec.extra,
  };
}

/** The command line the agent will run, or the address, with every value of env and headers hidden. */
export function entryLine(e: McpEntry): string {
  if (e.url) return [e.url, ...Object.keys(e.headers ?? {}).map((h) => `(${h}: ***)`)].join(' ');
  return [...Object.keys(e.env ?? {}).map((k) => `${k}=***`), e.command, ...(e.args ?? [])].join(' ');
}

const samePath = (a: string, b: string) =>
  process.platform === 'win32' ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);

export interface McpPlanContext {
  home: string;
  project: ProjectRef | null;
  /** What the last scan found, to refuse a name already taken. */
  installed: InstalledPackage[];
  /** Keys of ~/.claude.json `projects`, to write a local server under the key Claude Code already uses. */
  claudeProjectKeys: string[];
}

/** The steps of an install and of its undo. */
export function mcpInstallPlan(req: McpInstallRequest, item: McpCatalogItem, entry: McpEntry, ctx: McpPlanContext): Plan {
  const option = item.options[req.option];
  if (!option || option.unsupported) throw new Error('this way of running the server cannot be installed');
  const plan = (steps: Step[], undo: Step[]): Plan => ({ kind: 'install', name: req.name, steps, undo });
  const taken = (sourceKind: string, scope: string) =>
    ctx.installed.some(
      (p) => p.kind === 'mcp' && p.sourceKind === sourceKind && p.name === req.name && p.scope === scope && (p.project?.key ?? null) === (ctx.project?.key ?? null),
    );

  if (req.agent === 'codex') {
    if (req.scope !== 'user' || ctx.project) throw new Error('Codex servers are added for the user only');
    if (taken('codex_config', 'user')) throw new Error(`Codex already has a server called ${req.name}`);
    const file = path.join(ctx.home, '.codex', 'config.toml');
    return plan([{ type: 'toml_add', file, id: req.name, text: codexTable(req.name, entry) }], [{ type: 'toml_remove', file, id: req.name }]);
  }

  if (req.scope !== 'user' && !ctx.project) throw new Error('pick a project');
  if (req.scope === 'user' && ctx.project) throw new Error('a user server has no project');
  // .mcp.json and .agents/mcp_config.json are committed with the project: a secret typed in would be shared with everyone.
  const secrets = option.inputs.filter((i) => i.secret && (req.values[i.id] ?? '').trim());
  if (req.scope === 'project' && secrets.length) throw new Error(`secret_in_project:${secrets.map((i) => i.name).join(', ')}`);

  const spec = AGENT_PROFILES[req.agent].mcp;
  if (spec) {
    const label = AGENT_PROFILES[req.agent].label;
    if (req.scope === 'local') throw new Error(`${label} servers are for the user or a project`);
    if (req.scope === 'project' && !spec.project) throw new Error(`${label} servers are added for the user only`);
    const clash = ctx.installed.some(
      (p) => p.kind === 'mcp' && p.sourceKind === 'agent_config' && p.agents[0] === req.agent && p.name === req.name && p.scope === req.scope && (p.project?.key ?? null) === (ctx.project?.key ?? null),
    );
    if (clash) throw new Error(`${label} already has a server called ${req.name} there`);
    const file = req.scope === 'project' ? path.join(ctx.project!.path, ...spec.project!.split('/')) : mcpUserTarget(ctx.home, req.agent)!;
    const at = spec.at ?? ['mcpServers'];
    return plan([{ type: 'json_add', file, at, name: req.name, entry: agentJson(entry, spec, label, undefined, req.name) }], [{ type: 'json_delete', file, at, name: req.name }]);
  }

  if (req.agent === 'antigravity') {
    if (req.scope === 'local') throw new Error('Antigravity servers are for the user or a project');
    if (taken('antigravity_config', req.scope)) throw new Error(`Antigravity already has a server called ${req.name} there`);
    const file = req.scope === 'project' ? path.join(ctx.project!.path, '.agents', 'mcp_config.json') : path.join(ctx.home, '.gemini', 'config', 'mcp_config.json');
    const at = ['mcpServers'];
    return plan([{ type: 'json_add', file, at, name: req.name, entry: antigravityJson(entry) }], [{ type: 'json_delete', file, at, name: req.name }]);
  }

  if (taken('claude_config', req.scope)) throw new Error(`Claude Code already has a server called ${req.name} there`);

  const cwd = ctx.project?.path;
  const json = claudeJson(entry);
  // The official command when every argument can be passed as it is; it cannot take a header (it has a space).
  const cliArgs = entry.url
    ? entry.headers
      ? null
      : ['mcp', 'add', req.name, '--scope', req.scope, '--transport', entry.transport, entry.url]
    : ['mcp', 'add', req.name, '--scope', req.scope, ...Object.entries(entry.env ?? {}).flatMap(([k, v]) => ['-e', `${k}=${v}`]), '--', json.command as string, ...(json.args as string[])];
  if (cliArgs && cliArgs.every((a) => SAFE_ARG.test(a))) {
    const cli = (args: string[]): Step => ({ type: 'cli', cmd: { bin: 'claude', args, ...(cwd ? { cwd } : {}) } });
    return plan([cli(cliArgs)], [cli(['mcp', 'remove', req.name, '--scope', req.scope])]);
  }

  // Otherwise the entry is written into the file Claude Code reads, after a backup.
  const file = req.scope === 'project' ? path.join(cwd!, '.mcp.json') : path.join(ctx.home, '.claude.json');
  const key = req.scope === 'local' ? (ctx.claudeProjectKeys.find((k) => samePath(k, cwd!)) ?? cwd!) : null;
  const at = key ? ['projects', key, 'mcpServers'] : ['mcpServers'];
  return plan([{ type: 'json_add', file, at, name: req.name, entry: json }], [{ type: 'json_delete', file, at, name: req.name }]);
}
