import fs from 'node:fs';
import path from 'node:path';
import {
  actionsFor,
  linkActionAgent,
  agentSkillDirs,
  AGENT_PROFILES,
  uuidv7,
  type ActionKind,
  type HistoryEntry,
  type InstalledPackage,
} from '@rigbox/shared';
import { commandLine, runCli, type CliCommand } from '../cli';
import { REPO_RE } from '../explore/skillsSh';
import { removeCodexServer, restoreCodexServer, setCodexEnabled, setCodexPluginEnabled } from './codexToml';
import { applyEdits, modify, parse as parseJsonc, printParseErrorCode, type ParseError } from 'jsonc-parser';
import { parseDocument } from 'yaml';

// Every change the app makes is a plan of small steps, with the steps that reverse it.
// Plans are built only from what the scan found; the renderer names a package key, never a path.

export type Step =
  | { type: 'cli'; cmd: CliCommand }
  | { type: 'codex_enabled'; id: string; enabled: boolean }
  | { type: 'link'; at: string; target: string }
  | { type: 'unlink'; at: string }
  | { type: 'move'; from: string; to: string }
  // MCP servers. `keep` files are a copy of the whole entry (env values included) in Rigbox's own trash, for undo.
  | { type: 'json_keep'; file: string; at: string[]; name: string; to: string }
  | { type: 'json_restore'; file: string; at: string[]; name: string; from: string }
  | { type: 'toml_enabled'; file: string; id: string; enabled: boolean }
  | { type: 'toml_remove'; file: string; id: string; to?: string }
  | { type: 'toml_restore'; file: string; id: string; from: string }
  // Installs from the MCP Registry. `entry` and `text` may hold secrets: they are never described or saved.
  | { type: 'json_add'; file: string; at: string[]; name: string; entry: Record<string, unknown> }
  | { type: 'json_delete'; file: string; at: string[]; name: string }
  // Antigravity turns a server off with `disabled: true` in its entry; on is the key left out.
  | { type: 'json_disabled'; file: string; at: string[]; name: string; disabled: boolean }
  // Other agents: one field of an entry set (or with no value removed), or a name added to or taken out of a list.
  // These and the json_* steps above also edit YAML files (Goose), told by the extension.
  | { type: 'json_set'; file: string; at: string[]; value?: boolean }
  | { type: 'json_list'; file: string; at: string[]; name: string; present: boolean }
  | { type: 'toml_add'; file: string; id: string; text: string };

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
      return commandLine({ ...s.cmd, args: hideValues(s.cmd.args) });
    case 'codex_enabled':
      return `config.toml: [plugins."${s.id}"] enabled = ${s.enabled}`;
    case 'link':
      return `link ${s.at} → ${s.target}`;
    case 'unlink':
      return `remove link ${s.at}`;
    case 'move':
      return `move ${s.from} → ${s.to}`;
    case 'json_keep':
      return `keep a copy of ${[...s.at, s.name].join('.')} from ${s.file} in ${path.dirname(s.to)}`;
    case 'json_restore':
      return `${s.file}: put ${[...s.at, s.name].join('.')} back`;
    case 'toml_enabled':
      return `${s.file}: [mcp_servers."${s.id}"] enabled = ${s.enabled}`;
    case 'toml_remove':
      return `${s.file}: remove [mcp_servers."${s.id}"]${s.to ? ` (a copy goes to ${path.dirname(s.to)})` : ''}`;
    case 'toml_restore':
      return `${s.file}: put [mcp_servers."${s.id}"] back`;
    case 'json_add':
      return `${s.file}: add ${[...s.at, s.name].join('.')}`;
    case 'json_delete':
      return `${s.file}: remove ${[...s.at, s.name].join('.')}`;
    case 'json_disabled':
      return `${s.file}: ${[...s.at, s.name].join('.')}.disabled = ${s.disabled}`;
    case 'json_set':
      return s.value === undefined ? `${s.file}: remove ${s.at.join('.')}` : `${s.file}: ${s.at.join('.')} = ${s.value}`;
    case 'json_list':
      return `${s.file}: ${s.present ? 'add' : 'remove'} ${s.name} ${s.present ? 'to' : 'from'} ${s.at.join('.')}`;
    case 'toml_add':
      return `${s.file}: add [mcp_servers."${s.id}"]`;
  }
}

/** `-e KEY=value` and `-H value` show as `-e KEY=***`: History keeps the command, not what was typed in. */
function hideValues(args: string[]): string[] {
  return args.map((a, i) => {
    const prev = args[i - 1];
    if (prev === '-e' || prev === '--env') return a.replace(/=.*$/, '=***');
    if (prev === '-H' || prev === '--header') return '***';
    return a;
  });
}

