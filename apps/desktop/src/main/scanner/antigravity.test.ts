import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { actionsFor } from '@rigbox/shared';
import { scan } from './index';

let home: string;
const w = (rel: string, content: string) => {
  const p = path.join(home, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
};
const skillMd = (name: string) => `---\nname: ${name}\ndescription: A description that is long enough to not be flagged as weak.\n---\n`;
const link = (target: string, at: string) => {
  fs.mkdirSync(path.dirname(path.join(home, at)), { recursive: true });
  fs.symlinkSync(path.join(home, target), path.join(home, at), 'junction');
};
const run = () => scan({ home, deviceId: '00000000-0000-4000-8000-000000000000', now: new Date('2026-01-01T00:00:00Z') });
const byName = (name: string) => run().packages.filter((p) => p.name === name);

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-agy-'));
  // skills.sh: one skill linked for Antigravity, one for Claude Code only.
  w('.agents/skills/stageshow/SKILL.md', skillMd('stageshow'));
  w('.agents/skills/find-skills/SKILL.md', skillMd('find-skills'));
  link('.agents/skills/stageshow', '.gemini/config/skills/stageshow');
  link('.agents/skills/find-skills', '.claude/skills/find-skills');
  // Antigravity's own: a skill of its own, a built-in one, plugins and an empty mcp_config.json.
  w('.gemini/config/skills/agy-own/SKILL.md', skillMd('agy-own'));
  w('.gemini/antigravity/builtin/skills/swarm/SKILL.md', skillMd('swarm'));
  w('.gemini/config/mcp_config.json', '');
  w('.gemini/config/plugins/chrome-devtools-plugin/plugin.json', JSON.stringify({ name: 'chrome-devtools-plugin', version: '1.0.0', description: 'DevTools' }));
  w('.gemini/config/plugins/chrome-devtools-plugin/skills/debug/SKILL.md', skillMd('debug'));
  w('.gemini/config/plugins/genomics/plugin.json', JSON.stringify({ name: 'genomics', version: '0.2.0' }));
  w('.gemini/config/plugins/off/plugin.json', JSON.stringify({ name: 'off' }));
  w('.gemini/config/plugins/not-a-plugin/readme.txt', 'x');
  w('.gemini/config/config.json', JSON.stringify({
    plugins: {
      'chrome-devtools-plugin': { enabled: true, installedFrom: { marketplace: 'antigravity-plugins-official', id: 'x', version: '1.0.0' } },
      genomics: { installedFrom: { marketplace: 'antigravity-plugins-official' } },
      off: { enabled: false },
    },
  }));
});

afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe('Antigravity', () => {
  it('sees a skills.sh skill only when it is linked into ~/.gemini/config/skills', () => {
    expect(byName('stageshow')).toHaveLength(1);
    expect(byName('stageshow')[0]!.agents).toEqual(['codex', 'antigravity']);
    expect(byName('find-skills')[0]!.agents).toEqual(['claude-code', 'codex']);
  });

  it('lists its own skills, built-in skills and plugins with on/off', () => {
    const own = byName('agy-own')[0]!;
    expect(own).toMatchObject({ sourceKind: 'local', sourceLocator: '~/.gemini/config/skills', agents: ['antigravity'], readOnly: false });
    expect(byName('swarm')[0]).toMatchObject({ sourceKind: 'antigravity_builtin', agents: ['antigravity'], readOnly: true });

    const plugins = run().packages.filter((p) => p.sourceKind === 'antigravity_plugin');
    expect(plugins.map((p) => [p.name, p.enabled, p.sourceLocator])).toEqual([
      ['chrome-devtools-plugin', true, 'antigravity-plugins-official'],
      ['genomics', true, 'antigravity-plugins-official'],
      ['off', false, 'local'],
    ]);
    expect(plugins[0]!.skills.map((s) => s.name)).toEqual(['debug']);
    expect(plugins.map(actionsFor)).toEqual([['disable', 'uninstall'], ['disable', 'uninstall'], ['enable', 'uninstall']]);
    expect(actionsFor(own)).toEqual(['delete']);
  });

  it('reads MCP servers, treats an empty mcp_config.json as none and reports nothing for it', () => {
    expect(run().packages.filter((p) => p.kind === 'mcp')).toEqual([]);
    expect(run().findings.filter((f) => f.kind === 'parse_error')).toEqual([]);

    w('.gemini/config/mcp_config.json', JSON.stringify({
      mcpServers: {
        sqlite: { command: 'node', args: ['server.js', '--token', 'secret'], env: { DB: '/x' } },
        remote: { serverUrl: 'https://api.example.com/mcp?key=abc', disabled: true },
      },
    }));
    const mcp = run().packages.filter((p) => p.kind === 'mcp');
    expect(mcp.map((p) => [p.name, p.sourceKind, p.agents, p.scope, p.enabled])).toEqual([
      ['remote', 'antigravity_config', ['antigravity'], 'user', false],
      ['sqlite', 'antigravity_config', ['antigravity'], 'user', true],
    ]);
    expect(mcp[0]!.mcp).toMatchObject({ transport: 'http', url: 'https://api.example.com/mcp?key=***' });
    expect(mcp.map(actionsFor)).toEqual([['enable', 'remove_mcp'], ['disable', 'remove_mcp']]);
    expect(mcp[1]!.mcp).toMatchObject({ transport: 'stdio', command: 'node', args: ['server.js', '--token', '***'], envKeys: ['DB'] });
  });

  it('finds the app\'s projects and reads their .agents folder', () => {
    const proj = path.join(home, 'work', 'app');
    w('work/app/.agents/skills/lint/SKILL.md', skillMd('lint'));
    w('work/app/.agents/mcp_config.json', JSON.stringify({ mcpServers: { db: { command: 'db-mcp' } } }));
    w('.gemini/config/projects/p1.json', JSON.stringify({
      id: 'p1',
      projectResources: { resources: [{ gitFolder: { folderUri: pathToFileURL(proj).href } }, { gitFolder: { folderUri: pathToFileURL(path.join(home, 'gone')).href } }] },
    }));
    const r = run();
    expect(r.projects.map((p) => p.name)).toEqual(['app']);
    expect(r.packages.find((p) => p.name === 'lint')).toMatchObject({ agents: ['codex', 'antigravity'], scope: 'project' });
    expect(r.packages.find((p) => p.name === 'db')).toMatchObject({ sourceKind: 'antigravity_config', scope: 'project', sourceLocator: '.agents/mcp_config.json' });
  });

  it('leaves Antigravity out entirely when it is not installed', () => {
    fs.rmSync(path.join(home, '.gemini'), { recursive: true, force: true });
    const r = run();
    expect(r.packages.some((p) => p.agents.includes('antigravity'))).toBe(false);
    expect(byName('stageshow')[0]!.agents).toEqual(['codex']);
  });

  it('reports a broken link in ~/.gemini/config/skills', () => {
    fs.mkdirSync(path.join(home, '.gone'));
    link('.gone', '.gemini/config/skills/old');
    fs.rmSync(path.join(home, '.gone'), { recursive: true });
    expect(run().findings.filter((f) => f.kind === 'broken_link').map((f) => f.params.name)).toEqual(['old']);
  });
});
