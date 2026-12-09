import dgram from 'node:dgram';
import http from 'node:http';
import os from 'node:os';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';

// Nearby devices, a first test of sync over the local network (SPEC phase 2): while the user scans,
// Rigbox says "I am here" on the network every few seconds and lists the others it hears. Nothing
// is synced yet. Each device also answers one HTTP path, so a device that is heard can be checked
// for a direct connection too: a firewall often lets the broadcast in but not the connection.

/** The UDP port every Rigbox listens on and announces to. */
export const LAN_PORT = 47913;
/** A multicast group of our own (organisation-local scope), next to plain broadcast: some networks pass one and not the other. */
const GROUP = '239.255.71.13';
const EVERY_MS = 3000;
/** A device not heard for this long is gone. */
const GONE_MS = 12_000;
/** How often a device that connects is checked again, so its response time stays current. */
const RECHECK_MS = 6000;
const HELLO = '/rigbox/hello';
/** A scan stops by itself after this long: nothing announces on the network unless the user is looking. */
export const SCAN_MS = 60_000;

const beaconSchema = z
  .object({
    app: z.literal('rigbox'),
    v: z.literal(1),
    id: z.string().regex(/^[0-9a-f-]{36}$/),
    name: z.string().min(1).max(64),
    os: z.enum(['win32', 'darwin', 'linux', 'other']),
    version: z.string().max(32),
    port: z.number().int().min(1).max(65535),
  })
  .strict();
export type Beacon = z.infer<typeof beaconSchema>;

/** A beacon from the network, or null for anything else: another app on the port, a broken or oversized packet. */
export function parseBeacon(buf: Buffer): Beacon | null {
  if (buf.length > 1024) return null;
  try {
    const r = beaconSchema.safeParse(JSON.parse(buf.toString('utf8')));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

export interface NearbyDevice {
  id: string;
  name: string;
  os: Beacon['os'];
  version: string;
  address: string;
  /** null while the check runs; false when the beacon arrives but a direct connection does not. */
  reachable: boolean | null;
  /** How long the last direct check took to answer, in ms; null until one has answered. */
  ms: number | null;
  lastSeen: number;
}

export interface NearbyState {
  on: boolean;
  /** When the scan stops by itself (ms since epoch), or null when it is not running. */
  until: number | null;
  /** Why it is not running, when it was turned on and could not start (the port is taken, no network). */
  error: string | null;
  devices: NearbyDevice[];
}

/** The broadcast address of each IPv4 network this machine is on, e.g. 192.168.1.255. */
export function broadcastAddresses(): string[] {
  const out = new Set<string>();
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal || !a.netmask) continue;
      const ip = a.address.split('.').map(Number);
      const mask = a.netmask.split('.').map(Number);
      out.add(ip.map((b, i) => (b | (~mask[i]! & 255)) & 255).join('.'));
    }
  }
  return [...out];
}

export class LanDiscovery {
  private sock: dgram.Socket | null = null;
  private server: http.Server | null = null;
  private timer: NodeJS.Timeout | null = null;
  private port = 0;
  private devices = new Map<string, NearbyDevice>();
  private error: string | null = null;
  private until: number | null = null;
  private ends: NodeJS.Timeout | null = null;
  private checked = new Map<string, number>();

  constructor(
    private me: { id: string; name: string; version: string },
    private onChange: (s: NearbyState) => void,
    private udpPort = LAN_PORT,
  ) {}

  state(): NearbyState {
    return { on: this.sock !== null, until: this.until, error: this.error, devices: [...this.devices.values()].sort((a, b) => a.name.localeCompare(b.name)) };
  }

  /** Scan for `ms`, then stop by itself. Scanning again while it runs starts the time over. */
  async scan(ms = SCAN_MS): Promise<NearbyState> {
    const s = await this.start();
    if (!s.on) return s;
    if (this.ends) clearTimeout(this.ends);
    this.until = Date.now() + ms;
    this.ends = setTimeout(() => this.stop(), ms);
    this.emit();
    return this.state();
  }

  async start(): Promise<NearbyState> {
    if (this.sock) return this.state();
    this.error = null;
    this.devices.clear();
    this.checked.clear();
    try {
      this.port = await this.listenHello();
      this.sock = await this.listenUdp();
    } catch (e) {
      this.stop();
      this.error = (e as Error).message;
      this.emit();
      return this.state();
    }
    this.announce();
    this.timer = setInterval(() => {
      this.announce();
      this.expire();
    }, EVERY_MS);
    this.emit();
    return this.state();
  }

