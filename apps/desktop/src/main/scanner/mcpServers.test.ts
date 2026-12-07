import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scan } from './index';
import { maskArgs, maskUrl } from './mcpServers';

let home: string;
let site: string;
const w = (abs: string, content: string) => {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content);
};
const DEVICE = '01900000-0000-7000-8000-000000000000';

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-mcp-'));
  site = path.join(home, 'work', 'site');
  fs.mkdirSync(site, { recursive: true });
  w(path.join(home, '.claude.json'), JSON.stringify({
    numStartups: 12,
    mcpServers: {
      github: { type: 'http', url: 'https://user:pw@api.example.com/mcp/?team=web&token=abc123' },
      files: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '--api-key', 'hunter2', 'C:/work'], env: { HOME_DIR: 'x', API_TOKEN: 'y' } },
    },
    projects: {
      [site]: {
        mcpServers: { db: { command: 'pg-mcp' }, paused: { command: 'p' } },
        disabledMcpServers: ['paused'],
        enabledMcpjsonServers: ['approved'],
        disabledMcpjsonServers: ['refused'],
      },
      [path.join(home, 'gone')]: { mcpServers: { ghost: { command: 'x' } } },
    },
  }));
  w(path.join(site, '.mcp.json'), JSON.stringify({
    mcpServers: { approved: { command: 'a' }, refused: { command: 'b' }, fresh: { type: 'sse', url: 'https://sse.example.com/events' } },
  }));
  w(path.join(home, '.codex', 'config.toml'), [
    '[mcp_servers.docs]',
    'command = "npx"',
    'args = ["-y", "docs-mcp", "--token=s3cret"]',
    'env = { DOCS_KEY = "k" }',
    '',
    '[mcp_servers.remote]',
    'url = "https://remote.example.com/mcp"',
    'enabled = false',
    '',
  ].join('\n'));
  w(path.join(site, '.codex', 'config.toml'), '[mcp_servers.local-tools]\ncommand = "tools"\n');
});

afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe('MCP servers', () => {
  it('lists the servers each agent declares, with scope, file and on/off', () => {
    const r = scan({ home, deviceId: DEVICE });
    const mcp = r.packages.filter((p) => p.kind === 'mcp');
    const by = Object.fromEntries(mcp.map((p) => [`${p.sourceLocator}|${p.project?.name ?? ''}|${p.name}`, p]));

    // The project that only ~/.claude.json knows about shows up as a project; a folder that is gone does not.
    expect(r.projects.map((p) => p.name)).toEqual(['site']);
    expect(Object.keys(by).sort()).toEqual([
      '.codex/config.toml|site|local-tools',
      '.mcp.json|site|approved',
      '.mcp.json|site|fresh',
      '.mcp.json|site|refused',
      '~/.claude.json|site|db',
      '~/.claude.json|site|paused',
      '~/.claude.json||files',
      '~/.claude.json||github',
      '~/.codex/config.toml||docs',
      '~/.codex/config.toml||remote',
    ]);

    expect(by['~/.claude.json||files']).toMatchObject({
      agents: ['claude-code'], scope: 'user', project: null, readOnly: false, enabled: true, sourceKind: 'claude_config',
      installPath: path.join(home, '.claude.json'),
      mcp: { transport: 'stdio', command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '--api-key', '***', 'C:/work'], url: null, envKeys: ['API_TOKEN', 'HOME_DIR'] },
    });
    expect(by['~/.claude.json||github']!.mcp).toEqual({ transport: 'http', command: null, args: [], url: 'https://api.example.com/mcp/?team=web&token=***', envKeys: [] });
    expect(by['~/.claude.json|site|db']).toMatchObject({ scope: 'local', enabled: true });
    expect(by['~/.claude.json|site|paused']!.enabled).toBe(false);
    // .mcp.json: approved, refused, or not asked yet.
    expect(by['.mcp.json|site|approved']).toMatchObject({ scope: 'project', enabled: true, installPath: path.join(site, '.mcp.json') });
    expect(by['.mcp.json|site|refused']!.enabled).toBe(false);
    expect(by['.mcp.json|site|fresh']).toMatchObject({ enabled: null, mcp: { transport: 'sse', url: 'https://sse.example.com/events' } });

    expect(by['~/.codex/config.toml||docs']).toMatchObject({
      agents: ['codex'], sourceKind: 'codex_config', enabled: true,
      mcp: { transport: 'stdio', command: 'npx', args: ['-y', 'docs-mcp', '--token=***'], envKeys: ['DOCS_KEY'] },
    });
    expect(by['~/.codex/config.toml||remote']).toMatchObject({ enabled: false, mcp: { transport: 'http', url: 'https://remote.example.com/mcp' } });
    expect(by['.codex/config.toml|site|local-tools']).toMatchObject({ scope: 'project', agents: ['codex'] });

    // Same name in two places is two entries, each with its own key.
    expect(new Set(mcp.map((p) => p.key)).size).toBe(mcp.length);
    // Nothing secret is kept anywhere in the result.
    const text = JSON.stringify(r);
    for (const secret of ['hunter2', 'abc123', 's3cret', 'user:pw']) expect(text).not.toContain(secret);
  });

  it('reports a broken .mcp.json and keeps going', () => {
    w(path.join(site, '.mcp.json'), '{ not json');
    const r = scan({ home, deviceId: DEVICE });
    expect(r.findings.some((f) => f.kind === 'parse_error' && f.params.path === path.join(site, '.mcp.json'))).toBe(true);
    expect(r.packages.some((p) => p.name === 'docs')).toBe(true);
  });
});

describe('masking', () => {
  it('masks secret-looking arguments', () => {
    expect(maskArgs(['--port', '8080', '--auth-token', 'x', 'API_KEY=y', 'ghp_abcdef', '--verbose', 'plain'])).toEqual([
      '--port', '8080', '--auth-token', '***', 'API_KEY=***', '***', '--verbose', 'plain',
    ]);
  });
  it('masks credentials and secret parameters in a URL', () => {
    expect(maskUrl('https://a:b@h.example/p?key=1&q=2')).toBe('https://h.example/p?key=***&q=2');
    expect(maskUrl('not a url?token=1')).toBe('not a url?…');
  });
});
