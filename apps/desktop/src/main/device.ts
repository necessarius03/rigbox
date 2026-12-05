import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { uuidv7 } from '@rigbox/shared';

export interface DeviceInfo {
  deviceId: string;
  name: string;
  createdAt: string;
}

/** One id per install, made once and kept in userData/device.json (§3.2). */
export function loadOrCreateDevice(dataDir: string): DeviceInfo {
  const file = path.join(dataDir, 'device.json');
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8')) as DeviceInfo;
    if (typeof d.deviceId === 'string' && d.deviceId.length === 36) return d;
  } catch {
    /* first run, or unreadable: make a new one */
  }
  const d: DeviceInfo = { deviceId: uuidv7(), name: os.hostname(), createdAt: new Date().toISOString() };
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(d, null, 2));
  return d;
}
