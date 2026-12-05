import os from 'node:os';
import { describe, it } from 'vitest';
import { scan } from './index';

// Opt-in: SKM_SMOKE=1 npx vitest run real.smoke — scans this machine's real folders, read-only.
describe.runIf(process.env.SKM_SMOKE === '1')('real machine', () => {
  it('prints a summary', () => {
    const r = scan({ home: os.homedir(), deviceId: '00000000-0000-7000-8000-000000000000' });
    for (const p of r.packages) {
      console.log(`${p.enabled === null ? ' ' : p.enabled ? '●' : '○'} ${p.key.padEnd(62)} ${p.agents.join(',').padEnd(17)} skills=${p.skills.length}`);
    }
    for (const f of r.findings) console.log(`[${f.severity}] ${f.kind} ${JSON.stringify(f.params)}`);
  });
});
