import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { actionsFor, type InstalledPackage } from '@rigbox/shared';
import { scan } from '../scanner';
import { describeStep, planAction, planRemoveBrokenLink, runPlan, type Step } from './actions';

let home: string;
let data: string;
const w = (rel: string, content: string) => {
  const p = path.join(home, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
};
const skillMd = (name: string) => `---\nname: ${name}\ndescription: A description that is long enough to not be flagged as weak.\n---\n`;
const run = () => scan({ home, deviceId: '00000000-0000-4000-8000-000000000000' });
const pkg = (name: string): InstalledPackage => run().packages.find((p) => p.name === name)!;
const ctx = () => ({ home, codexDir: path.join(home, '.codex'), trashDir: path.join(data, 'trash') });
const env = () => ({ codexDir: path.join(home, '.codex'), backupDir: path.join(data, 'backup') });
const mcpFile = () => path.join(home, '.gemini', 'config', 'mcp_config.json');
const servers = () => JSON.parse(fs.readFileSync(mcpFile(), 'utf8')).mcpServers;

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-agym-'));
  data = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-agyd-'));
  w('.gemini/config/mcp_config.json', JSON.stringify({ mcpServers: { db: { command: 'db-mcp', env: { TOKEN: 'secret-1' } }, web: { serverUrl: 'https://x/mcp', disabled: true } } }));
  w('.gemini/config/plugins/devtools/plugin.json', JSON.stringify({ name: 'chrome-devtools', version: '1.0.0' }));
  w('.gemini/config/plugins/mine/plugin.json', JSON.stringify({ name: 'mine' }));
  w('.gemini/config/config.json', JSON.stringify({ plugins: { devtools: { enabled: true, installedFrom: { marketplace: 'antigravity-plugins-official' } }, mine: { enabled: false } } }));
  w('.agents/skills/pdf/SKILL.md', skillMd('pdf'));
  w('.agents/.skill-lock.json', JSON.stringify({ skills: { pdf: { source: 'anthropics/skills', sourceUrl: 'https://github.com/anthropics/skills.git' } } }));
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(data, { recursive: true, force: true });
});

describe('managing Antigravity', () => {
  it('offers on/off and removal for its MCP servers and plugins, and a link for a skill it cannot see', () => {
    expect(actionsFor(pkg('db'))).toEqual(['disable', 'remove_mcp']);
    expect(actionsFor(pkg('web'))).toEqual(['enable', 'remove_mcp']);
    expect(actionsFor(pkg('chrome-devtools'))).toEqual(['disable', 'uninstall']);
    expect(actionsFor(pkg('mine'))).toEqual(['enable', 'uninstall']);
    expect(pkg('pdf').linkable).toEqual(['antigravity']);
    expect(actionsFor(pkg('pdf'))).toEqual(['link_claude', 'link_antigravity', 'update', 'uninstall']);
  });

  it('turns a server off and on with `disabled`, and undo puts it back', async () => {
    const off = planAction(pkg('db'), 'disable', ctx());
    expect(off.steps.map(describeStep)).toEqual([`${mcpFile()}: mcpServers.db.disabled = true`]);
    expect((await runPlan(off, env())).ok).toBe(true);
    expect(servers().db).toEqual({ command: 'db-mcp', env: { TOKEN: 'secret-1' }, disabled: true });
    expect(pkg('db').enabled).toBe(false);
    expect((await runPlan({ ...off, steps: off.undo! }, env())).ok).toBe(true);
    expect(servers().db).toEqual({ command: 'db-mcp', env: { TOKEN: 'secret-1' } });

    const on = planAction(pkg('web'), 'enable', ctx());
    expect((await runPlan(on, env())).ok).toBe(true);
    expect(servers().web).toEqual({ serverUrl: 'https://x/mcp' });
  });

  it('removes a server after keeping a copy, and undo restores it whole', async () => {
    const rm = planAction(pkg('db'), 'remove_mcp', ctx());
    expect((await runPlan(rm, env())).ok).toBe(true);
    expect(Object.keys(servers())).toEqual(['web']);
    expect(rm.steps.map(describeStep).join(' ')).not.toContain('secret-1');
    expect((await runPlan({ ...rm, steps: rm.undo! }, env())).ok).toBe(true);
    expect(servers().db).toEqual({ command: 'db-mcp', env: { TOKEN: 'secret-1' } });
  });

  it('manages plugins with `agy plugin`, by folder name, on the scanned home', () => {
    const cmd = (s: Step) => (s.type === 'cli' ? s.cmd : null);
    const off = planAction(pkg('chrome-devtools'), 'disable', ctx());
    expect(cmd(off.steps[0]!)).toEqual({ bin: 'agy', args: ['plugin', 'disable', 'devtools'], home });
    expect(cmd(off.undo![0]!)).toMatchObject({ args: ['plugin', 'enable', 'devtools'] });
    // A Marketplace plugin can be installed again; a local one cannot be put back.
    expect(cmd(planAction(pkg('chrome-devtools'), 'uninstall', ctx()).undo![0]!)).toMatchObject({ args: ['plugin', 'install', 'devtools@antigravity-plugins-official'] });
    expect(planAction(pkg('mine'), 'uninstall', ctx()).undo).toBeNull();
  });

  it('links a skill into ~/.gemini/config/skills, and Antigravity then sees it', async () => {
    const link = planAction(pkg('pdf'), 'link_antigravity', ctx());
    expect((await runPlan(link, env())).ok).toBe(true);
    expect(pkg('pdf').agents).toEqual(['codex', 'antigravity']);
    expect(actionsFor(pkg('pdf'))).not.toContain('link_antigravity');
    expect((await runPlan({ ...link, steps: link.undo! }, env())).ok).toBe(true);
    expect(pkg('pdf').agents).toEqual(['codex']);
  });

  it('removes a broken link in ~/.gemini/config/skills, and only in a skills folder', () => {
    const gone = path.join(home, '.gone');
    fs.mkdirSync(gone);
    const at = path.join(home, '.gemini', 'config', 'skills', 'old');
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.symlinkSync(gone, at, 'junction');
    fs.rmSync(gone, { recursive: true });
    expect(planRemoveBrokenLink(at).steps).toEqual([{ type: 'unlink', at }]);
    expect(() => planRemoveBrokenLink(path.join(home, '.gemini', 'config', 'old'))).toThrow(/not a skills link/);
  });
});
