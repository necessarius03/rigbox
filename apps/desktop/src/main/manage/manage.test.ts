import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse as parseToml } from 'smol-toml';
import { actionsFor, type InstalledPackage, type ScanResult } from '@rigbox/shared';
import { scan } from '../scanner';
import { LocalFileStateStore } from '../state/store';
import { removeCodexServer, restoreCodexServer, setCodexEnabled, setCodexPluginEnabled } from './codexToml';
import { describeStep, planAction, runPlan } from './actions';
import { Manager } from './service';

describe('setCodexPluginEnabled', () => {
  const file = [
    '# my settings',
    'model = "x"  # keep me',
    '',
    '[plugins."browser@bundled"]',
    'enabled = true   # on',
    '',
    '[plugins."pages@remote"]',
    'other = 1',
    '',
    '[desktop]',
    'theme = "dark"',
    '',
  ].join('\r\n');

  it('changes only the one value, keeping comments and CRLF', () => {
    const out = setCodexPluginEnabled(file, 'browser@bundled', false);
    expect(out).toBe(file.replace('enabled = true   # on', 'enabled = false   # on'));
  });

  it('adds the key to an existing table without one', () => {
    const out = setCodexPluginEnabled(file, 'pages@remote', true);
    expect((parseToml(out) as { plugins: Record<string, { enabled?: boolean; other?: number }> }).plugins['pages@remote']).toEqual({ enabled: true, other: 1 });
    expect(out.startsWith('# my settings\r\nmodel = "x"  # keep me')).toBe(true);
  });

  it('appends a new table when the plugin has none', () => {
    const out = setCodexPluginEnabled(file, 'new@m', true);
    const t = parseToml(out) as { plugins: Record<string, { enabled: boolean }>; desktop: { theme: string } };
    expect(t.plugins['new@m']!.enabled).toBe(true);
    expect(t.desktop.theme).toBe('dark');
  });

  it('round-trips', () => {
    expect(setCodexPluginEnabled(setCodexPluginEnabled(file, 'browser@bundled', false), 'browser@bundled', true)).toBe(file);
  });
});

let home: string;
let data: string;
const w = (rel: string, content: string) => {
  const p = path.join(home, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
};
const skillMd = (name: string) => `---\nname: ${name}\ndescription: A description that is long enough to pass the weak check.\n---\n`;
const DEVICE = '01900000-0000-7000-8000-000000000000';

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-manage-'));
  data = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-data-'));
});
afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(data, { recursive: true, force: true });
});

describe('projects', () => {
  it('scans project skills, keys them per project, and limits duplicates to one project', () => {
    const proj = path.join(home, 'work', 'site');
    const other = path.join(home, 'work', 'blog');
    w('work/site/.claude/skills/deploy/SKILL.md', skillMd('deploy'));
    w('work/site/.agents/skills/pdf/SKILL.md', skillMd('pdf'));
    w('work/site/skills-lock.json', JSON.stringify({ version: 2, skills: { pdf: { source: 'anthropics/skills' } } }));
    w('work/blog/.claude/skills/deploy/SKILL.md', skillMd('deploy'));
    w('work/site/.git/config', '[remote "origin"]\n\turl = git@github.com:Anreo/Site.git\n');

    const r = scan({ home, deviceId: DEVICE, projects: [proj, other] });
    expect(r.projects.map((p) => p.key)).toEqual(['anreo/site', expect.stringMatching(/^local:blog-[0-9a-f]{6}$/)]);
    const keys = r.packages.map((p) => p.key);
    expect(keys).toContain('skill:local:.claude/skills:deploy@anreo/site');
    expect(keys).toContain('skill:skills_sh:anthropics/skills:pdf@anreo/site');
    const pdf = r.packages.find((p) => p.name === 'pdf')!;
    expect(pdf).toMatchObject({ scope: 'project', agents: ['codex'], project: { name: 'site' } });
    // deploy in two different projects never loads together.
    expect(r.findings.some((f) => f.kind === 'duplicate')).toBe(false);

    // A user-scope copy loads in every project, so it clashes with each project copy.
    w('.claude/skills/deploy/SKILL.md', skillMd('deploy'));
    const r2 = scan({ home, deviceId: DEVICE, projects: [proj, other] });
    expect(r2.findings.filter((f) => f.kind === 'duplicate')).toHaveLength(1);
  });

  it('finds project-scope Claude plugins and reads their on/off from the project settings', () => {
    const proj = path.join(home, 'work', 'site');
    const cache = path.join(home, '.claude/plugins/cache/m/p/1.0.0');
    w('.claude/plugins/cache/m/p/1.0.0/skills/s/SKILL.md', skillMd('s'));
    w('.claude/plugins/installed_plugins.json', JSON.stringify({
      version: 2,
      plugins: { 'p@m': [{ scope: 'user', installPath: cache }, { scope: 'project', projectPath: proj, installPath: cache }] },
    }));
    w('.claude/settings.json', JSON.stringify({ enabledPlugins: { 'p@m': true } }));
    w('work/site/.claude/settings.json', JSON.stringify({ enabledPlugins: { 'p@m': false } }));
    const r = scan({ home, deviceId: DEVICE }); // discovered without being in Settings
    expect(r.projects.map((p) => p.name)).toEqual(['site']);
    const ps = r.packages.filter((p) => p.name === 'p');
    expect(ps.map((p) => [p.scope, p.enabled])).toEqual([['user', true], ['project', false]]);
  });
});

