import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse as parseToml } from 'smol-toml';
import type { InstalledPackage, McpInstallRequest } from '@rigbox/shared';
import { describeStep, runPlan } from '../manage/actions';
import { scan } from '../scanner';
import {
  buildEntry,
  claudeJson,
  codexTable,
  entryLine,
  getMcpServer,
  mcpInstallPlan,
  antigravityJson,
  rawArgsOf,
  searchMcpRegistry,
  suggestName,
  type McpPlanContext,
} from './mcpRegistry';

// Shapes copied from the live registry (v0.1, December 2026).
const FILESYSTEM = {
  server: {
    name: 'io.github.modelcontextprotocol/server-filesystem',
    title: 'Filesystem',
    description: 'Read, write, search and edit files',
    version: '2.4.2',
    repository: { url: 'https://github.com/modelcontextprotocol/servers', source: 'github' },
    packages: [{
      registryType: 'npm', identifier: '@modelcontextprotocol/server-filesystem', version: '2.4.2', transport: { type: 'stdio' },
      packageArguments: [{ description: 'A directory the server may read and write.', isRequired: true, format: 'filepath', type: 'positional', isRepeated: true, valueHint: 'allowed_directory' }],
    }],
  },
  _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true } },
};
const GCS = {
  server: {
    name: 'com.pulsemcp/remote-filesystem',
    description: 'Cloud storage',
    version: '0.1.5',
    packages: [
      {
        registryType: 'npm', identifier: 'remote-filesystem-mcp-server', version: '0.1.5', runtimeHint: 'npx', transport: { type: 'stdio' },
        runtimeArguments: [{ type: 'positional', value: '-y' }],
        environmentVariables: [
          { name: 'GCS_BUCKET', description: 'Bucket', isRequired: true },
          { name: 'GCS_PRIVATE_KEY', description: 'Key', isSecret: true },
          { name: 'GCS_MAKE_PUBLIC', default: 'false' },
        ],
      },
      { registryType: 'oci', identifier: 'docker.io/acme/gcs', version: '1', transport: { type: 'stdio' } },
    ],
  },
};
const REMOTE = {
  server: {
    name: 'com.microsoft/playwright-cloud-browsers',
    title: 'Playwright Cloud Browsers',
    version: '1.0.1',
    websiteUrl: 'https://aka.ms/pww/mcp/docs',
    remotes: [{
      type: 'streamable-http',
      url: 'https://{region}.mcp.example.com/ws/{workspaceId}/mcp',
      variables: { region: { isRequired: true, placeholder: 'eastus' }, workspaceId: { isRequired: true } },
      headers: [{ name: 'Authorization', isRequired: true, isSecret: true, description: 'Bearer <token>' }],
    }],
  },
};

const fakeFetch = (routes: Record<string, unknown>, calls: string[] = []) =>
  (async (url: string) => {
    calls.push(url);
    const hit = Object.entries(routes).find(([k]) => url.includes(k));
    return { ok: !!hit, status: hit ? 200 : 404, json: async () => hit?.[1] } as Response;
  }) as unknown as typeof fetch;

describe('registry', () => {
  it('searches, keeps active servers once each, and reads what each option needs', async () => {
    const calls: string[] = [];
    const f = fakeFetch({ 'servers?search=files': { servers: [FILESYSTEM, GCS, { ...FILESYSTEM }, { server: { ...REMOTE.server, name: 'gone/x' }, _meta: { 'io.modelcontextprotocol.registry/official': { status: 'deleted' } } }] } }, calls);
    const items = await searchMcpRegistry(' files ', f);
    expect(calls[0]).toBe('https://registry.modelcontextprotocol.io/v0.1/servers?search=files&version=latest&limit=60');
    expect(items.map((i) => i.id)).toEqual(['io.github.modelcontextprotocol/server-filesystem', 'com.pulsemcp/remote-filesystem']);
    expect(items[0]).toMatchObject({ title: 'Filesystem', suggestedName: 'filesystem', repository: 'https://github.com/modelcontextprotocol/servers' });
    expect(items[0]!.options[0]).toMatchObject({ kind: 'package', registryType: 'npm', unsupported: null, inputs: [{ id: 'arg:p0', kind: 'arg', name: 'allowed_directory', required: true }] });
    // An OCI image: listed, but Rigbox does not run Docker.
    expect(items[1]!.options.map((o) => [o.registryType, o.unsupported])).toEqual([['npm', null], ['oci', 'registry_type']]);
    expect(items[1]!.options[0]!.inputs.map((i) => [i.id, i.required, i.secret])).toEqual([
      ['env:GCS_BUCKET', true, false], ['env:GCS_PRIVATE_KEY', false, true], ['env:GCS_MAKE_PUBLIC', false, false],
    ]);
    expect(await searchMcpRegistry('a', f)).toEqual([]);
  });

  it('suggests a short name for the config', () => {
    expect(suggestName('io.github.microsoft/playwright-mcp')).toBe('playwright');
    expect(suggestName('com.acme/mcp-server-Notes v2')).toBe('notes-v2');
  });
});