const samePath = (a: string, b: string) =>
  isWin ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);

/** Where in a Claude Code config file a server's entry is: `mcpServers`, or a project's own in ~/.claude.json. */
function claudeEntryPath(p: InstalledPackage): string[] {
  if (p.scope !== 'local') return ['mcpServers'];
  let json: { projects?: Record<string, unknown> };
  try {
    json = JSON.parse(fs.readFileSync(p.installPath, 'utf8'));
  } catch {
    throw new Error(`cannot read ${p.installPath}`);
  }
  // The key is the folder as Claude Code wrote it, which may differ in case or slashes.
  const key = Object.keys(json.projects ?? {}).find((k) => p.project && samePath(k, p.project.path));
  if (!key) throw new Error('the project is no longer in ~/.claude.json; rescan');
  return ['projects', key, 'mcpServers'];
}

function planMcp(p: InstalledPackage, kind: ActionKind, ctx: PlanContext, plan: (steps: Step[], undo: Step[] | null) => Plan): Plan {
  const keep = path.join(ctx.trashDir, uuidv7(), `mcp-${p.name}${p.sourceKind === 'codex_config' ? '.toml' : '.json'}`);
  // Other agents: where the servers are and how one is turned off come from the agent's profile.
  if (p.sourceKind === 'agent_config') {
    const spec = AGENT_PROFILES[p.agents[0]!].mcp;
    if (!spec) throw new Error(`no MCP file for ${p.agents[0]}`);
    const file = p.installPath;
    const at = spec.at ?? ['mcpServers'];
    if (kind === 'enable' || kind === 'disable') {
      const off = kind === 'disable';
      const dis = spec.disable;
      if (!dis) throw new Error(`${AGENT_PROFILES[p.agents[0]!].label} turns servers on and off itself`);
      if ('list' in dis) {
        return plan([{ type: 'json_list', file, at: dis.list, name: p.name, present: off }], [{ type: 'json_list', file, at: dis.list, name: p.name, present: !off }]);
      }
      // `disabled: true` is taken out to turn on; `enabled: false` becomes `enabled: true`.
      const value = (o: boolean) => (o ? dis.off : dis.off === true ? undefined : true);
      const step = (o: boolean): Step => ({ type: 'json_set', file, at: [...at, p.name, dis.field], ...(value(o) === undefined ? {} : { value: value(o) }) });
      return plan([step(off)], [step(!off)]);
    }
    return plan(
      [
        { type: 'json_keep', file, at, name: p.name, to: keep },
        { type: 'json_delete', file, at, name: p.name },
      ],
      [{ type: 'json_restore', file, at, name: p.name, from: keep }],
    );
  }
  // Antigravity's JSON files: `mcpServers.<name>`, turned off with `disabled`.
  if (p.sourceKind === 'antigravity_config') {
    const file = p.installPath;
    const at = ['mcpServers'];
    if (kind === 'enable' || kind === 'disable') {
      const off = kind === 'disable';
      return plan([{ type: 'json_disabled', file, at, name: p.name, disabled: off }], [{ type: 'json_disabled', file, at, name: p.name, disabled: !off }]);
    }
    return plan(
      [
        { type: 'json_keep', file, at, name: p.name, to: keep },
        { type: 'json_delete', file, at, name: p.name },
      ],
      [{ type: 'json_restore', file, at, name: p.name, from: keep }],
    );
  }
  if (p.sourceKind === 'codex_config') {
    const file = p.installPath;
    if (kind === 'enable' || kind === 'disable') {
      const on = kind === 'enable';
      return plan([{ type: 'toml_enabled', file, id: p.name, enabled: on }], [{ type: 'toml_enabled', file, id: p.name, enabled: !on }]);
    }
    return plan([{ type: 'toml_remove', file, id: p.name, to: keep }], [{ type: 'toml_restore', file, id: p.name, from: keep }]);
  }
  // Claude Code: removed with its own command; the copy kept first is what undo puts back.
  const at = claudeEntryPath(p);
  return plan(
    [
      { type: 'json_keep', file: p.installPath, at, name: p.name, to: keep },
      { type: 'cli', cmd: { bin: 'claude', args: ['mcp', 'remove', p.name, '--scope', p.scope], cwd: p.project?.path } },
    ],
    [{ type: 'json_restore', file: p.installPath, at, name: p.name, from: keep }],
  );
}