const fakePkg = (over: Partial<InstalledPackage>): InstalledPackage => ({
  key: 'k', kind: 'skill', name: 'x', sourceKind: 'local', sourceLocator: '~/.claude/skills', originRepo: null, version: null,
  commit: null, description: '', installPath: '', agents: ['claude-code'], enabled: null, readOnly: false, skills: [],
  scope: 'user', project: null, ...over,
});

describe('actions', () => {
  it('offers only what each source supports', () => {
    expect(actionsFor(fakePkg({ readOnly: true }))).toEqual([]);
    expect(actionsFor(fakePkg({ kind: 'plugin', sourceKind: 'claude_marketplace', enabled: true }))).toEqual(['disable', 'update', 'uninstall']);
    expect(actionsFor(fakePkg({ kind: 'plugin', sourceKind: 'codex_marketplace', enabled: false }))).toEqual(['enable', 'uninstall']);
    expect(actionsFor(fakePkg({ sourceKind: 'skills_sh', agents: ['codex'] }))).toEqual(['link_claude', 'update', 'uninstall']);
    expect(actionsFor(fakePkg({}))).toEqual(['delete']);
  });

  it('builds CLI plans with the right scope and an undo', () => {
    const ctx = { home: 'H', codexDir: 'H/.codex', trashDir: 'T' };
    const proj = { key: 'a/b', name: 'b', path: '/w/b' };
    const plugin = fakePkg({ kind: 'plugin', name: 'aw', sourceKind: 'claude_marketplace', sourceLocator: 'anreo', enabled: true, scope: 'project', project: proj });
    const p = planAction(plugin, 'uninstall', ctx);
    expect(p.steps.map(describeStep)).toEqual(['claude plugin uninstall aw@anreo --scope project']);
    expect(p.steps[0]).toMatchObject({ cmd: { cwd: '/w/b' } });
    expect(p.undo!.map(describeStep)).toEqual(['claude plugin install aw@anreo --scope project']);

    const sh = fakePkg({ name: 'pdf', sourceKind: 'skills_sh', sourceLocator: 'anthropics/skills', agents: ['claude-code', 'codex'], skills: [{ name: 'pdf', description: '', relPath: '' }] });
    const rm = planAction(sh, 'uninstall', ctx);
    expect(rm.steps.map(describeStep)).toEqual(['npx -y skills remove pdf -g -y']);
    expect(rm.undo!.map(describeStep)).toEqual(['npx -y skills add anthropics/skills --skill pdf -g -y -a claude-code -a codex']);
    expect(() => planAction(sh, 'enable', ctx)).toThrow();
  });

  it('links a skill for Claude Code and unlinks it on undo', async () => {
    w('.agents/skills/find/SKILL.md', skillMd('find'));
    const pkg = fakePkg({ name: 'find', sourceKind: 'local', sourceLocator: '~/.agents/skills', agents: ['codex'], installPath: path.join(home, '.agents/skills/find') });
    const plan = planAction(pkg, 'link_claude', { home, codexDir: '', trashDir: '' });
    const env = { codexDir: path.join(home, '.codex'), backupDir: path.join(data, 'b') };
    expect((await runPlan(plan, env)).ok).toBe(true);
    expect(fs.readFileSync(path.join(home, '.claude/skills/find/SKILL.md'), 'utf8')).toContain('find');
    expect((await runPlan({ ...plan, steps: plan.undo! }, env)).ok).toBe(true);
    expect(fs.existsSync(path.join(home, '.claude/skills/find'))).toBe(false);
    expect(fs.existsSync(path.join(home, '.agents/skills/find/SKILL.md'))).toBe(true); // the target is untouched
  });
});

