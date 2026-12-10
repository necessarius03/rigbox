import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { actionsFor, type InstalledPackage, type McpCatalogItem, type McpInstallRequest } from '@rigbox/shared';
import { scan } from '../scanner';
import { mcpInstallPlan, type McpEntry } from '../explore/mcpRegistry';
import { planAction, runPlan } from './actions';

// MCP servers in the formats that differ from a plain `mcpServers` file: Gemini CLI, OpenCode, Amp, Goose.

let home: string;
let data: string;
const w = (rel: string, content: string) => {
  const p = path.join(home, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
};
const read = (rel: string) => fs.readFileSync(path.join(home, rel), 'utf8');
const run = () => scan({ home, deviceId: '00000000-0000-4000-8000-000000000000' });
const mcp = (agent: string, name: string): InstalledPackage => run().packages.find((p) => p.kind === 'mcp' && p.agents[0] === agent && p.name === name)!;
const ctx = () => ({ home, codexDir: path.join(home, '.codex'), trashDir: path.join(data, 'trash') });
const env = () => ({ codexDir: path.join(home, '.codex'), backupDir: path.join(data, 'backup') });
const act = async (p: InstalledPackage, kind: 'enable' | 'disable' | 'remove_mcp') => {
  const plan = planAction(p, kind, ctx());
  expect((await runPlan(plan, env())).ok).toBe(true);
  return plan;
};
const item = { options: [{ inputs: [] }] } as unknown as McpCatalogItem;
const req = (r: Partial<McpInstallRequest>): McpInstallRequest => ({ id: 'io.x/files', version: '1.0.0', option: 0, agent: 'goose', scope: 'user', name: 'files', values: {}, ...r });
const install = (r: Partial<McpInstallRequest>, e: McpEntry) => mcpInstallPlan(req(r), item, e, { home, project: null, installed: run().packages, claudeProjectKeys: [] });
const stdio: McpEntry = { transport: 'stdio', command: 'files-mcp', args: ['--root', '/w'], env: { K: 'v' } };

const GEMINI = '.gemini/settings.json';
const OPENCODE = '.config/opencode/opencode.json';
const AMP = '.config/amp/settings.json';
const GOOSE = '.config/goose/config.yaml';

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-agfmt-'));
  data = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-agfmtd-'));
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(data, { recursive: true, force: true });
});

describe('Gemini CLI', () => {
  beforeEach(() => {
    w(GEMINI, `{
  // other settings stay as they are
  "ui": { "theme": "GitHub" },
  "mcpServers": {
    "api": { "httpUrl": "https://api.example/mcp" },
    "events": { "url": "https://events.example/sse" },
    "local": { "command": "local-mcp", "env": { "TOKEN": "t" } }
  },
  "mcp": { "excluded": ["local"] }
}
`);
  });

  it('tells the transport by the field, and reads servers turned off from mcp.excluded', () => {
    expect(mcp('gemini-cli', 'api')).toMatchObject({ enabled: true, mcp: { transport: 'http', url: 'https://api.example/mcp' } });
    expect(mcp('gemini-cli', 'events').mcp?.transport).toBe('sse');
    expect(mcp('gemini-cli', 'local')).toMatchObject({ enabled: false, mcp: { transport: 'stdio', command: 'local-mcp', envKeys: ['TOKEN'] } });
    expect(actionsFor(mcp('gemini-cli', 'local'))).toEqual(['enable', 'remove_mcp']);
  });

  it('turns servers off and on through the list, leaving the other settings alone', async () => {
    const off = await act(mcp('gemini-cli', 'api'), 'disable');
    expect(mcp('gemini-cli', 'api').enabled).toBe(false);
    await act(mcp('gemini-cli', 'local'), 'enable');
    expect(mcp('gemini-cli', 'local').enabled).toBe(true);
    expect(read(GEMINI)).toContain('// other settings stay as they are');
    expect(read(GEMINI)).toContain('"ui": { "theme": "GitHub" }');
    expect((await runPlan({ ...off, steps: off.undo! }, env())).ok).toBe(true);
    expect(mcp('gemini-cli', 'api').enabled).toBe(true);
  });

  it('installs an HTTP server as httpUrl and an SSE one as url', () => {
    expect(install({ agent: 'gemini-cli' }, { transport: 'http', url: 'https://x/mcp' }).steps[0]).toMatchObject({ at: ['mcpServers'], entry: { httpUrl: 'https://x/mcp' } });
    expect(install({ agent: 'gemini-cli' }, { transport: 'sse', url: 'https://x/sse' }).steps[0]).toMatchObject({ entry: { url: 'https://x/sse' } });
  });
});

