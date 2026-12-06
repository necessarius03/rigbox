import fs from 'node:fs';
import path from 'node:path';
import {
  actionsFor,
  uuidv7,
  type ActionKind,
  type HistoryEntry,
  type InstalledPackage,
} from '@rigbox/shared';
import { commandLine, runCli, type CliCommand } from '../cli';
import { REPO_RE } from '../explore/skillsSh';
import { setCodexPluginEnabled } from './codexToml';

// Every change the app makes is a plan of small steps, with the steps that reverse it.
// Plans are built only from what the scan found; the renderer names a package key, never a path.

export type Step =
  | { type: 'cli'; cmd: CliCommand }
  | { type: 'codex_enabled'; id: string; enabled: boolean }
  | { type: 'link'; at: string; target: string }
  | { type: 'unlink'; at: string }
  | { type: 'move'; from: string; to: string };

export interface Plan {
  kind: HistoryEntry['kind'];
  name: string;
  steps: Step[];
  undo: Step[] | null;
}

export interface PlanContext {
  home: string;
  codexDir: string;
  trashDir: string;
}

const isWin = process.platform === 'win32';

export function describeStep(s: Step): string {
  switch (s.type) {
    case 'cli':
      return commandLine(s.cmd);
    case 'codex_enabled':
      return `config.toml: [plugins."${s.id}"] enabled = ${s.enabled}`;
    case 'link':
      return `link ${s.at} → ${s.target}`;
    case 'unlink':
      return `remove link ${s.at}`;
    case 'move':
      return `move ${s.from} → ${s.to}`;
  }
}

export function planAction(p: InstalledPackage, kind: ActionKind, ctx: PlanContext): Plan {
  if (!actionsFor(p).includes(kind)) throw new Error(`${kind} is not available for ${p.key}`);
  const base = p.project?.path ?? ctx.home;
  const plan = (steps: Step[], undo: Step[] | null): Plan => ({ kind, name: p.name, steps, undo });

  if (p.sourceKind === 'claude_marketplace') {
    const id = `${p.name}@${p.sourceLocator}`;
    const cli = (verb: string): Step => ({
      type: 'cli',
      cmd: { bin: 'claude', args: ['plugin', verb, id, '--scope', p.scope], cwd: p.project?.path },
    });
    if (kind === 'enable') return plan([cli('enable')], [cli('disable')]);
    if (kind === 'disable') return plan([cli('disable')], [cli('enable')]);
    if (kind === 'update') return plan([cli('update')], null);
    return plan([cli('uninstall')], [cli('install')]);
  }

  if (p.sourceKind === 'codex_marketplace') {
    const id = `${p.name}@${p.sourceLocator}`;
    if (kind === 'enable' || kind === 'disable') {
      const on = kind === 'enable';
      return plan([{ type: 'codex_enabled', id, enabled: on }], [{ type: 'codex_enabled', id, enabled: !on }]);
    }
    return plan(
      [{ type: 'cli', cmd: { bin: 'codex', args: ['plugin', 'remove', id] } }],
      [{ type: 'cli', cmd: { bin: 'codex', args: ['plugin', 'add', id] } }],
    );
  }

  const claudeLink = path.join(base, '.claude', 'skills', p.name);
  if (kind === 'link_claude') {
    return plan([{ type: 'link', at: claudeLink, target: p.installPath }], [{ type: 'unlink', at: claudeLink }]);
  }

  if (p.sourceKind === 'skills_sh') {
    const scopeFlag = p.project ? [] : ['-g'];
    const cwd = p.project?.path;
    if (kind === 'update') {
      return plan([{ type: 'cli', cmd: { bin: 'npx', args: ['-y', 'skills', 'update', p.name, p.project ? '-p' : '-g', '-y'], cwd } }], null);
    }
    // Reinstalling needs the source repo, which the lock file recorded.
    const reinstall: Step[] | null = REPO_RE.test(p.sourceLocator)
      ? [{
          type: 'cli',
          cmd: {
            bin: 'npx',
            args: ['-y', 'skills', 'add', p.sourceLocator, '--skill', p.skills[0]?.name ?? p.name, ...scopeFlag, '-y', ...p.agents.flatMap((a) => ['-a', a])],
            cwd,
          },
        }]
      : null;
    return plan([{ type: 'cli', cmd: { bin: 'npx', args: ['-y', 'skills', 'remove', p.name, ...scopeFlag, '-y'], cwd } }], reinstall);
  }

  // A hand-made skill: a link is only unlinked; a real folder goes to the app's trash, never deleted.
  let st: fs.Stats;
  try {
    st = fs.lstatSync(p.installPath);
  } catch {
    throw new Error('the folder is gone; rescan');
  }
  if (st.isSymbolicLink()) {
    const target = fs.readlinkSync(p.installPath);
    return plan([{ type: 'unlink', at: p.installPath }], [{ type: 'link', at: p.installPath, target: path.resolve(path.dirname(p.installPath), target) }]);
  }
  const to = path.join(ctx.trashDir, uuidv7(), p.name);
  return plan([{ type: 'move', from: p.installPath, to }], [{ type: 'move', from: to, to: p.installPath }]);
}

