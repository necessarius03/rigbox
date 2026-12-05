import fs from 'node:fs';
import path from 'node:path';
import { safeStorage, shell } from 'electron';
import type { GithubAccount } from '@rigbox/shared';
import { GITHUB_APP } from './app';

// Rigbox's own sign-in to GitHub, as the "Rigbox" GitHub App, with the device flow: the user types
// a short code on github.com, GitHub shows exactly what the app may do, and Rigbox gets a token that
// reaches only the repositories the user picked for it. No client secret ships with the app; the
// token expires after 8 hours and is renewed with a single-use refresh token. Both are kept
// encrypted with the OS's key store (safeStorage), and Sign out deletes them.

const LOGIN = 'https://github.com/login';
export const API = 'https://api.github.com';
/** Where GitHub tells the user to type the code; the only page sign-in ever opens. */
const DEVICE_PAGE = 'https://github.com/login/device';

interface Token {
  access: string;
  /** ms since epoch; null for a token that does not expire. */
  expiresAt: number | null;
  refresh: string | null;
  login: string;
}

interface DeviceCode {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

interface TokenReply {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  error?: string;
  error_description?: string;
  interval?: number;
}

const form = async (url: string, params: Record<string, string>): Promise<unknown> => {
  const res = await fetch(`${url}?${new URLSearchParams(params)}`, { method: 'POST', headers: { Accept: 'application/json', 'User-Agent': 'Rigbox' } });
  if (!res.ok) throw new Error(`GitHub: ${res.status} ${res.statusText}`);
  return res.json();
};

export class GithubAuth {
  private token: Token | null = null;
  /** Whether the OS key store can keep the token between runs. */
  private keyStore = false;
  private flow: { code: string; until: number; cancelled: boolean } | null = null;
  private error: string | null = null;
  private refreshing: Promise<Token | null> | null = null;

  constructor(
    private file: string,
    private onChange: (a: GithubAccount) => void,
  ) {}

  /** Reads the saved sign-in, once, after the app is ready. */
  async init(): Promise<void> {
    try {
      this.keyStore = await safeStorage.isAsyncEncryptionAvailable();
      if (!this.keyStore || !fs.existsSync(this.file)) return;
      const r = await safeStorage.decryptStringAsync(fs.readFileSync(this.file));
      this.token = JSON.parse(r.result) as Token;
      if (r.shouldReEncrypt) await this.save(this.token);
    } catch {
      this.token = null;
    }
  }

  /** Kept encrypted on disk; where the OS offers no key store, only for this session. */
  private async save(t: Token | null): Promise<void> {
    this.token = t;
    if (!t) {
      fs.rmSync(this.file, { force: true });
      return;
    }
    if (!this.keyStore) return;
    const data = await safeStorage.encryptStringAsync(JSON.stringify(t));
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, data);
    fs.renameSync(`${this.file}.tmp`, this.file);
  }

  account(): GithubAccount {
    if (!GITHUB_APP.clientId) return { status: 'no_app', login: null, userCode: null, error: null, slug: GITHUB_APP.slug };
    if (this.flow) return { status: 'signing_in', login: null, userCode: this.flow.code, error: null, slug: GITHUB_APP.slug };
    const t = this.token;
    return { status: t ? 'signed_in' : 'signed_out', login: t?.login ?? null, userCode: null, error: this.error, slug: GITHUB_APP.slug };
  }

  private changed(): void {
    this.onChange(this.account());
  }

  /** Starts the device flow: shows the code, opens github.com/login/device, waits for the user. */
  async signIn(): Promise<GithubAccount> {
    if (!GITHUB_APP.clientId) throw new Error('Rigbox was built without a GitHub App');
    if (this.flow) return this.account();
    this.error = null;
    const d = (await form(`${LOGIN}/device/code`, { client_id: GITHUB_APP.clientId })) as DeviceCode & TokenReply;
    if (!d.device_code || !d.user_code) throw new Error(d.error_description ?? d.error ?? 'GitHub did not give a code');
    const flow = { code: d.user_code, until: Date.now() + d.expires_in * 1000, cancelled: false };
    this.flow = flow;
    this.changed();
    void shell.openExternal(DEVICE_PAGE);
    void this.poll(d.device_code, Math.max(5, d.interval), flow);
    return this.account();
  }