describe('Manager', () => {
  const makeManager = () => {
    let last: ScanResult = scan({ home, deviceId: DEVICE });
    const rescan = () => (last = scan({ home, deviceId: DEVICE }));
    return new Manager({ home, dataDir: data, deviceId: DEVICE, state: new LocalFileStateStore(path.join(data, 'state')), current: () => last, rescan });
  };

  it('moves a hand-made skill to the trash, records it, and undoes it', async () => {
    w('.claude/skills/mine/SKILL.md', skillMd('mine'));
    const m = makeManager();
    const r = await m.run({ kind: 'delete', key: 'skill:local:~/.claude/skills:mine' });
    expect(r.ok).toBe(true);
    expect(fs.existsSync(path.join(home, '.claude/skills/mine'))).toBe(false);
    expect(m.history()[0]).toMatchObject({ kind: 'delete', name: 'mine', undoable: true });

    const u = await m.undo(r.entry.id);
    expect(u.ok).toBe(true);
    expect(fs.existsSync(path.join(home, '.claude/skills/mine/SKILL.md'))).toBe(true);
    expect(m.history().map((h) => [h.kind, h.undoable])).toEqual([['undo', false], ['delete', false]]);
    await expect(m.undo(r.entry.id)).rejects.toThrow();
  });

  it('refuses actions a package does not offer, and unknown keys', async () => {
    w('.claude/skills/mine/SKILL.md', skillMd('mine'));
    const m = makeManager();
    await expect(m.run({ kind: 'enable', key: 'skill:local:~/.claude/skills:mine' })).rejects.toThrow();
    await expect(m.run({ kind: 'delete', key: 'nope' })).rejects.toThrow();
  });

  it('flips a Codex plugin in config.toml and backs the file up', async () => {
    w('.codex/config.toml', '# hi\n[plugins."b@m"]\nenabled = true\n');
    w('.codex/plugins/cache/m/b/1.0/.codex-plugin/plugin.json', '{}');
    const m = makeManager();
    const r = await m.run({ kind: 'disable', key: 'plugin:codex_marketplace:m:b' });
    expect(r.ok).toBe(true);
    expect(fs.readFileSync(path.join(home, '.codex/config.toml'), 'utf8')).toBe('# hi\n[plugins."b@m"]\nenabled = false\n');
    expect(fs.readdirSync(path.join(data, 'backups'))).toHaveLength(1);
    await m.undo(r.entry.id);
    expect(fs.readFileSync(path.join(home, '.codex/config.toml'), 'utf8')).toBe('# hi\n[plugins."b@m"]\nenabled = true\n');
  });

  it('dismisses findings in State and can bring them back', () => {
    const m = makeManager();
    m.dismiss('duplicate:1234abcd');
    expect([...m.dismissed()]).toEqual(['duplicate:1234abcd']);
    m.restoreDismissed();
    expect(m.dismissed().size).toBe(0);
    expect(fs.readdirSync(path.join(data, 'state', 'dismissals'))).toHaveLength(2); // tombstoned, not deleted
  });
});