/** Removing a link whose target is gone. Only links directly inside a `.claude/skills` folder. */
export function planRemoveBrokenLink(linkPath: string): Plan {
  const parent = path.dirname(linkPath);
  if (path.basename(parent) !== 'skills' || path.basename(path.dirname(parent)) !== '.claude') throw new Error('not a skills link');
  const st = fs.lstatSync(linkPath);
  if (!st.isSymbolicLink()) throw new Error('not a link');
  return { kind: 'remove_broken_link', name: path.basename(linkPath), steps: [{ type: 'unlink', at: linkPath }], undo: null };
}

export function moveDir(from: string, to: string): void {
  if (fs.existsSync(to)) throw new Error(`${to} already exists`);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
}

export interface StepEnv {
  codexDir: string;
  backupDir: string;
}

/** Runs one step. Returns its output; throws on failure. */
export async function runStep(s: Step, env: StepEnv): Promise<string> {
  switch (s.type) {
    case 'cli': {
      const r = await runCli(s.cmd);
      if (!r.ok) throw Object.assign(new Error(r.output || 'command failed'), { output: r.output });
      return r.output;
    }
    case 'codex_enabled': {
      const file = path.join(env.codexDir, 'config.toml');
      const before = fs.readFileSync(file, 'utf8');
      fs.mkdirSync(env.backupDir, { recursive: true });
      fs.writeFileSync(path.join(env.backupDir, `config.toml.${Date.now()}.bak`), before);
      pruneBackups(env.backupDir, 'config.toml.', 20);
      const after = setCodexPluginEnabled(before, s.id, s.enabled);
      const tmp = `${file}.skm-tmp`;
      fs.writeFileSync(tmp, after);
      fs.renameSync(tmp, file);
      return describeStep(s);
    }
    case 'link': {
      if (fs.existsSync(s.at) || isLink(s.at)) throw new Error(`${s.at} already exists`);
      fs.mkdirSync(path.dirname(s.at), { recursive: true });
      fs.symlinkSync(s.target, s.at, isWin ? 'junction' : 'dir');
      return describeStep(s);
    }
    case 'unlink': {
      if (!isLink(s.at)) throw new Error(`${s.at} is not a link`);
      // A junction is removed like a directory on Windows; rmdir never follows it.
      if (isWin) fs.rmdirSync(s.at);
      else fs.unlinkSync(s.at);
      return describeStep(s);
    }
    case 'move':
      moveDir(s.from, s.to);
      return describeStep(s);
  }
}

function isLink(p: string): boolean {
  try {
    return fs.lstatSync(p).isSymbolicLink();
  } catch {
    return false;
  }
}

function pruneBackups(dir: string, prefix: string, keep: number): void {
  const files = fs.readdirSync(dir).filter((f) => f.startsWith(prefix)).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.rmSync(path.join(dir, f), { force: true });
}

export async function runPlan(plan: Plan, env: StepEnv): Promise<{ ok: boolean; output: string }> {
  const outputs: string[] = [];
  for (const s of plan.steps) {
    try {
      outputs.push(await runStep(s, env));
    } catch (e) {
      outputs.push((e as { output?: string }).output ?? (e as Error).message);
      return { ok: false, output: outputs.join('\n') };
    }
  }
  return { ok: true, output: outputs.join('\n') };
}
