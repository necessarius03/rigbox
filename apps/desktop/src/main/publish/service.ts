import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import {
  READ_ONLY_SOURCES,
  REPO_NAME,
  type FileContent,
  type InstalledPackage,
  type PublishCheck,
  type PublishPreview,
  type PublishResult,
  type PublishTarget,
} from '@rigbox/shared';
import { cleanOutput, resolveBin, runCli } from '../cli';
import { MAX_TEXT } from '../explore/catalog';
import { asText } from '../explore/riskScan';
import { checkSkill } from './check';
import { generatedFiles, installCommand, marketplaceCommands, type RepoInfo } from './generate';
import { zip } from './zip';

// Publishing to GitHub (§6.5): the skill is copied into a fresh clone (or a new repo) under
// skills/<name>, committed and pushed with the user's own `gh` sign-in. Nothing is pushed
// without the review screen, and nothing but the checked files leaves the machine.

/** Only skills the user made: the ones Rigbox found as plain folders, not installed from anywhere. */
export const isOwnSkill = (p: InstalledPackage) => p.kind === 'skill' && p.sourceKind === 'local' && !p.readOnly && !READ_ONLY_SOURCES.has(p.sourceKind);

export const publishTargetSchema = z.object({ repo: z.string().regex(REPO_NAME), marketplace: z.boolean() }).strict();

interface Remembered {
  repo: string;
  owner: string;
  marketplace: boolean;
  at: string;
}

interface Run {
  ok: boolean;
  output: string;
}

/**
 * git and gh run without a shell, so arguments are passed as they are. A .cmd or .bat shim would
 * need cmd.exe, which would read them; those are refused.
 */