describe('building the entry', () => {
  const get = async (entry: unknown) => getMcpServer((entry as typeof FILESYSTEM).server.name, 'latest', fakeFetch({ '/versions/latest': entry }));

  it('starts an npm package with npx, pinned, with one argument per line', async () => {
    const { item, raw } = await get(FILESYSTEM);
    const e = buildEntry(item.options[0]!, { 'arg:p0': 'C:/work\n D:/notes \n' }, rawArgsOf(raw, 0));
    expect(e).toEqual({ transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem@2.4.2', 'C:/work', 'D:/notes'] });
    expect(() => buildEntry(item.options[0]!, {}, rawArgsOf(raw, 0))).toThrow(/allowed_directory is required/);
  });

  it('keeps fixed runtime arguments once, fills env, and leaves empty values out', async () => {
    const { item, raw } = await get(GCS);
    const e = buildEntry(item.options[0]!, { 'env:GCS_BUCKET': 'b', 'env:GCS_PRIVATE_KEY': 'k=1' }, rawArgsOf(raw, 0));
    expect(e).toEqual({ transport: 'stdio', command: 'npx', args: ['-y', 'remote-filesystem-mcp-server@0.1.5'], env: { GCS_BUCKET: 'b', GCS_PRIVATE_KEY: 'k=1', GCS_MAKE_PUBLIC: 'false' } });
    expect(entryLine(e)).toBe('GCS_BUCKET=*** GCS_PRIVATE_KEY=*** GCS_MAKE_PUBLIC=*** npx -y remote-filesystem-mcp-server@0.1.5');
    expect(() => buildEntry(item.options[1]!, {})).toThrow(/cannot start/);
    expect(() => buildEntry(item.options[0]!, { 'env:GCS_BUCKET': 'a\u0007' }, rawArgsOf(raw, 0))).toThrow(/control/);
  });

  it('fills a remote address and its headers', async () => {
    const { item } = await get(REMOTE);
    const o = item.options[0]!;
    expect(o).toMatchObject({ kind: 'remote', transport: 'http' });
    const e = buildEntry(o, { 'var:region': 'eastus', 'var:workspaceId': 'w1', 'header:Authorization': 'Bearer abc' });
    expect(e).toEqual({ transport: 'http', url: 'https://eastus.mcp.example.com/ws/w1/mcp', headers: { Authorization: 'Bearer abc' } });
    expect(entryLine(e)).toBe('https://eastus.mcp.example.com/ws/w1/mcp (Authorization: ***)');
    expect(() => buildEntry(o, { 'var:region': 'a/b', 'var:workspaceId': 'w', 'header:Authorization': 'x' })).toThrow(/only letters/);
  });

  it('writes the forms each agent reads', () => {
    const stdio = { transport: 'stdio' as const, command: 'npx', args: ['-y', 'a@1'], env: { K: 'v "q"' } };
    expect(parseToml(codexTable('my.server', stdio))).toEqual({ mcp_servers: { 'my.server': { command: 'npx', args: ['-y', 'a@1'], env: { K: 'v "q"' } } } });
    expect(parseToml(codexTable('r', { transport: 'http', url: 'https://x', headers: { Authorization: 'Bearer t' } }))).toEqual({
      mcp_servers: { r: { url: 'https://x', http_headers: { Authorization: 'Bearer t' } } },
    });
    expect(() => codexTable('s', { transport: 'sse', url: 'https://x' })).toThrow();
    expect(claudeJson(stdio, true)).toEqual({ type: 'stdio', command: 'cmd', args: ['/c', 'npx', '-y', 'a@1'], env: { K: 'v "q"' } });
    expect(claudeJson(stdio, false)).toMatchObject({ command: 'npx', args: ['-y', 'a@1'] });
  });
});

describe('install plans', () => {
  let home: string;
  let data: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-mcpi-'));
    data = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-mcpd-'));
  });
  afterEach(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(data, { recursive: true, force: true });
  });
  const env = () => ({ codexDir: path.join(home, '.codex'), backupDir: path.join(data, 'b') });
  const req = (over: Partial<McpInstallRequest>): McpInstallRequest => ({ id: 'x', version: '1', option: 0, agent: 'claude-code', scope: 'user', name: 'files', values: {}, ...over });
  const ctx = (over: Partial<McpPlanContext> = {}): McpPlanContext => ({ home, project: null, installed: [], claudeProjectKeys: [], ...over });

  it('uses `claude mcp add` when every argument is plain, and hides env values in what it records', async () => {
    const { item, raw } = await getMcpServer('com.pulsemcp/remote-filesystem', 'latest', fakeFetch({ '/versions/': GCS }));
    const e = buildEntry(item.options[0]!, { 'env:GCS_BUCKET': 'bucket-1', 'env:GCS_PRIVATE_KEY': 'sk_live_9' }, rawArgsOf(raw, 0));
    const plan = mcpInstallPlan(req({}), item, e, ctx());
    const args = (plan.steps[0] as { cmd: { args: string[] } }).cmd.args;
    expect(args.slice(0, 5)).toEqual(['mcp', 'add', 'files', '--scope', 'user']);
    expect(args).toContain('GCS_PRIVATE_KEY=sk_live_9');
    expect(plan.steps.map(describeStep).join(' ')).not.toContain('sk_live_9');
    expect(plan.steps.map(describeStep).join(' ')).toContain('-e GCS_PRIVATE_KEY=***');
    expect(plan.undo!.map(describeStep)).toEqual(['claude mcp remove files --scope user']);
    // A secret in a project's .mcp.json would be committed: refused.
    const proj = { key: 'a/b', name: 'b', path: path.join(home, 'b') };
    expect(() => mcpInstallPlan(req({ scope: 'project', project: 'a/b', values: { 'env:GCS_PRIVATE_KEY': 'x' } }), item, e, ctx({ project: proj }))).toThrow(/secret_in_project:GCS_PRIVATE_KEY/);
    // A name already taken there.
    const taken = { kind: 'mcp', sourceKind: 'claude_config', name: 'files', scope: 'user', project: null } as InstalledPackage;
    expect(() => mcpInstallPlan(req({}), item, e, ctx({ installed: [taken] }))).toThrow(/already/);
  });

  it('writes a remote server with a header straight into ~/.claude.json, and undo takes it out', async () => {
    fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ numStartups: 2, mcpServers: { other: { command: 'x' } } }));
    const { item } = await getMcpServer('com.microsoft/playwright-cloud-browsers', 'latest', fakeFetch({ '/versions/': REMOTE }));
    const e = buildEntry(item.options[0]!, { 'var:region': 'eu', 'var:workspaceId': 'w', 'header:Authorization': 'Bearer t0k' });
    const plan = mcpInstallPlan(req({ name: 'pw' }), item, e, ctx());
    expect(plan.steps.map(describeStep)).toEqual([`${path.join(home, '.claude.json')}: add mcpServers.pw`]);
    expect((await runPlan(plan, env())).ok).toBe(true);
    const r = scan({ home, deviceId: '01900000-0000-7000-8000-000000000000' });
    expect(r.packages.find((p) => p.name === 'pw')).toMatchObject({ mcp: { transport: 'http', url: 'https://eu.mcp.example.com/ws/w/mcp' } });
    expect(JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8')).mcpServers.pw.headers).toEqual({ Authorization: 'Bearer t0k' });
    expect((await runPlan(plan, env())).ok).toBe(false); // never over an entry already there
    expect((await runPlan({ ...plan, steps: plan.undo! }, env())).ok).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'))).toEqual({ numStartups: 2, mcpServers: { other: { command: 'x' } } });
  });

  it('adds a Codex server to config.toml, even before the file exists, and removes it on undo', async () => {
    const { item, raw } = await getMcpServer('io.github.modelcontextprotocol/server-filesystem', 'latest', fakeFetch({ '/versions/': FILESYSTEM }));
    const e = buildEntry(item.options[0]!, { 'arg:p0': 'C:/work' }, rawArgsOf(raw, 0));
    const plan = mcpInstallPlan(req({ agent: 'codex' }), item, e, ctx());
    expect((await runPlan(plan, env())).ok).toBe(true);
    const file = path.join(home, '.codex', 'config.toml');
    expect(parseToml(fs.readFileSync(file, 'utf8'))).toEqual({ mcp_servers: { files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem@2.4.2', 'C:/work'] } } });
    expect((await runPlan({ ...plan, steps: plan.undo! }, env())).ok).toBe(true);
    expect(parseToml(fs.readFileSync(file, 'utf8'))).toEqual({});
    expect(() => mcpInstallPlan(req({ agent: 'codex', scope: 'project', project: 'a/b' }), item, e, ctx({ project: { key: 'a/b', name: 'b', path: home } }))).toThrow(/user only/);
  });
  it('adds an Antigravity server to an empty mcp_config.json, or a project\'s, and undo takes it out', async () => {
    fs.mkdirSync(path.join(home, '.gemini', 'config'), { recursive: true });
    const file = path.join(home, '.gemini', 'config', 'mcp_config.json');
    fs.writeFileSync(file, ''); // Antigravity creates it empty
    const { item, raw } = await getMcpServer('io.github.modelcontextprotocol/server-filesystem', 'latest', fakeFetch({ '/versions/': FILESYSTEM }));
    const e = buildEntry(item.options[0]!, { 'arg:p0': 'C:/work' }, rawArgsOf(raw, 0));
    const plan = mcpInstallPlan(req({ agent: 'antigravity' }), item, e, ctx());
    expect((await runPlan(plan, env())).ok).toBe(true);
    const entry = JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers.files;
    expect(entry.args.slice(-2)).toEqual(['@modelcontextprotocol/server-filesystem@2.4.2', 'C:/work']);
    const r = scan({ home, deviceId: '01900000-0000-7000-8000-000000000000' });
    expect(r.packages.find((p) => p.name === 'files')).toMatchObject({ sourceKind: 'antigravity_config', agents: ['antigravity'], enabled: true });
    expect((await runPlan({ ...plan, steps: plan.undo! }, env())).ok).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ mcpServers: {} });

    const proj = { key: 'a/b', name: 'b', path: path.join(home, 'b') };
    const shared = mcpInstallPlan(req({ agent: 'antigravity', scope: 'project', project: 'a/b' }), item, e, ctx({ project: proj }));
    expect(shared.steps.map(describeStep)).toEqual([`${path.join(proj.path, '.agents', 'mcp_config.json')}: add mcpServers.files`]);
    expect(() => mcpInstallPlan(req({ agent: 'antigravity', scope: 'local', project: 'a/b' }), item, e, ctx({ project: proj }))).toThrow(/user or a project/);
  });

  it('writes the form Antigravity reads: serverUrl for a remote, cmd /c for npx on Windows, no SSE', () => {
    expect(antigravityJson({ transport: 'http', url: 'https://x/mcp', headers: { Authorization: 'Bearer t' } })).toEqual({ serverUrl: 'https://x/mcp', headers: { Authorization: 'Bearer t' } });
    expect(antigravityJson({ transport: 'stdio', command: 'npx', args: ['-y', 'a@1'] }, true)).toEqual({ command: 'cmd', args: ['/c', 'npx', '-y', 'a@1'] });
    expect(antigravityJson({ transport: 'stdio', command: 'node', args: ['s.js'], env: { K: 'v' } }, true)).toEqual({ command: 'node', args: ['s.js'], env: { K: 'v' } });
    expect(() => antigravityJson({ transport: 'sse', url: 'https://x' })).toThrow(/SSE/);
  });
});
