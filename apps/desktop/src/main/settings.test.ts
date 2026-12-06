import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { SettingsStore, settingsPatchSchema } from './settings';

describe('SettingsStore', () => {
  it('defaults, and a patch changes only what it names', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-set-'));
    try {
      const s = new SettingsStore(dir);
      expect(s.get()).toEqual({ language: 'vi', theme: 'light', projects: [], autoCheckUpdates: true, studioEngine: 'cli' });
      s.update(settingsPatchSchema.parse({ theme: 'dark' }));
      expect(s.update(settingsPatchSchema.parse({ language: 'en' }))).toEqual({ language: 'en', theme: 'dark', projects: [], autoCheckUpdates: true, studioEngine: 'cli' });
      expect(new SettingsStore(dir).get()).toEqual({ language: 'en', theme: 'dark', projects: [], autoCheckUpdates: true, studioEngine: 'cli' });
      expect(() => settingsPatchSchema.parse({ theme: 'pink' })).toThrow();
      expect(() => settingsPatchSchema.parse({ evil: 1 })).toThrow();
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });
});
