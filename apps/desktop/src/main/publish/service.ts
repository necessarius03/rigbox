import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import {
  READ_ONLY_SOURCES,
  type FileContent,
  type GithubRepo,
  type InstalledPackage,
  type PublishCheck,
  type PublishPreview,
  type PublishResult,
  type PublishTarget,
} from '@rigbox/shared';
import { runCli, resolveBin } from '../cli';
import { MAX_TEXT } from '../explore/catalog';
import { asText } from '../explore/riskScan';
import type { GithubAuth } from '../github/auth';
import { commitFiles, listRepos, planCommit, readRepo, type NewFile, type RepoState } from '../github/repo';
import { checkSkill } from './check';
import { generatedFiles, installCommand, marketplaceCommands, type RepoInfo } from './generate';
import { zip } from './zip';

// Publishing to GitHub (§6.5) through Rigbox's own sign-in: one commit, made with the GitHub API,
// that puts the checked files of the skill under skills/<name> in a repository the user let the
// Rigbox app write to. Nothing runs on the machine to do it, and nothing is sent before the review.

/** Only skills the user made: the ones Rigbox found as plain folders, not installed from anywhere. */
export const isOwnSkill = (p: InstalledPackage) => p.kind === 'skill' && p.sourceKind === 'local' && !p.readOnly && !READ_ONLY_SOURCES.has(p.sourceKind);

export const publishTargetSchema = z
  .object({ repo: z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/), marketplace: z.boolean() })
  .strict();

export interface Remembered {
  repo: string;
  marketplace: boolean;
  at: string;
}

interface Deps {
  dataDir: string;
  github: GithubAuth;
  packages(): InstalledPackage[];
  /** Writes the publish into History. */
  record(name: string, ok: boolean, command: string, output: string): void;
  /** Reads the repo for a preview; a stand-in in capture mode. */
  readRepo?(full: string): Promise<RepoState>;
}

export class Publisher {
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

  repos(): Promise<GithubRepo[]> {
    return listRepos(this.deps.github);
  }

  private info(repo: string, p: PublishCheck, t: PublishTarget): RepoInfo {
    const [owner, name] = repo.split('/') as [string, string];
    return { owner, repo: name, skill: p.name, description: p.description, marketplace: t.marketplace };
  }

  /** The skill's files and the generated ones, as they will sit in the repo. */
  private files(p: InstalledPackage, check: PublishCheck, i: RepoInfo): NewFile[] {
    return [
      ...generatedFiles(i).map((g) => ({ path: g.path, data: Buffer.from(g.text), ifMissing: g.ifMissing })),
      ...check.files.map((f) => ({ path: `skills/${check.name}/${f.path}`, data: fs.readFileSync(path.join(p.installPath, ...f.path.split('/'))) })),
    ];
  }

  private message = (name: string, update: boolean) => (update ? `Update ${name}` : `Add ${name}`) + '\n\nPublished with Rigbox.';

  async preview(key: string, t: PublishTarget): Promise<PublishPreview> {
    const p = this.skill(key);
    const check = checkSkill(key, p.installPath);
    const state = await (this.deps.readRepo ? this.deps.readRepo(t.repo) : readRepo(this.deps.github, t.repo));
    const i = this.info(state.repo.fullName, check, t);
    const folder = `skills/${check.name}`;
    const plan = planCommit(state.files, this.files(p, check, i), folder);
    return {
      check,
      repo: state.repo.fullName,
      branch: state.repo.defaultBranch,
      empty: !state.head,
      private: state.repo.private,
      folder,
      generated: generatedFiles(i),
      changes: plan.changes,
      message: this.message(check.name, state.files.some((f) => f.path.startsWith(`${folder}/`))),
      installCommand: installCommand(i),
      marketplaceCommand: t.marketplace ? marketplaceCommands(i).join('\n') : null,
    };
  }

  async publish(key: string, t: PublishTarget): Promise<PublishResult> {
    if (this.busy) throw new Error('a publish is already running');
    this.busy = true;
    const log: string[] = [];
    let name = key;
    const done = (r: Omit<PublishResult, 'log'>): PublishResult => {
      const out = { ...r, log: log.join('\n') };
      this.deps.record(name, r.ok, `publish ${name} → github.com/${t.repo}`, out.log);
      return out;
    };
    const failed = (msg: string) => {
      log.push(msg);
      return done({ ok: false, url: null, installCommand: null, marketplaceCommand: null, unchanged: false, verified: null });
    };
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'rigbox-publish-'));
    try {
      const p = this.skill(key);
      const check = checkSkill(key, p.installPath);
      name = check.name;
      if (!check.ok) return failed('the skill did not pass the check');
      const repo = (await readRepo(this.deps.github, t.repo)).repo.fullName;
      const i = this.info(repo, check, t);
      const files = this.files(p, check, i);
      const folder = `skills/${check.name}`;

      // 1. Try the result the way the tools that install it will read it, on a local copy.
      for (const f of files) {
        const to = path.join(work, ...f.path.split('/'));
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.writeFileSync(to, f.data);
      }
      log.push('$ npx skills add . --list');
      const listed = await runCli({ bin: 'npx', args: ['-y', 'skills', 'add', '.', '--list'], cwd: work }, 2 * 60_000);
      if (!listed.ok || !listed.output.includes(check.name)) return failed(`${listed.output}\nskills.sh does not find ${check.name}`);
      log.push(`found ${check.name}`);
      if (t.marketplace && resolveBin('claude')) {
        log.push('$ claude plugin validate .');
        const v = await runCli({ bin: 'claude', args: ['plugin', 'validate', '.'], cwd: work }, 60_000);
        log.push(v.output);
        if (!v.ok) return failed('the Claude Code marketplace did not validate');
      }

      // 2. One commit on the default branch, through the GitHub API.
      const before = await readRepo(this.deps.github, repo);
      const update = before.files.some((f) => f.path.startsWith(`${folder}/`));
      log.push(`GitHub: commit to ${repo} (${before.repo.defaultBranch})`);
      const { sha, plan } = await commitFiles(this.deps.github, repo, files, folder, this.message(check.name, update));
      for (const [file, c] of Object.entries(plan.changes)) if (c !== 'same' && c !== 'keep') log.push(`  ${c.padEnd(6)} ${file}`);
      const base = {
        url: `https://github.com/${repo}`,
        installCommand: installCommand(i),
        marketplaceCommand: t.marketplace ? marketplaceCommands(i).join('\n') : null,
      };
      this.remember(key, { repo, marketplace: t.marketplace, at: new Date().toISOString() });
      if (!sha) {
        log.push('nothing changed');
        return done({ ok: true, ...base, unchanged: true, verified: null });
      }
      log.push(`commit ${sha.slice(0, 7)}`);

      // 3. What another machine will do: ask skills.sh what the repository on GitHub holds.
      if (before.repo.private) return done({ ok: true, ...base, unchanged: false, verified: null });
      const remote = await runCli({ bin: 'npx', args: ['-y', 'skills', 'add', repo, '--list'] }, 2 * 60_000);
      log.push(`$ npx skills add ${repo} --list`, remote.output);
      return done({ ok: true, ...base, unchanged: false, verified: remote.ok && remote.output.includes(check.name) });
    } catch (e) {
      return failed((e as Error).message);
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
