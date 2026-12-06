import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scan } from './index';

let home: string;
const w = (rel: string, content: string) => {
  const p = path.join(home, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
};
const skillMd = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`;
const link = (target: string, at: string) => {
  fs.mkdirSync(path.dirname(path.join(home, at)), { recursive: true });
  fs.symlinkSync(path.join(home, target), path.join(home, at), 'junction');
};
const LONG = 'A description that is long enough to not be flagged as weak.';

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-home-'));
  const cache = path.join(home, '.claude/plugins/cache/taste/taste-skill/2.5.1');
  w('.claude/plugins/installed_plugins.json', JSON.stringify({
    version: 2,
    plugins: { 'taste-skill@taste': [{ scope: 'user', installPath: cache, version: '2.5.1' }] },
  }));
  w('.claude/plugins/known_marketplaces.json', JSON.stringify({
    taste: { source: { source: 'github', repo: 'Leonxlnx/taste-skill' }, installLocation: path.join(home, '.claude/plugins/marketplaces/taste') },
  }));
  w('.claude/plugins/marketplaces/taste/.claude-plugin/marketplace.json', JSON.stringify({
    plugins: [{ name: 'taste-skill', description: 'Taste plugin', source: './', skills: ['./skills/taste-skill'] }],
  }));
  w('.claude/plugins/cache/taste/taste-skill/2.5.1/skills/taste-skill/SKILL.md', skillMd('design-taste-frontend', LONG));
  w('.claude/settings.json', JSON.stringify({ enabledPlugins: { 'taste-skill@taste': true, 'ghost@nowhere': true } }));

  // skills.sh: one linked into ~/.claude/skills, one not.
  w('.agents/skills/design-taste-frontend/SKILL.md', skillMd('design-taste-frontend', LONG));
  w('.agents/skills/find-skills/SKILL.md', skillMd('find-skills', 'short'));
  w('.agents/.skill-lock.json', JSON.stringify({
    skills: {
      'design-taste-frontend': { source: 'Leonxlnx/taste-skill', sourceUrl: 'https://github.com/Leonxlnx/taste-skill.git', commit: 'abc' },
      'find-skills': { source: 'vercel-labs/skills' },
    },
  }));
  link('.agents/skills/design-taste-frontend', '.claude/skills/design-taste-frontend');

  // A broken link, a hand-made skill, a synced skill.
  fs.mkdirSync(path.join(home, '.gone'));
  link('.gone', '.claude/skills/old');
  fs.rmSync(path.join(home, '.gone'), { recursive: true });
  w('.claude/skills/my-own/SKILL.md', skillMd('my-own', 'Too short.'));
  w('.claude/skills/synced/acct/pdf/SKILL.md', skillMd('pdf', 'x'));

  // Codex.
  w('.codex/config.toml', '[plugins."browser@bundled"]\nenabled = true\n');
  w('.codex/plugins/cache/bundled/browser/1.0.0/.codex-plugin/plugin.json', JSON.stringify({ name: 'browser', version: '1.0.0', description: 'Browser' }));
  w('.codex/plugins/cache/bundled/browser/1.10.0/.codex-plugin/plugin.json', JSON.stringify({ name: 'browser', version: '1.10.0', description: 'Browser' }));
  w('.codex/plugins/cache/bundled/pages/2.0.0/.codex-plugin/plugin.json', JSON.stringify({ name: 'pages' }));
  w('.codex/skills/.system/imagegen/SKILL.md', skillMd('imagegen', 'tiny'));
});

afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const DEVICE = '01900000-0000-7000-8000-000000000000';

describe('scan', () => {
  it('finds every package with the right source, agents and state', () => {
    const r = scan({ home, deviceId: DEVICE, now: new Date(0) });
    const by = Object.fromEntries(r.packages.map((p) => [p.key, p]));

    expect(by['plugin:claude_marketplace:taste:taste-skill']).toMatchObject({ enabled: true, originRepo: 'leonxlnx/taste-skill', agents: ['claude-code'] });
    expect(by['plugin:claude_marketplace:taste:taste-skill']!.skills[0]!.name).toBe('design-taste-frontend');
    expect(by['skill:skills_sh:leonxlnx/taste-skill:design-taste-frontend']).toMatchObject({ agents: ['claude-code', 'codex'], commit: 'abc' });
    expect(by['skill:skills_sh:vercel-labs/skills:find-skills']!.agents).toEqual(['codex']);
    expect(by['skill:local:~/.claude/skills:my-own']!.agents).toEqual(['claude-code']);
    expect(by['skill:claude_ai_synced:claude.ai:pdf']!.readOnly).toBe(true);
    expect(by['skill:codex_system:codex:imagegen']).toMatchObject({ readOnly: true, agents: ['codex'] });
    expect(by['plugin:codex_marketplace:bundled:browser']).toMatchObject({ enabled: true, version: '1.10.0' });
    expect(by['plugin:codex_marketplace:bundled:pages']!.enabled).toBe(false);
  });

  it('reports the duplicate, the missing link, the broken link and the orphan', () => {
    const { findings } = scan({ home, deviceId: DEVICE });
    const kinds = findings.map((f) => f.kind);

    const dup = findings.find((f) => f.kind === 'duplicate')!;
    expect(dup.severity).toBe('high');
    expect(dup.params).toMatchObject({ skill: 'design-taste-frontend', origin: 'leonxlnx/taste-skill' });
    expect(dup.targets).toHaveLength(2);

    expect(findings.find((f) => f.kind === 'missing_link')!.targets).toEqual(['skill:skills_sh:vercel-labs/skills:find-skills']);
    expect(findings.find((f) => f.kind === 'broken_link')!.params.name).toBe('old');
    expect(findings.find((f) => f.kind === 'orphan_plugin')!.params.id).toBe('ghost@nowhere');
    // Weak descriptions only for skills the user made (not skills.sh, Codex's own, or synced ones).
    expect(findings.filter((f) => f.kind === 'weak_description').map((f) => f.params.skill)).toEqual(['my-own']);
    expect(kinds).not.toContain('parse_error');
  });

  it('ignores a duplicate whose other copy is turned off', () => {
    w('.claude/settings.json', JSON.stringify({ enabledPlugins: { 'taste-skill@taste': false } }));
    expect(scan({ home, deviceId: DEVICE }).findings.some((f) => f.kind === 'duplicate')).toBe(false);
  });

  it('is deterministic: same files, same result', () => {
    const a = scan({ home, deviceId: DEVICE, now: new Date(0) });
    const b = scan({ home, deviceId: DEVICE, now: new Date(0) });
    expect(b).toEqual(a);
  });

  it('survives a corrupt file and reports it', () => {
    w('.claude/plugins/installed_plugins.json', '{ not json');
    w('.codex/config.toml', 'this is = = not toml');
    const r = scan({ home, deviceId: DEVICE });
    expect(r.findings.filter((f) => f.kind === 'parse_error')).toHaveLength(2);
    expect(r.packages.some((p) => p.kind === 'skill')).toBe(true);
  });

  it('handles an empty home', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-empty-'));
    try {
      expect(scan({ home: empty, deviceId: DEVICE })).toMatchObject({ packages: [], findings: [] });
    } finally {
      fs.rmSync(empty, { recursive: true });
    }
  });

  it('records how to check each package for updates', () => {
    w('.agents/.skill-lock.json', JSON.stringify({
      skills: {
        'design-taste-frontend': {
          source: 'Leonxlnx/taste-skill', sourceType: 'github', sourceUrl: 'https://github.com/Leonxlnx/taste-skill.git',
          commit: 'abc', skillPath: 'skills/taste-skill/SKILL.md', skillFolderHash: '90f92ba7',
        },
        'find-skills': { source: 'vercel-labs/skills' },
      },
    }));
    // The marketplace lists the plugin by a relative path: its version is in that folder's manifest.
    w('.claude/plugins/marketplaces/taste/.claude-plugin/plugin.json', JSON.stringify({ name: 'taste-skill', version: '2.6.0' }));
    const by = Object.fromEntries(scan({ home, deviceId: DEVICE }).packages.map((p) => [p.key, p]));

    expect(by['skill:skills_sh:leonxlnx/taste-skill:design-taste-frontend']!.update).toEqual({
      via: 'github_tree', repo: 'leonxlnx/taste-skill', path: 'skills/taste-skill', hash: '90f92ba7',
    });
    expect(by['skill:skills_sh:vercel-labs/skills:find-skills']!.update).toBeUndefined(); // no folder hash to compare
    expect(by['plugin:claude_marketplace:taste:taste-skill']!.update).toEqual({
      via: 'marketplace', latestVersion: '2.6.0', latestCommit: null, installedCommit: null,
    });
    expect(by['plugin:codex_marketplace:bundled:browser']!.update).toBeUndefined();
  });
});