  cancel(): void {
    if (this.flow) this.flow.cancelled = true;
    this.flow = null;
    this.changed();
  }

  private async poll(deviceCode: string, interval: number, flow: NonNullable<GithubAuth['flow']>): Promise<void> {
    const wait = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
    try {
      while (!flow.cancelled && Date.now() < flow.until) {
        await wait(interval);
        if (flow.cancelled) return;
        const r = (await form(`${LOGIN}/oauth/access_token`, {
          client_id: GITHUB_APP.clientId,
          device_code: deviceCode,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        })) as TokenReply;
        if (r.error === 'authorization_pending') continue;
        if (r.error === 'slow_down') {
          interval = Math.max(interval + 5, r.interval ?? 0);
          continue;
        }
        if (r.error || !r.access_token) {
          this.error = r.error === 'access_denied' ? 'denied' : r.error === 'expired_token' || r.error === 'token_expired' ? 'expired' : (r.error_description ?? r.error ?? 'failed');
          break;
        }
        const login = await this.whoIs(r.access_token);
        await this.save(this.fromReply(r, login));
        break;
      }
      if (!flow.cancelled && !this.token && !this.error) this.error = 'expired';
    } catch (e) {
      this.error = (e as Error).message;
    } finally {
      if (this.flow === flow) this.flow = null;
      if (!flow.cancelled) this.changed();
    }
  }

  private fromReply(r: TokenReply, login: string): Token {
    return { access: r.access_token!, expiresAt: r.expires_in ? Date.now() + r.expires_in * 1000 : null, refresh: r.refresh_token ?? null, login };
  }

  private async whoIs(access: string): Promise<string> {
    const res = await fetch(`${API}/user`, { headers: this.headers(access) });
    if (!res.ok) throw new Error(`GitHub: ${res.status}`);
    const u = (await res.json()) as { login?: string };
    if (!u.login) throw new Error('GitHub did not say who you are');
    return u.login;
  }

  /** Forgets the token on this machine. Revoking the app's access is on github.com (Settings → Applications). */
  async signOut(): Promise<GithubAccount> {
    this.cancel();
    this.error = null;
    await this.save(null);
    this.changed();
    return this.account();
  }

  headers(access: string): Record<string, string> {
    return { Authorization: `Bearer ${access}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'Rigbox' };
  }

  /** A token good for the next few minutes, renewed if needed; null when signed out. */
  async access(): Promise<string | null> {
    const t = this.token;
    if (!t) return null;
    if (t.expiresAt === null || t.expiresAt - Date.now() > 5 * 60_000) return t.access;
    if (!t.refresh) return null;
    // A refresh token works once: one renewal at a time.
    this.refreshing ??= (async () => {
      try {
        const r = (await form(`${LOGIN}/oauth/access_token`, { client_id: GITHUB_APP.clientId, grant_type: 'refresh_token', refresh_token: t.refresh! })) as TokenReply;
        if (!r.access_token) {
          this.error = 'expired';
          await this.save(null);
          this.changed();
          return null;
        }
        const next = this.fromReply(r, t.login);
        await this.save(next);
        return next;
      } finally {
        this.refreshing = null;
      }
    })();
    return (await this.refreshing)?.access ?? null;
  }

  /** A GitHub API call as the signed-in user. A rejected token signs out. */
  async api<T>(method: string, route: string, body?: unknown): Promise<{ status: number; data: T }> {
    const access = await this.access();
    if (!access) throw new Error('not signed in to GitHub');
    const res = await fetch(`${API}${route}`, {
      method,
      headers: { ...this.headers(access), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (res.status === 401) {
      this.error = 'expired';
      await this.save(null);
      this.changed();
      throw new Error('GitHub no longer accepts the sign-in; sign in again');
    }
    const text = await res.text();
    const data = (text ? JSON.parse(text) : null) as T;
    return { status: res.status, data };
  }
}
