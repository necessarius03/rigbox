import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { actionsFor, AGENT_PROFILES, type InstalledPackage, type McpCatalogItem, type McpInstallRequest } from '@rigbox/shared';
import { scan } from '../scanner';
import { appDataDir } from '../scanner/agents';
import { agentJson, mcpInstallPlan, type McpEntry } from '../explore/mcpRegistry';
import { planAction, runPlan } from './actions';

// MCP servers of the agents described by a McpFileSpec: Cursor, Copilot CLI, Junie, Kiro, Cline, Windsurf.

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

const KIRO = '.kiro/settings/mcp.json';
const kiroText = `{
  // servers for Kiro
  "mcpServers": {
    "db": { "command": "db-mcp", "env": { "TOKEN": "secret-1" } },
    "web": { "url": "https://x.example/mcp", "disabled": true },
  }
}
`;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-agmcp-'));
  data = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-agmcpd-'));
  w(KIRO, kiroText);
  w('.cursor/mcp.json', JSON.stringify({ mcpServers: { files: { command: 'npx', args: ['-y', 'files-mcp'] } } }, null, 2));
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(data, { recursive: true, force: true });
});

describe('MCP servers in other agents’ JSON files', () => {
  it('reads them from a file with comments, with on/off where the agent has a flag for it', () => {
    const db = mcp('kiro', 'db');
    expect(db).toMatchObject({ sourceKind: 'agent_config', sourceLocator: '~/.kiro/settings/mcp.json', enabled: true, scope: 'user' });
    expect(db.mcp).toMatchObject({ transport: 'stdio', command: 'db-mcp', envKeys: ['TOKEN'] });
    expect(mcp('kiro', 'web')).toMatchObject({ enabled: false, mcp: { transport: 'http', url: 'https://x.example/mcp' } });
    expect(actionsFor(db)).toEqual(['disable', 'remove_mcp']);
    // Cursor turns servers on and off in its own settings: only removal here.
    expect(actionsFor(mcp('cursor', 'files'))).toEqual(['remove_mcp']);
  });

  it('reads nothing for an agent that is not installed', () => {
    fs.rmSync(path.join(home, '.kiro'), { recursive: true });
    w('.junie-not/mcp/mcp.json', JSON.stringify({ mcpServers: { a: { command: 'a' } } }));
    expect(run().packages.filter((p) => p.sourceKind === 'agent_config').map((p) => p.agents[0])).toEqual(['cursor']);
  });

  it('turns a server off and on with `disabled`, keeping the comments', async () => {
    const off = planAction(mcp('kiro', 'db'), 'disable', ctx());
    expect((await runPlan(off, env())).ok).toBe(true);
    expect(read(KIRO)).toContain('// servers for Kiro');
    expect(mcp('kiro', 'db').enabled).toBe(false);
    expect((await runPlan({ ...off, steps: off.undo! }, env())).ok).toBe(true);
    // Only the edited entry is laid out again: the comment and the other servers stay as written.
    expect(read(KIRO)).toContain('// servers for Kiro');
    expect(read(KIRO)).toContain('"web": { "url": "https://x.example/mcp", "disabled": true },');
    expect(read(KIRO)).not.toContain('"disabled": true\n');
    expect(mcp('kiro', 'db').enabled).toBe(true);
    expect(fs.readdirSync(path.join(data, 'backup')).some((f) => f.startsWith('mcp.json.'))).toBe(true);
  });

  it('removes a server, and undo puts the same entry back', async () => {
    const rm = planAction(mcp('cursor', 'files'), 'remove_mcp', ctx());
    expect((await runPlan(rm, env())).ok).toBe(true);
    expect(JSON.parse(read('.cursor/mcp.json')).mcpServers).toEqual({});
    expect((await runPlan({ ...rm, steps: rm.undo! }, env())).ok).toBe(true);
    expect(JSON.parse(read('.cursor/mcp.json')).mcpServers.files).toEqual({ command: 'npx', args: ['-y', 'files-mcp'] });
  });

  it('reads each agent’s own fields: Windsurf serverUrl, Cline’s untyped remote as SSE, in VS Code’s storage', () => {
    w('.codeium/windsurf/mcp_config.json', JSON.stringify({ mcpServers: { docs: { serverUrl: 'https://docs.example/mcp' } } }));
    const clineFile = path.join(appDataDir(home), 'Code/User/globalStorage/saoudrizwan.claude-dev/settings/cline_mcp_settings.json');
    fs.mkdirSync(path.dirname(clineFile), { recursive: true });
    fs.writeFileSync(clineFile, JSON.stringify({ mcpServers: { old: { url: 'https://old.example/sse' }, new: { type: 'streamableHttp', url: 'https://new.example/mcp' } } }));
    expect(mcp('windsurf', 'docs').mcp).toMatchObject({ transport: 'http', url: 'https://docs.example/mcp' });
    expect(mcp('cline', 'old').mcp?.transport).toBe('sse');
    expect(mcp('cline', 'new').mcp?.transport).toBe('http');
    expect(mcp('cline', 'new').installPath).toBe(path.resolve(clineFile));
  });
});