export function planAction(p: InstalledPackage, kind: ActionKind, ctx: PlanContext): Plan {
  if (!actionsFor(p).includes(kind)) throw new Error(`${kind} is not available for ${p.key}`);
  const base = p.project?.path ?? ctx.home;
  const plan = (steps: Step[], undo: Step[] | null): Plan => ({ kind, name: p.name, steps, undo });
  if (p.kind === 'mcp') return planMcp(p, kind, ctx, plan);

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

  if (p.sourceKind === 'antigravity_plugin') {
    // `agy plugin` names a plugin by its folder, which is its key in ~/.gemini/config/config.json.
    const name = path.basename(p.installPath);
    const agy = (...args: string[]): Step => ({ type: 'cli', cmd: { bin: 'agy', args: ['plugin', ...args], home: ctx.home } });
    if (kind === 'enable') return plan([agy('enable', name)], [agy('disable', name)]);
    if (kind === 'disable') return plan([agy('disable', name)], [agy('enable', name)]);
    // Uninstalling deletes the folder; only a Marketplace plugin can be put back, by installing it again.
    const fromMarket = /^antigravity-plugins-(official|partners)$/.test(p.sourceLocator);
    return plan([agy('uninstall', name)], fromMarket ? [agy('install', `${name}@${p.sourceLocator}`)] : null);
  }

  const claudeLink = path.join(base, '.claude', 'skills', p.name);
  if (kind === 'link_claude') {
    return plan([{ type: 'link', at: claudeLink, target: p.installPath }], [{ type: 'unlink', at: claudeLink }]);
  }
  const linkFor = linkActionAgent(kind);
  if (linkFor) {
    // Into the agent's own folder, in the same scope as the skill (Antigravity has one at home only).
    const rel = AGENT_PROFILES[linkFor].linkDir?.[p.project ? 'project' : 'user'];
    if (!rel) throw new Error(`${AGENT_PROFILES[linkFor].label} has no skills folder to link into here`);
    const at = path.join(base, ...rel.split('/'), p.name);
    return plan([{ type: 'link', at, target: p.installPath }], [{ type: 'unlink', at }]);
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

/** Removing a link whose target is gone. Only links directly inside a `.claude/skills` or `.gemini/config/skills` folder. */
export function planRemoveBrokenLink(linkPath: string): Plan {
  const parent = path.resolve(path.dirname(linkPath));
  // Only in a folder an agent reads skills from (the scan reports broken links nowhere else).
  const inSkills = [...agentSkillDirs('user'), ...agentSkillDirs('project')].some((rel) => parent.endsWith(path.sep + path.join(...rel.split('/'))));
  if (!inSkills) throw new Error('not a skills link');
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
    case 'codex_enabled':
      editFile(path.join(env.codexDir, 'config.toml'), env, (t) => setCodexPluginEnabled(t, s.id, s.enabled));
      return describeStep(s);
    case 'toml_enabled':
      editFile(s.file, env, (t) => setCodexEnabled(t, 'mcp_servers', s.id, s.enabled));
      return describeStep(s);
    case 'toml_remove':
      editFile(s.file, env, (t) => {
        const r = removeCodexServer(t, s.id);
        if (s.to) writeKeep(s.to, r.removed);
        return r.text;
      });
      return describeStep(s);
    case 'toml_restore':
      editFile(s.file, env, (t) => restoreCodexServer(t, s.id, fs.readFileSync(s.from, 'utf8')));
      return describeStep(s);
    case 'json_keep': {
      const entry = walk(parseJson(fs.readFileSync(s.file, 'utf8'), s.file), s.at)?.[s.name];
      if (!entry || typeof entry !== 'object') throw new Error(`${s.name} is not in ${s.file}; rescan`);
      writeKeep(s.to, JSON.stringify(entry, null, 2));
      return describeStep(s);
    }
    case 'json_restore':
      putJson(s.file, s.at, s.name, JSON.parse(fs.readFileSync(s.from, 'utf8')), env);
      return describeStep(s);
    case 'json_add':
      putJson(s.file, s.at, s.name, s.entry, env);
      return describeStep(s);
    case 'json_delete':
      editFile(s.file, env, (text) => {
        const obj = walk(parseJson(text, s.file), s.at);
        if (!obj || !(s.name in obj)) throw new Error(`${s.name} is not in ${s.file}`);
        return setJson(text, [...s.at, s.name], undefined, s.file);
      });
      return describeStep(s);
    case 'json_disabled':
      editFile(s.file, env, (text) => {
        const entry = walk(parseJson(text, s.file), s.at)?.[s.name];
        if (!entry || typeof entry !== 'object') throw new Error(`${s.name} is not in ${s.file}; rescan`);
        return setJson(text, [...s.at, s.name, 'disabled'], s.disabled ? true : undefined, s.file);
      });
      return describeStep(s);
    case 'json_set':
      editFile(s.file, env, (text) => {
        const entry = walk(parseJson(text, s.file), s.at.slice(0, -1));
        if (!entry) throw new Error(`${s.at.slice(0, -1).join('.')} is not in ${s.file}; rescan`);
        return setJson(text, s.at, s.value, s.file);
      });
      return describeStep(s);
    case 'json_list':
      // A list that is not there yet (no server turned off before) is made; an emptied one is left empty.
      editFile(s.file, env, (text) => {
        let cur: unknown = parseJson(text, s.file);
        for (const k of s.at) cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[k] : undefined;
        const list = Array.isArray(cur) ? cur.filter((x) => x !== s.name) : [];
        return setJson(text, s.at, s.present ? [...list, s.name] : list, s.file);
      });
      return describeStep(s);
    case 'toml_add': {
      const add = (t: string) => {
        if (hasCodexServer(t, s.id)) throw new Error(`[mcp_servers.${s.id}] is already in config.toml`);
        return restoreCodexServer(t, s.id, s.text);
      };
      // A first server may come before Codex ever wrote its config.
      if (fs.existsSync(s.file)) editFile(s.file, env, add);
      else {
        fs.mkdirSync(path.dirname(s.file), { recursive: true });
        fs.writeFileSync(s.file, add(''));
      }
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

/** Adds `name` under `at` in a JSON config file, never over an entry already there. A missing file is written new. */
function putJson(file: string, at: string[], name: string, entry: unknown, env: StepEnv): void {
  const write = (text: string) => {
    // An empty file is a fresh one: Antigravity creates mcp_config.json with nothing in it.
    const base = text.trim() ? text : isYaml(file) ? '' : '{}\n';
    if (walk(parseJson(base, file), at)?.[name]) throw new Error(`${name} is already in ${file}`);
    return setJson(base, [...at, name], entry, file);
  };
  // A project's .mcp.json that held only this server is gone after a removal, or never existed;
  // an agent's file may not exist before its first server.
  if (fs.existsSync(file)) editFile(file, env, write);
  else {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, write(''));
  }
}

const isYaml = (file: string) => /\.ya?ml$/i.test(file);

/** Parses JSON that may have comments (or YAML), refusing a file that does not parse rather than overwriting it. */
function parseJson(text: string, file: string): unknown {
  if (isYaml(file)) {
    const doc = parseDocument(text);
    if (doc.errors.length) throw new Error(`${file} is not valid YAML (${doc.errors[0]!.message.split('\n')[0]}); not changed`);
    return doc.toJS();
  }
  const errors: ParseError[] = [];
  const value = parseJsonc(text, errors, { allowTrailingComma: true });
  if (errors.length) throw new Error(`${file} is not valid JSON (${printParseErrorCode(errors[0]!.error)}); not changed`);
  return value;
}

/** Sets (or with undefined removes) one value, keeping the rest of the text as it was: comments, order, indentation. */
function setJson(text: string, at: (string | number)[], value: unknown, file: string): string {
  if (isYaml(file)) {
    // The YAML document keeps comments and the layout of everything not edited.
    const doc = parseDocument(text);
    if (value === undefined) doc.deleteIn(at);
    else doc.setIn(at, doc.createNode(value));
    return doc.toString();
  }
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const indent = /\n(\t| +)\S/.exec(text)?.[1] ?? '  ';
  const out = applyEdits(text, modify(text, at, value, { formattingOptions: { insertSpaces: indent !== '\t', tabSize: indent === '\t' ? 1 : indent.length, eol } }));
  return out.endsWith(eol) ? out : out + eol;
}

function hasCodexServer(text: string, id: string): boolean {
  try {
    removeCodexServer(text, id);
    return true;
  } catch {
    return false;
  }
}

function walk(obj: unknown, at: string[]): Record<string, unknown> | undefined {
  let cur = obj as Record<string, unknown> | undefined;
  for (const k of at) cur = cur && typeof cur[k] === 'object' ? (cur[k] as Record<string, unknown>) : undefined;
  return cur;
}

function writeKeep(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o600 });
}

/** Rewrites a config file through `change`, after a backup, replacing it in one rename. */
function editFile(file: string, env: StepEnv, change: (text: string) => string): void {
  const before = fs.readFileSync(file, 'utf8');
  const after = change(before);
  const name = path.basename(file);
  fs.mkdirSync(env.backupDir, { recursive: true });
  fs.writeFileSync(path.join(env.backupDir, `${name}.${Date.now()}.bak`), before, { mode: 0o600 });
  pruneBackups(env.backupDir, `${name}.`, 20);
  const tmp = `${file}.skm-tmp`;
  fs.writeFileSync(tmp, after);
  fs.renameSync(tmp, file);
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