export function runTool(bin: 'git' | 'gh', args: string[], cwd?: string, timeoutMs = 3 * 60_000): Promise<Run> {
  const exe = resolveBin(bin);
  if (!exe) return Promise.resolve({ ok: false, output: `${bin}: not found on PATH` });
  if (/\.(cmd|bat)$/i.test(exe)) return Promise.resolve({ ok: false, output: `${bin}: ${exe} is a script shim; Rigbox needs the program itself` });
  return new Promise((resolve) => {
    execFile(
      exe,
      args,
      { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1', GH_PROMPT_DISABLED: '1', GIT_TERMINAL_PROMPT: '0' } },
      (err, stdout, stderr) => resolve({ ok: !err, output: cleanOutput(`${stdout}${stderr ? `\n${stderr}` : ''}`) || (err?.message ?? '') }),
    );
  });
}

const quote = (a: string) => (/^[A-Za-z0-9_./:@=-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`);
const shown = (bin: string, args: string[]) => [bin, ...args.map(quote)].join(' ');

interface Deps {
  dataDir: string;
  packages(): InstalledPackage[];
}

export class Publisher {
  private account: { login: string; id: number } | null = null;
  private busy = false;

  constructor(private deps: Deps) {}

  private store = () => path.join(this.deps.dataDir, 'publish.json');

  /** Where each skill went last time, by package key. */
  remembered(): Record<string, Remembered> {
    try {
      return JSON.parse(fs.readFileSync(this.store(), 'utf8')) as Record<string, Remembered>;
    } catch {
      return {};
    }
  }

  private remember(key: string, r: Remembered): void {
    const all = { ...this.remembered(), [key]: r };
    fs.mkdirSync(this.deps.dataDir, { recursive: true });
    fs.writeFileSync(`${this.store()}.tmp`, JSON.stringify(all, null, 2));
    fs.renameSync(`${this.store()}.tmp`, this.store());
  }

  private skill(key: string): InstalledPackage {
    const p = this.deps.packages().find((x) => x.key === key);
    if (!p || !isOwnSkill(p)) throw new Error('not one of your skills; rescan');
    return p;
  }

  check(key: string): PublishCheck {
    return checkSkill(key, this.skill(key).installPath);
  }

  /** The GitHub account `gh` is signed in to. */
  async whoami(): Promise<{ state: PublishPreview['account']; login: string | null; id: number | null }> {
    if (this.account) return { state: 'ok', ...this.account };
    if (!resolveBin('gh')) return { state: 'no_gh', login: null, id: null };
    const r = await runTool('gh', ['api', 'user', '--jq', '[.login, .id] | @tsv'], undefined, 30_000);
    const [login, id] = r.output.trim().split('\t');
    if (!r.ok || !login || !/^[A-Za-z0-9-]+$/.test(login)) return { state: 'signed_out', login: null, id: null };
    this.account = { login, id: Number(id) };
    return { state: 'ok', ...this.account };
  }

  /** Whether owner/repo exists, and is private. */
  private async repoState(owner: string, repo: string): Promise<{ exists: boolean; private: boolean }> {
    const r = await runTool('gh', ['repo', 'view', `${owner}/${repo}`, '--json', 'isPrivate', '--jq', '.isPrivate'], undefined, 30_000);
    if (r.ok) return { exists: true, private: r.output.trim() === 'true' };
    if (/could not resolve|not found|404/i.test(r.output)) return { exists: false, private: false };
    throw new Error(r.output.split('\n').pop() || 'gh repo view failed');
  }

  private info(owner: string, p: PublishCheck, t: PublishTarget): RepoInfo {
    return { owner, repo: t.repo, skill: p.name, description: p.description, marketplace: t.marketplace };
  }

  private commitMessage = (name: string, exists: boolean) => (exists ? `Publish ${name} from Rigbox` : `Add ${name}`);

  async preview(key: string, t: PublishTarget): Promise<PublishPreview> {
    const check = this.check(key);
    const me = await this.whoami();
    const base: PublishPreview = {
      check,
      owner: me.login,
      account: me.state,
      repo: t.repo,
      exists: null,
      private: false,
      folder: `skills/${check.name}`,
      generated: [],
      commands: [],
      installCommand: null,
      marketplaceCommand: null,
    };
    if (!me.login) return base;
    const state = await this.repoState(me.login, t.repo);
    const i = this.info(me.login, check, t);
    const full = `${me.login}/${t.repo}`;
    const commands = state.exists
      ? [shown('gh', ['repo', 'clone', full]), shown('git', ['commit', '-m', this.commitMessage(check.name, true)]), shown('git', ['push', 'origin', 'HEAD'])]
      : [
          shown('git', ['commit', '-m', this.commitMessage(check.name, false)]),
          shown('gh', ['repo', 'create', full, '--public', '--description', check.description.slice(0, 300)]),
          shown('git', ['push', '-u', 'origin', 'main']),
        ];
    return {
      ...base,
      exists: state.exists,
      private: state.private,
      generated: generatedFiles(i, state.exists),
      commands,
      installCommand: installCommand(i),
      marketplaceCommand: t.marketplace ? marketplaceCommands(i).join('\n') : null,
    };
  }

  async publish(key: string, t: PublishTarget): Promise<PublishResult> {
    if (this.busy) throw new Error('a publish is already running');
    this.busy = true;
    const log: string[] = [];
    const fail = (msg: string): PublishResult => ({ ok: false, url: null, installCommand: null, marketplaceCommand: null, unchanged: false, verified: null, log: [...log, msg].join('\n') });
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rigbox-publish-'));
    try {
      const p = this.skill(key);
      const check = checkSkill(key, p.installPath);
      if (!check.ok) return fail('the skill did not pass the check');
      const me = await this.whoami();
      if (!me.login) return fail(me.state === 'no_gh' ? 'GitHub CLI (gh) is not installed' : 'gh is not signed in: run gh auth login');
      const full = `${me.login}/${t.repo}`;
      const state = await this.repoState(me.login, t.repo);
      const i = this.info(me.login, check, t);

      const step = async (bin: 'git' | 'gh', args: string[], cwd = work, hidden = 0) => {
        log.push(`$ ${shown(bin, args.slice(hidden))}`);
        const r = await runTool(bin, args, cwd);
        if (r.output) log.push(r.output);
        if (!r.ok) throw new Error(`${bin} failed`);
        return r.output;
      };

      // 1. The repo as it is now, or a new one.
      if (state.exists) await step('gh', ['repo', 'clone', full, work, '--', '--depth', '1'], undefined);
      else await step('git', ['init', '-b', 'main']);

      // 2. The skill under skills/<name>, replacing what was there; README and marketplace if missing.
      const dest = path.join(work, 'skills', check.name);
      fs.rmSync(dest, { recursive: true, force: true });
      for (const f of check.files) {
        const to = path.join(dest, ...f.path.split('/'));
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(path.join(p.installPath, ...f.path.split('/')), to);
      }
      for (const g of generatedFiles(i, state.exists)) {
        const to = path.join(work, ...g.path.split('/'));
        if (g.ifMissing && fs.existsSync(to)) continue;
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.writeFileSync(to, g.text);
      }

      // 3. Check the result the way the tools that install it will read it.
      log.push('$ npx skills add . --list');
      const listed = await runCli({ bin: 'npx', args: ['-y', 'skills', 'add', '.', '--list'], cwd: work }, 2 * 60_000);
      if (!listed.ok || !listed.output.includes(check.name)) return fail(`${listed.output}\nskills.sh does not find ${check.name} in the repo`);
      if (fs.existsSync(path.join(work, '.claude-plugin', 'marketplace.json')) && resolveBin('claude')) {
        log.push('$ claude plugin validate .');
        const v = await runCli({ bin: 'claude', args: ['plugin', 'validate', '.'], cwd: work }, 60_000);
        log.push(v.output);
        if (!v.ok) return fail('the Claude Code marketplace did not validate');
      }

      // 4. Commit as the user; a machine with no git identity commits as the GitHub account.
      await step('git', ['add', '-A']);
      if (state.exists && (await runTool('git', ['diff', '--cached', '--quiet'], work)).ok) {
        this.remember(key, { repo: t.repo, owner: me.login, marketplace: t.marketplace, at: new Date().toISOString() });
        return { ok: true, url: `https://github.com/${full}`, installCommand: installCommand(i), marketplaceCommand: t.marketplace ? marketplaceCommands(i).join('\n') : null, unchanged: true, verified: null, log: log.join('\n') };
      }
      const hasIdentity = (await runTool('git', ['config', 'user.email'], work)).output.trim() !== '';
      const identity = hasIdentity ? [] : ['-c', `user.name=${me.login}`, '-c', `user.email=${me.id}+${me.login}@users.noreply.github.com`];
      await step('git', [...identity, 'commit', '-q', '-m', this.commitMessage(check.name, state.exists)], work, identity.length);

      // 5. Push with gh's sign-in, whatever credential helper git has.
      const gh = resolveBin('gh')!.replace(/\\/g, '/');
      const cred = ['-c', 'credential.https://github.com.helper=', '-c', `credential.https://github.com.helper=!'${gh}' auth git-credential`];
      if (state.exists) await step('git', [...cred, 'push', 'origin', 'HEAD'], work, cred.length);
      else {
        await step('gh', ['repo', 'create', full, '--public', '--description', check.description.slice(0, 300)]);
        await step('git', ['remote', 'add', 'origin', `https://github.com/${full}.git`]);
        await step('git', [...cred, 'push', '-u', 'origin', 'main'], work, cred.length);
      }
      this.remember(key, { repo: t.repo, owner: me.login, marketplace: t.marketplace, at: new Date().toISOString() });

      // 6. What another machine will do: ask skills.sh what the repo on GitHub holds.
      const remote = await runCli({ bin: 'npx', args: ['-y', 'skills', 'add', full, '--list'] }, 2 * 60_000);
      log.push(`$ npx skills add ${full} --list`, remote.output);
      return {
        ok: true,
        url: `https://github.com/${full}`,
        installCommand: installCommand(i),
        marketplaceCommand: t.marketplace ? marketplaceCommands(i).join('\n') : null,
        unchanged: false,
        verified: remote.ok && remote.output.includes(check.name),
        log: log.join('\n'),
      };
    } catch (e) {
      return fail((e as Error).message);
    } finally {
      this.busy = false;
      fs.rmSync(work, { recursive: true, force: true });
    }
  }

  /** The skill as claude.ai takes it: a .zip with the skill's folder at the top. */
  zip(key: string): { name: string; data: Buffer } {
    const p = this.skill(key);
    const check = checkSkill(key, p.installPath);
    if (!check.ok) throw new Error('the skill did not pass the check');
    const entries = check.files.map((f) => ({ name: `${check.name}/${f.path}`, data: fs.readFileSync(path.join(p.installPath, ...f.path.split('/'))) }));
    return { name: check.name, data: zip(entries) };
  }

  /** One file of the skill, for the review screen. */
  file(key: string, rel: string): FileContent {
    const dir = this.skill(key).installPath;
    const full = path.resolve(dir, rel);
    if (!full.startsWith(path.resolve(dir) + path.sep)) throw new Error('path outside the skill');
    let st: fs.Stats;
    try {
      st = fs.lstatSync(full);
    } catch {
      return { path: rel, text: null, reason: 'missing' };
    }
    if (!st.isFile()) return { path: rel, text: null, reason: 'missing' };
    if (st.size > MAX_TEXT) return { path: rel, text: null, reason: 'too_large' };
    const text = asText(fs.readFileSync(full));
    return { path: rel, text, reason: text === null ? 'binary' : null };
  }
}