describe('installing for other agents', () => {
  const item = { options: [{ inputs: [] }] } as unknown as McpCatalogItem;
  const stdio: McpEntry = { transport: 'stdio', command: 'npx', args: ['-y', 'files-mcp'] };
  const req = (r: Partial<McpInstallRequest>): McpInstallRequest => ({ id: 'io.x/files', version: '1.0.0', option: 0, agent: 'kiro', scope: 'user', name: 'files', values: {}, ...r });
  const planCtx = (project: { key: string; name: string; path: string } | null = null) => ({ home, project, installed: run().packages, claudeProjectKeys: [] });

  it('writes the entry each agent expects', () => {
    expect(agentJson(stdio, AGENT_PROFILES['github-copilot'].mcp!, 'GitHub Copilot', false)).toEqual({ type: 'local', command: 'npx', args: ['-y', 'files-mcp'], tools: ['*'] });
    expect(agentJson(stdio, AGENT_PROFILES.kiro.mcp!, 'Kiro', true)).toEqual({ command: 'cmd', args: ['/c', 'npx', '-y', 'files-mcp'] });
    expect(agentJson({ transport: 'http', url: 'https://x/mcp', headers: { A: '1' } }, AGENT_PROFILES.windsurf.mcp!, 'Windsurf')).toEqual({ serverUrl: 'https://x/mcp', headers: { A: '1' } });
    expect(agentJson({ transport: 'sse', url: 'https://x/sse' }, AGENT_PROFILES.cline.mcp!, 'Cline')).toEqual({ type: 'sse', url: 'https://x/sse' });
    expect(() => agentJson({ transport: 'sse', url: 'https://x/sse' }, AGENT_PROFILES.cursor.mcp!, 'Cursor')).toThrow(/SSE/);
  });

  it('adds to the agent’s file, creating it with its folders, and undo takes it out', async () => {
    w('.junie/skills/.keep', '');
    const plan = mcpInstallPlan(req({ agent: 'junie' }), item, stdio, planCtx());
    expect(plan.steps[0]).toMatchObject({ type: 'json_add', file: path.join(home, '.junie', 'mcp', 'mcp.json'), at: ['mcpServers'], name: 'files' });
    expect((await runPlan(plan, env())).ok).toBe(true);
    expect(mcp('junie', 'files').mcp?.command).toBeTruthy();
    expect((await runPlan({ ...plan, steps: plan.undo! }, env())).ok).toBe(true);
    expect(JSON.parse(read('.junie/mcp/mcp.json')).mcpServers).toEqual({});
  });

  it('keeps comments when adding, refuses a taken name, and knows where each agent has a project file', async () => {
    expect(() => mcpInstallPlan(req({ name: 'db' }), item, stdio, planCtx())).toThrow(/already has a server called db/);
    const plan = mcpInstallPlan(req({}), item, stdio, planCtx());
    expect((await runPlan(plan, env())).ok).toBe(true);
    expect(read(KIRO)).toContain('// servers for Kiro');
    expect(mcp('kiro', 'files')).toBeTruthy();

    const proj = { key: 'p', name: 'p', path: path.join(home, 'work') };
    expect(mcpInstallPlan(req({ scope: 'project', project: 'p' }), item, stdio, planCtx(proj)).steps[0]).toMatchObject({ file: path.join(home, 'work', '.kiro', 'settings', 'mcp.json') });
    // Copilot CLI reads Claude Code's .mcp.json in a project, so its servers go to the user file only.
    expect(() => mcpInstallPlan(req({ agent: 'github-copilot', scope: 'project', project: 'p' }), item, stdio, planCtx(proj))).toThrow(/user only/);
    expect(() => mcpInstallPlan(req({ scope: 'local', project: 'p' }), item, stdio, planCtx(proj))).toThrow(/user or a project/);
  });
});
