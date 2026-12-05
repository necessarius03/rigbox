import fs from 'node:fs';
import path from 'node:path';

/** What the app keeps in its data folder. Chromium's own caches are left behind; the index is rebuilt. */
const KEEP = ['device.json', 'settings.json', 'history.json', 'state', 'backups', 'trash'];

/**
 * The app used to be called Skill Manager and kept its data in another folder. On the first start
 * under the new name, copy what matters across, so settings, history and the device id carry over.
 * The old folder stays as it was: undo steps in the history still point at its trash and backups.
 * Returns the names copied.
 */
export function migrateDataDir(oldDir: string, newDir: string): string[] {
  if (fs.existsSync(path.join(newDir, 'settings.json')) || fs.existsSync(path.join(newDir, 'device.json'))) return [];
  if (!fs.existsSync(oldDir)) return [];
  const copied: string[] = [];
  fs.mkdirSync(newDir, { recursive: true });
  for (const name of KEEP) {
    const from = path.join(oldDir, name);
    if (!fs.existsSync(from)) continue;
    fs.cpSync(from, path.join(newDir, name), { recursive: true, errorOnExist: false, force: false });
    copied.push(name);
  }
  return copied;
}