describe('OpenCode', () => {
  beforeEach(() => {
    w(OPENCODE, JSON.stringify({ $schema: 'https://opencode.ai/config.json', model: 'm', mcp: { servers: { fs: { type: 'local', command: ['npx', '-y', 'fs-mcp'], environment: { K: 'v' } }, web: { type: 'remote', url: 'https://web.example/mcp', disabled: true } } } }, null, 2));
  });

  it('reads the command array, `environment` and `remote`, and turns a server on by taking `disabled` out', async () => {
    expect(mcp('opencode', 'fs').mcp).toMatchObject({ transport: 'stdio', command: 'npx', args: ['-y', 'fs-mcp'], envKeys: ['K'] });
    expect(mcp('opencode', 'web')).toMatchObject({ enabled: false, mcp: { transport: 'http' } });
    await act(mcp('opencode', 'web'), 'enable');
    expect(JSON.parse(read(OPENCODE)).mcp.servers.web).toEqual({ type: 'remote', url: 'https://web.example/mcp' });
  });

  it('installs under mcp.servers with the command in one array', async () => {
    const plan = install({ agent: 'opencode' }, stdio);
    expect(plan.steps[0]).toMatchObject({ at: ['mcp', 'servers'], entry: { type: 'local', command: ['files-mcp', '--root', '/w'], environment: { K: 'v' } } });
    expect((await runPlan(plan, env())).ok).toBe(true);
    expect(JSON.parse(read(OPENCODE)).model).toBe('m');
    expect(mcp('opencode', 'files').mcp?.command).toBe('files-mcp');
  });
});

describe('Amp', () => {
  it('reads the dotted key, offers removal only, and keeps the other settings', async () => {
    w(AMP, JSON.stringify({ 'amp.notifications.enabled': false, 'amp.mcpServers': { docs: { url: 'https://docs.example/mcp' } } }, null, 2));
    const docs = mcp('amp', 'docs');
    expect(docs.mcp?.transport).toBe('http');
    expect(actionsFor(docs)).toEqual(['remove_mcp']);
    const rm = await act(docs, 'remove_mcp');
    expect(JSON.parse(read(AMP))).toEqual({ 'amp.notifications.enabled': false, 'amp.mcpServers': {} });
    expect((await runPlan({ ...rm, steps: rm.undo! }, env())).ok).toBe(true);
    expect(mcp('amp', 'docs')).toBeTruthy();
  });
});

describe('Goose', () => {
  const yaml = `# provider settings
GOOSE_PROVIDER: anthropic
extensions:
  developer:
    type: builtin
    name: developer
    enabled: true
  github:
    type: stdio
    name: github
    cmd: github-mcp
    args: [stdio]
    envs:
      GITHUB_TOKEN: secret
    enabled: false # off for now
    timeout: 300
  remote:
    type: streamable_http
    name: remote
    uri: https://remote.example/mcp
    enabled: true
`;
  beforeEach(() => w(GOOSE, yaml));

  it('reads stdio and streamable HTTP extensions, not built-ins', () => {
    const names = run().packages.filter((p) => p.agents[0] === 'goose' && p.kind === 'mcp').map((p) => p.name);
    expect(names).toEqual(['github', 'remote']);
    expect(mcp('goose', 'github')).toMatchObject({ enabled: false, mcp: { transport: 'stdio', command: 'github-mcp', args: ['stdio'], envKeys: ['GITHUB_TOKEN'] } });
    expect(mcp('goose', 'remote').mcp).toMatchObject({ transport: 'http', url: 'https://remote.example/mcp' });
  });

  it('turns an extension on with enabled: true, keeping the comments', async () => {
    const on = await act(mcp('goose', 'github'), 'enable');
    expect(parseYaml(read(GOOSE)).extensions.github.enabled).toBe(true);
    expect(read(GOOSE)).toContain('# provider settings');
    expect((await runPlan({ ...on, steps: on.undo! }, env())).ok).toBe(true);
    expect(mcp('goose', 'github').enabled).toBe(false);
  });

  it('removes one and puts it back, and installs one as Goose writes them', async () => {
    const rm = await act(mcp('goose', 'remote'), 'remove_mcp');
    expect(parseYaml(read(GOOSE)).extensions.remote).toBeUndefined();
    expect((await runPlan({ ...rm, steps: rm.undo! }, env())).ok).toBe(true);
    expect(parseYaml(read(GOOSE)).extensions.remote.uri).toBe('https://remote.example/mcp');

    const plan = install({}, stdio);
    expect((await runPlan(plan, env())).ok).toBe(true);
    expect(parseYaml(read(GOOSE)).extensions.files).toEqual({ name: 'files', type: 'stdio', cmd: 'files-mcp', args: ['--root', '/w'], envs: { K: 'v' }, enabled: true, timeout: 300 });
    expect(read(GOOSE)).toContain('# provider settings');
    expect(() => install({ name: 'x' }, { transport: 'sse', url: 'https://x/sse' })).toThrow(/SSE/);
  });
});
