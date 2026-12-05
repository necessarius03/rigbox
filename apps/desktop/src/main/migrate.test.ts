import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrateDataDir } from './migrate';

let root: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-migrate-'));
});
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

const put = (rel: string, text: string) => {
  const p = path.join(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};

describe('migrateDataDir', () => {
  it('copies settings, history, device id and undo data, not caches, and leaves the old folder', () => {
    put('old/settings.json', '{"language":"vi"}');
    put('old/device.json', '{"deviceId":"abc"}');
    put('old/history.json', '[]');
    put('old/trash/x/SKILL.md', 'hi');
    put('old/GPUCache/data', 'cache');
    put('old/index.db', 'db');
    const copied = migrateDataDir(path.join(root, 'old'), path.join(root, 'new'));
    expect(copied.sort()).toEqual(['device.json', 'history.json', 'settings.json', 'trash']);
    expect(fs.readFileSync(path.join(root, 'new/device.json'), 'utf8')).toBe('{"deviceId":"abc"}');
    expect(fs.existsSync(path.join(root, 'new/trash/x/SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'new/GPUCache'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'new/index.db'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'old/settings.json'))).toBe(true);
  });

  it('does nothing once the new folder has its own data, or when there is no old folder', () => {
    put('old/settings.json', '{"language":"vi"}');
    put('new/settings.json', '{"language":"en"}');
    expect(migrateDataDir(path.join(root, 'old'), path.join(root, 'new'))).toEqual([]);
    expect(fs.readFileSync(path.join(root, 'new/settings.json'), 'utf8')).toBe('{"language":"en"}');
    expect(migrateDataDir(path.join(root, 'none'), path.join(root, 'other'))).toEqual([]);
  });
});
