import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { ScanResult } from '@rigbox/shared';
import { IndexDb } from './index-db';
import { loadOrCreateDevice } from './device';

const dirs: string[] = [];
const tmp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-db-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const result: ScanResult = {
  scannedAt: '2026-12-04T00:00:00.000Z',
  deviceId: '01900000-0000-7000-8000-000000000000',
  roots: { claude: 'C:/x/.claude' },
  projects: [{ key: 'anreo/site', name: 'site', path: 'C:/p/site' }],
  packages: [
    {
      key: 'mcp:codex_config:~/.codex/config.toml:docs', kind: 'mcp', name: 'docs', sourceKind: 'codex_config',
      sourceLocator: '~/.codex/config.toml', originRepo: null, version: null, commit: null, description: '',
      installPath: 'C:/x/.codex/config.toml', agents: ['codex'], enabled: true, readOnly: false, skills: [], scope: 'user', project: null,
      mcp: { transport: 'stdio', command: 'npx', args: ['-y', 'docs-mcp'], url: null, envKeys: ['DOCS_TOKEN'] },
    },
    {
      key: 'plugin:codex_marketplace:bundled:browser', kind: 'plugin', name: 'browser', sourceKind: 'codex_marketplace',
      sourceLocator: 'bundled', originRepo: null, version: '1.0', commit: null, description: 'Browser automation with résumé export',
      installPath: 'C:/y', agents: ['codex'], enabled: false, readOnly: false, skills: [], scope: 'user', project: null,
    },
    {
      key: 'skill:skills_sh:leonxlnx/taste-skill:design-taste-frontend', kind: 'skill', name: 'design-taste-frontend',
      sourceKind: 'skills_sh', sourceLocator: 'leonxlnx/taste-skill', originRepo: 'leonxlnx/taste-skill', version: null,
      commit: 'abc', description: 'Builds professional company websites', installPath: 'C:/x', agents: ['claude-code', 'codex'],
      enabled: null, readOnly: false, skills: [{ name: 'design-taste-frontend', description: 'Builds professional company websites', relPath: '' }],
      scope: 'project', project: { key: 'anreo/site', name: 'site', path: 'C:/p/site' },
      update: { via: 'github_tree', repo: 'leonxlnx/taste-skill', path: 'skills/taste-skill', hash: '90f92ba7' },
    },
  ],
  findings: [{ fingerprint: 'duplicate:1234abcd', kind: 'duplicate', severity: 'high', targets: ['a', 'b'], params: { skill: 's' } }],
};

describe('IndexDb', () => {
  it('migrates, saves and loads the same result', () => {
    const file = path.join(tmp(), 'index.db');
    const db = new IndexDb(file);
    expect(db.schemaVersion).toBe(4);
    expect(db.load()).toBeNull();
    db.save(result);
    expect(db.load()).toEqual(result);
    db.save(result); // a second save replaces, never appends
    expect(db.load()!.packages).toHaveLength(3);
    db.close();
    const again = new IndexDb(file); // reopening does not re-run migrations
    expect(again.load()).toEqual(result);
    again.close();
  });

  it('drops a scan saved before update sources existed, so the next start rescans', () => {
    const file = path.join(tmp(), 'index.db');
    const db = new IndexDb(file);
    db.save(result);
    db.close();
    const raw = new DatabaseSync(file);
    raw.exec('ALTER TABLE packages DROP COLUMN update_source; PRAGMA user_version = 2;');
    raw.close();
    const upgraded = new IndexDb(file);
    expect(upgraded.schemaVersion).toBe(4);
    expect(upgraded.load()).toBeNull();
    upgraded.close();
  });

  it('searches names and descriptions, accents ignored', () => {
    const db = new IndexDb(path.join(tmp(), 'index.db'));
    db.save(result);
    expect(db.search('websites')).toEqual(['skill:skills_sh:leonxlnx/taste-skill:design-taste-frontend']);
    expect(db.search('resume')).toEqual(['plugin:codex_marketplace:bundled:browser']);
    expect(db.search('taste')).toHaveLength(1);
    expect(db.search('  ')).toEqual([]);
    db.close();
  });
});

describe('device', () => {
  it('creates an id once and keeps it', () => {
    const d = tmp();
    const a = loadOrCreateDevice(d);
    expect(a.deviceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(loadOrCreateDevice(d).deviceId).toBe(a.deviceId);
  });
});