  stop(): NearbyState {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.ends) clearTimeout(this.ends);
    this.ends = null;
    this.until = null;
    this.sock?.close();
    this.sock = null;
    this.server?.close();
    this.server = null;
    // The devices found stay listed after a scan ends, until the next one starts.
    this.emit();
    return this.state();
  }

  private emit() {
    this.onChange(this.state());
  }

  /** The one HTTP path: who this device is. Answers nothing else. */
  private listenHello(): Promise<number> {
    return new Promise((ok, no) => {
      const server = http.createServer((req, res) => {
        if (req.method !== 'GET' || req.url !== HELLO) {
          res.writeHead(404).end();
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ app: 'rigbox', id: this.me.id }));
      });
      server.once('error', no);
      server.listen(0, '0.0.0.0', () => {
        this.server = server;
        ok((server.address() as AddressInfo).port);
      });
    });
  }

  private listenUdp(): Promise<dgram.Socket> {
    return new Promise((ok, no) => {
      // reuseAddr: a second Rigbox on the same machine (or another app) can share the port.
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.once('error', no);
      sock.on('message', (msg, rinfo) => this.heard(msg, rinfo.address));
      sock.bind(this.udpPort, () => {
        sock.setBroadcast(true);
        sock.setMulticastTTL(1); // never past the local network
        try {
          sock.addMembership(GROUP);
        } catch {
          /* no multicast on this network: broadcast still works */
        }
        sock.removeAllListeners('error');
        sock.on('error', (e) => {
          this.error = e.message;
          this.emit();
        });
        ok(sock);
      });
    });
  }

  private announce() {
    if (!this.sock) return;
    const platform = process.platform === 'win32' || process.platform === 'darwin' || process.platform === 'linux' ? process.platform : 'other';
    const beacon: Beacon = { app: 'rigbox', v: 1, id: this.me.id, name: this.me.name.slice(0, 64), os: platform, version: this.me.version, port: this.port };
    const buf = Buffer.from(JSON.stringify(beacon));
    for (const to of [...broadcastAddresses(), '255.255.255.255', GROUP]) {
      this.sock.send(buf, this.udpPort, to, () => {
        /* an unreachable network is not an error worth showing */
      });
    }
  }

  private heard(msg: Buffer, address: string) {
    const b = parseBeacon(msg);
    if (!b || b.id === this.me.id) return;
    const known = this.devices.get(b.id);
    // A device on several networks (Wi-Fi and a virtual adapter) is heard on each: keep an address that connects.
    const moved = !known || (known.address !== address && known.reachable !== true);
    this.devices.set(b.id, {
      id: b.id,
      name: b.name,
      os: b.os,
      version: b.version,
      address: moved ? address : known.address,
      reachable: moved ? null : known.reachable,
      ms: moved ? null : known.ms,
      lastSeen: Date.now(),
    });
    if (moved) this.emit();
    if (moved || Date.now() - (this.checked.get(b.id) ?? 0) > RECHECK_MS) void this.check(b.id, address, b.port);
  }

  /** Can this device open a connection to the other one, as sync will need? */
  private async check(id: string, address: string, port: number) {
    this.checked.set(id, Date.now());
    let ok = false;
    const t0 = performance.now();
    try {
      const res = await fetch(`http://${address}:${port}${HELLO}`, { signal: AbortSignal.timeout(2500) });
      const body = (await res.json()) as { app?: string; id?: string };
      ok = res.ok && body.app === 'rigbox' && body.id === id;
    } catch {
      ok = false;
    }
    const ms = Math.max(1, Math.round(performance.now() - t0));
    const d = this.devices.get(id);
    if (d && d.address === address) {
      const changed = d.reachable !== ok || (ok && d.ms !== ms);
      d.reachable = ok;
      d.ms = ok ? ms : null;
      if (changed) this.emit();
    }
  }

  private expire() {
    const now = Date.now();
    let changed = false;
    for (const [id, d] of this.devices) {
      if (now - d.lastSeen > GONE_MS) {
        this.devices.delete(id);
        this.checked.delete(id);
        changed = true;
      }
    }
    if (changed) this.emit();
  }
}
