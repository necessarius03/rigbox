import { afterEach, describe, expect, it } from 'vitest';
import { LanDiscovery, parseBeacon, type NearbyState } from './discovery';

const beacon = { app: 'rigbox', v: 1, id: '01900000-0000-7000-8000-000000000001', name: 'laptop', os: 'win32', version: '0.1.8', port: 5000 };
const buf = (x: unknown) => Buffer.from(JSON.stringify(x));

describe('parseBeacon', () => {
  it('reads a Rigbox beacon', () => {
    expect(parseBeacon(buf(beacon))).toEqual(beacon);
  });
  it('ignores anything else', () => {
    expect(parseBeacon(Buffer.from('not json'))).toBeNull();
    expect(parseBeacon(buf({ ...beacon, app: 'other' }))).toBeNull();
    expect(parseBeacon(buf({ ...beacon, v: 2 }))).toBeNull();
    expect(parseBeacon(buf({ ...beacon, id: 'x' }))).toBeNull();
    expect(parseBeacon(buf({ ...beacon, extra: 1 }))).toBeNull();
    expect(parseBeacon(buf({ ...beacon, name: 'n'.repeat(2000) }))).toBeNull();
  });
});

// Two devices on this machine: each hears the other's broadcast and connects to it. Opt-in, since
// some machines and CI runners do not deliver broadcast to themselves: SKM_LAN=1 npx vitest run discovery
describe.skipIf(!process.env.SKM_LAN)('two devices on one machine', () => {
  const open: LanDiscovery[] = [];
  afterEach(() => open.splice(0).forEach((d) => d.stop()));

  it('find each other and connect', async () => {
    const port = 47000 + Math.floor(Math.random() * 900);
    const last: NearbyState[] = [];
    const make = (n: number) => {
      const d = new LanDiscovery({ id: `01900000-0000-7000-8000-00000000000${n}`, name: `device ${n}`, version: 'test' }, (s) => (last[n] = s), port);
      open.push(d);
      return d;
    };
    await make(1).start();
    await make(2).start();
    const deadline = Date.now() + 10_000;
    const seen = (n: number, other: number) => last[n]?.devices.find((d) => d.name === `device ${other}` && d.reachable === true);
    while (Date.now() < deadline && !(seen(1, 2) && seen(2, 1))) await new Promise((r) => setTimeout(r, 200));
    expect(seen(1, 2)).toBeTruthy();
    expect(seen(2, 1)).toBeTruthy();
    expect(last[1]!.devices.some((d) => d.name === 'device 1')).toBe(false); // not itself
  }, 15_000);
});
