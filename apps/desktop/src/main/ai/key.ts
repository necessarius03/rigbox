import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { safeStorage } from 'electron';
import type { ClaudeKeyState } from '@rigbox/shared';

// The user's own Claude API key (§10 "AI uses the user's own Claude API key"). Kept in main only,
// encrypted with the OS's key store like the GitHub sign-in; the renderer sees whether one is set
// and its last 4 characters. Removing it deletes the file.

export const KEY_FORMAT = /^sk-ant-[A-Za-z0-9_-]{20,300}$/;

export class ClaudeKey {
  private key: string | null = null;
  private keyStore = false;

  constructor(private file: string) {}

  /** Reads the saved key, once, after the app is ready. */
  async init(): Promise<void> {
    try {
      this.keyStore = await safeStorage.isAsyncEncryptionAvailable();
      if (!this.keyStore || !fs.existsSync(this.file)) return;
      const r = await safeStorage.decryptStringAsync(fs.readFileSync(this.file));
      this.key = KEY_FORMAT.test(r.result) ? r.result : null;
      if (this.key && r.shouldReEncrypt) await this.write(this.key);
    } catch {
      this.key = null;
    }
  }

  state(): ClaudeKeyState {
    return { set: !!this.key, last4: this.key ? this.key.slice(-4) : null, saved: this.keyStore };
  }

  /** A client for the Studio, or an error the UI can show. */
  client(): Anthropic {
    if (!this.key) throw new Error('no_key');
    return new Anthropic({ apiKey: this.key });
  }

  /** Checks the key with Anthropic (a model lookup, no tokens) before keeping it. */
  async set(key: string, check: (c: Anthropic) => Promise<unknown> = (c) => c.models.list({ limit: 1 })): Promise<ClaudeKeyState> {
    const k = key.trim();
    if (!KEY_FORMAT.test(k)) throw new Error('key_format');
    try {
      await check(new Anthropic({ apiKey: k, maxRetries: 1, timeout: 20_000 }));
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new Error('key_rejected');
      throw e;
    }
    this.key = k;
    await this.write(k);
    return this.state();
  }

  clear(): ClaudeKeyState {
    this.key = null;
    fs.rmSync(this.file, { force: true });
    return this.state();
  }

  /** Where the OS offers no key store, the key is kept only for this session. */
  private async write(k: string): Promise<void> {
    if (!this.keyStore) return;
    const data = await safeStorage.encryptStringAsync(k);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, data);
    fs.renameSync(`${this.file}.tmp`, this.file);
  }
}