describe('MCP servers', () => {
  const env = () => ({ codexDir: path.join(home, '.codex'), backupDir: path.join(data, 'b') });
  const makeManager = () => {
    let last: ScanResult = scan({ home, deviceId: DEVICE });
    const rescan = () => (last = scan({ home, deviceId: DEVICE }));
    return new Manager({ home, dataDir: data, deviceId: DEVICE, state: new LocalFileStateStore(path.join(data, 'state')), current: () => last, rescan });
  };
  const CONFIG = [
    'model = "x"',
    '',
    '[mcp_servers.docs]',
    'command = "npx"',
    'args = ["-y", "docs-mcp"]',
    '',
    '[mcp_servers.docs.env]',
    'DOCS_KEY = "secret"',
    '',
    '[mcp_servers."other.one"]',
    'url = "https://x.example/mcp"',
    '',
    '[desktop]',
    'theme = "dark"',
    '',
  ].join('\n');

  it('offers removal, and on/off only for Codex', () => {
    expect(actionsFor(fakePkg({ kind: 'mcp', sourceKind: 'codex_config', enabled: true }))).toEqual(['disable', 'remove_mcp']);
    expect(actionsFor(fakePkg({ kind: 'mcp', sourceKind: 'codex_config', enabled: false }))).toEqual(['enable', 'remove_mcp']);
    expect(actionsFor(fakePkg({ kind: 'mcp', sourceKind: 'claude_config', enabled: true }))).toEqual(['remove_mcp']);
    expect(actionsFor(fakePkg({ kind: 'mcp', sourceKind: 'claude_config', name: 'has space' }))).toEqual([]);
  });

  it('removes a Codex server with its sub-tables, keeps the rest byte for byte, and puts it back', () => {
    const r = removeCodexServer(CONFIG, 'docs');
    expect(r.text).toBe(['model = "x"', '', '[mcp_servers."other.one"]', 'url = "https://x.example/mcp"', '', '[desktop]', 'theme = "dark"', ''].join('\n'));
    expect(r.removed).toBe('[mcp_servers.docs]\ncommand = "npx"\nargs = ["-y", "docs-mcp"]\n\n[mcp_servers.docs.env]\nDOCS_KEY = "secret"');
    const back = restoreCodexServer(r.text, 'docs', r.removed);
    expect(parseToml(back)).toEqual(parseToml(CONFIG));
    expect(() => restoreCodexServer(CONFIG, 'docs', r.removed)).toThrow();
    expect(() => removeCodexServer(CONFIG, 'nope')).toThrow();
    // A quoted name with a dot in it is one name, not a sub-table.
    expect(removeCodexServer(CONFIG, 'other.one').removed).toBe('[mcp_servers."other.one"]\nurl = "https://x.example/mcp"');
    // Turning off writes into the table itself, never into its env sub-table.
    expect(setCodexEnabled(CONFIG, 'mcp_servers', 'docs', false)).toContain('[mcp_servers.docs]\nenabled = false\ncommand');
    expect(() => setCodexEnabled(CONFIG, 'mcp_servers', 'nope', false)).toThrow();
  });

  it('turns a Codex server off and removes it, each undoable, through the Manager', async () => {
    w('.codex/config.toml', CONFIG);
    const m = makeManager();
    const key = 'mcp:codex_config:~/.codex/config.toml:docs';
    const off = await m.run({ kind: 'disable', key });
    expect(off.ok).toBe(true);
    expect(parseToml(fs.readFileSync(path.join(home, '.codex/config.toml'), 'utf8'))).toMatchObject({ mcp_servers: { docs: { enabled: false } } });
    await m.undo(off.entry.id);
    expect(fs.readFileSync(path.join(home, '.codex/config.toml'), 'utf8')).toBe(CONFIG.replace('[mcp_servers.docs]\n', '[mcp_servers.docs]\nenabled = true\n'));

    const rm = await m.run({ kind: 'remove_mcp', key });
    expect(rm.ok).toBe(true);
    expect(rm.entry.command).not.toContain('secret');
    expect(fs.readFileSync(path.join(home, '.codex/config.toml'), 'utf8')).not.toContain('docs');
    await m.undo(rm.entry.id);
    expect(parseToml(fs.readFileSync(path.join(home, '.codex/config.toml'), 'utf8'))).toMatchObject({ mcp_servers: { docs: { command: 'npx', env: { DOCS_KEY: 'secret' } } } });
  });

  it('keeps a whole copy of a Claude Code server before `claude mcp remove`, and puts it back on undo', async () => {
    const proj = path.join(home, 'work', 'site');
    fs.mkdirSync(proj, { recursive: true });
    // On Windows, Claude Code may write the folder in another case: the key must still be found.
    const claudeKey = process.platform === 'win32' ? proj.toUpperCase() : proj;
    const entry = { command: 'pg', args: ['--token', 't0p'], env: { DB: 'postgres://u:p@h/db' } };
    w('.claude.json', JSON.stringify({ numStartups: 3, projects: { [claudeKey]: { mcpServers: { db: entry }, other: 1 } } }));
    w('work/site/.mcp.json', JSON.stringify({ mcpServers: { shared: entry } }));
    const r = scan({ home, deviceId: DEVICE, projects: [proj] });
    const ctx = { home, codexDir: '', trashDir: path.join(data, 'trash') };

    const local = planAction(r.packages.find((p) => p.name === 'db')!, 'remove_mcp', ctx);
    expect(local.steps[1]).toMatchObject({ type: 'cli', cmd: { bin: 'claude', args: ['mcp', 'remove', 'db', '--scope', 'local'], cwd: proj } });
    expect(local.steps.map(describeStep).join('\n')).not.toContain('t0p');
    // Run the copy step, then do what the CLI would, then undo.
    expect((await runPlan({ ...local, steps: [local.steps[0]!] }, env())).ok).toBe(true);
    const json = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
    delete json.projects[claudeKey].mcpServers.db;
    fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify(json));
    expect((await runPlan({ ...local, steps: local.undo! }, env())).ok).toBe(true);
    const after = JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8'));
    expect(after.projects[claudeKey]).toEqual({ mcpServers: { db: entry }, other: 1 });
    expect(after.numStartups).toBe(3);

    // A .mcp.json that the CLI deleted with its last server is written again.
    const shared = planAction(r.packages.find((p) => p.name === 'shared')!, 'remove_mcp', ctx);
    expect(shared.steps[1]).toMatchObject({ cmd: { args: ['mcp', 'remove', 'shared', '--scope', 'project'] } });
    expect((await runPlan({ ...shared, steps: [shared.steps[0]!] }, env())).ok).toBe(true);
    fs.rmSync(path.join(proj, '.mcp.json'));
    expect((await runPlan({ ...shared, steps: shared.undo! }, env())).ok).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(proj, '.mcp.json'), 'utf8'))).toEqual({ mcpServers: { shared: entry } });
    // Undo twice: the server is already back, so it refuses rather than overwrite.
    expect((await runPlan({ ...shared, steps: shared.undo! }, env())).ok).toBe(false);
  });
});
