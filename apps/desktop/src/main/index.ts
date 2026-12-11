import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from 'electron';
import { z } from 'zod';
import { ACTION_KINDS, actionsFor, findUpdates, updateFindings, type ActionKind, type ScanResult, type StudioEngineState } from '@rigbox/shared';
import { loadOrCreateDevice, type DeviceInfo } from './device';
import { LanDiscovery } from './lan/discovery';
import { sendTo } from './send';
import { migrateDataDir } from './migrate';
import { IndexDb } from './index-db';
import { scan } from './scanner';
import { SettingsStore, settingsPatchSchema, type Settings } from './settings';
import { watchFolders, watchTargets } from './watch';
import { Manager } from './manage/service';
import { LocalFileStateStore } from './state/store';
import { CAPTURE_DRAFT, captureImprove, captureScore, runCapture } from './capture';
import { listAntigravityCatalog, listClaudeCatalog, listCodexCatalog, localFile, previewLocal } from './explore/catalog';
import { installPlan, installRequestSchema } from './explore/install';
import { describeStep, moveDir } from './manage/actions';
import { previewSkillsSh, searchSkillsSh, skillsShFile } from './explore/skillsSh';
import { buildEntry, entryLine, getMcpServer, mcpInstallPlan, mcpInstallSchema, rawArgsOf, searchMcpRegistry } from './explore/mcpRegistry';
import { UpdateChecker } from './updates';
import { AppUpdater, RELEASES } from './appUpdate';
import { UpdateReviewer } from './manage/updateReview';
import { resolveBin, runCli } from './cli';
import { installMenu } from './menu';
import { isOwnSkill, publishTargetSchema, Publisher } from './publish/service';
import { GithubAuth } from './github/auth';
import { GITHUB_APP } from './github/app';
import { ClaudeKey } from './ai/key';
import { askApi, checkDraft, draftRequestSchema, draftSkill, DraftError, saveRequestSchema, savePlan, STUDIO_MODEL, type StudioPaths } from './studio/create';
import { agentRunner, cliAsker, draftWithClaude, draftWithCodex, findAgent, type Ask } from './studio/agentCli';
import { improveRequestSchema, improveSkill, scoreRequestSchema, scoreTriggers } from './studio/improve';
import { editFolder, editPlan, editSaveSchema, readSkill } from './studio/edit';

const here = path.dirname(fileURLToPath(import.meta.url));
/** The taskbar and window icon (build/, made by `npm run icons`). macOS takes the Dock icon from the app bundle. */
const windowIcon = (): string | undefined => {
  if (process.platform === 'darwin') return undefined;
  const file = path.join(here, '../../build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  return fs.existsSync(file) ? file : undefined;
};
let win: BrowserWindow | null = null;
let db: IndexDb;
let device: DeviceInfo;
let settings: SettingsStore;
let last: ScanResult | null = null;
let manager: Manager;
let updates: UpdateChecker;
let appUpdater: AppUpdater;
let appCheckedAt = 0;
let reviewer: UpdateReviewer;
let publisher: Publisher;
let github: GithubAuth;
let claudeKey: ClaudeKey;
let drafting: AbortController | null = null;
let menu: Electron.Menu | null = null;
let nearby: LanDiscovery;
const setMenu = (lang: 'vi' | 'en') => {
  menu = installMenu(lang, () => win);
};
const DAY = 24 * 60 * 60_000;
let stopWatching: () => void = () => {};

// Dev-only: capture runs can point the app at a fixture home so actions never touch the real one.
const home = !app.isPackaged && process.env.SKM_CAPTURE && process.env.SKM_HOME ? process.env.SKM_HOME : os.homedir();
const dataDir = () => app.getPath('userData');
const indexFile = () => path.join(dataDir(), 'index.db');

// The Windows caption buttons sit on the page background, or on the dimmed overlay while a dialog
// is open (the overlay colour from styles.css, blended over the page background).
const TITLEBAR = {
  light: { color: '#ffffff', modal: '#eaeaee', symbolColor: '#1d1d1f' },
  dark: { color: '#1e1e1e', modal: '#121213', symbolColor: '#f5f5f7' },
};
let modalOpen = false;

function applyTheme(s: Settings): void {
  nativeTheme.themeSource = s.theme;
  const dark = s.theme === 'dark' || (s.theme === 'system' && nativeTheme.shouldUseDarkColors);
  const c = TITLEBAR[dark ? 'dark' : 'light'];
  if (win && process.platform !== 'darwin') win.setTitleBarOverlay({ color: modalOpen ? c.modal : c.color, symbolColor: c.symbolColor, height: 40 });
}

function rescan(): ScanResult {
  last = scan({ home, deviceId: device.deviceId, projects: settings.get().projects });
  db.save(last);
  return last;
}

const current = (): ScanResult => last ?? db.load() ?? rescan();

/** What the renderer sees: the scan plus known updates, minus findings the user dismissed. */
function view(r: ScanResult): ScanResult {
  const hidden = manager.dismissed();
  const all = [...r.findings, ...updateFindings(findUpdates(r.packages, updates.trees()))];
  const findings = all.filter((f) => !hidden.has(f.fingerprint));
  return { ...r, findings, dismissedCount: all.length - findings.length };
}

/** Rescan and push the result to the window. */
function rescanAndNotify(): ScanResult {
  const r = view(rescan());
  sendTo(win, 'library:changed', r);
  return r;
}

function restartWatcher(): void {
  stopWatching();
  stopWatching = watchFolders(watchTargets(home, current().projects.map((p) => p.path)), rescanAndNotify);
}

function openIndex(): IndexDb {
  try {
    return new IndexDb(indexFile());
  } catch (e) {
    // The index is a cache: if it is unreadable, start over rather than fail.
    console.error('index unreadable, rebuilding', e);
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(indexFile() + ext, { force: true });
    return new IndexDb(indexFile());
  }
}

function registerIpc(): void {
  const str = z.string().max(500);

  ipcMain.handle('library:get', () => view(current()));
  ipcMain.handle('library:scan', () => view(rescan()));
  ipcMain.handle('library:search', (_e, q: unknown) => db.search(str.parse(q)));
  ipcMain.handle('shell:openPath', async (_e, p: unknown) => {
    const target = str.parse(p);
    // Only folders the last scan reported; the renderer never names arbitrary paths.
    const r = current();
    const known = r.packages.some((pkg) => pkg.installPath === target) || r.projects.some((p) => p.path === target);
    if (!known) throw new Error('unknown path');
    // An MCP server's path is the config file that declares it: show it in its folder rather than open it.
    if (r.packages.some((pkg) => pkg.kind === 'mcp' && pkg.installPath === target)) return shell.showItemInFolder(target);
    const err = await shell.openPath(target);
    if (err) throw new Error(err);
  });
  ipcMain.handle('device:get', () => ({ ...device, indexPath: indexFile(), dataDir: dataDir() }));
  ipcMain.handle('settings:get', () => settings.get());
  ipcMain.handle('updates:get', () => updates.status());
  ipcMain.handle('updates:check', () => updates.check(true));
  ipcMain.handle('app:update:get', () => appUpdater.get());
  ipcMain.handle('app:update:check', () => {
    appCheckedAt = Date.now();
    return appUpdater.check();
  });
  ipcMain.handle('app:update:install', () => appUpdater.install());
  // A fixed address: the renderer cannot ask main to open anything else.
  ipcMain.handle('app:openReleases', () => shell.openExternal(RELEASES));
  ipcMain.handle('window:modal', (_e, open: unknown) => {
    modalOpen = z.boolean().parse(open);
    applyTheme(settings.get());
  });
  // The ☰ button of the title row: the application menu, under the button.
  ipcMain.handle('app:menu', (_e, x: unknown, y: unknown) => {
    const at = z.number().int().min(0).max(10_000);
    if (win && menu) menu.popup({ window: win, x: at.parse(x), y: at.parse(y) });
  });
  ipcMain.handle('settings:set', (_e, patch: unknown) => {
    const before = settings.get().language;
    const next = settings.update(settingsPatchSchema.parse(patch));
    applyTheme(next);
    if (next.language !== before) setMenu(next.language);
    return next;
  });
  ipcMain.handle('lan:get', () => nearby.state());
  ipcMain.handle('lan:scan', () => nearby.scan());
  ipcMain.handle('lan:stop', () => nearby.stop());
  const listCatalog = (source: 'claude' | 'codex' | 'antigravity') =>
    source === 'claude' ? listClaudeCatalog(home) : source === 'codex' ? listCodexCatalog(home) : listAntigravityCatalog(home);
  ipcMain.handle('explore:list', (_e, source: unknown) => listCatalog(z.enum(['claude', 'codex', 'antigravity']).parse(source)));
  ipcMain.handle('explore:search', (_e, q: unknown) => searchSkillsSh(z.string().max(300).parse(q)));
  ipcMain.handle('explore:preview', (_e, id: unknown) => {
    const v = str.parse(id);
    const sh = /^skills_sh:([^/]+\/[^/]+)\/([^/]+)$/.exec(v);
    return sh ? previewSkillsSh(sh[1]!, sh[2]!) : previewLocal(home, v);
  });
  // Installs: main resolves the project and builds the commands; the renderer only names them.
  const planInstall = (raw: unknown) => {
    const req = installRequestSchema.parse(raw);
    // Marketplace installs must name something the catalog actually lists.
    if (req.source !== 'skills_sh') {
      const list = listCatalog(req.source);
      if (!list.some((i) => i.id === `${req.source}:${req.name}@${req.market}`)) throw new Error('not in catalog');
    }
    const key = req.source === 'claude' || req.source === 'skills_sh' ? req.project : undefined;
    const project = key ? current().projects.find((p) => p.key === key) : null;
    if (key && !project) throw new Error('unknown project; rescan');
    return installPlan(req, project ?? null, home);
  };
  ipcMain.handle('explore:installPlan', (_e, raw: unknown) => planInstall(raw).steps.map(describeStep));
  ipcMain.handle('explore:install', async (_e, raw: unknown) => {
    return manager.runPlan(planInstall(raw)); // records it in History and rescans
  });
  // MCP servers from the official registry. main fetches the server again and builds every command.
  ipcMain.handle('mcp:search', (_e, q: unknown) => searchMcpRegistry(z.string().max(300).parse(q)));
  const planMcp = async (raw: unknown) => {
    const req = mcpInstallSchema.parse(raw);
    const { item, raw: server } = await getMcpServer(req.id, req.version);
    const option = item.options[req.option];
    if (!option) throw new Error('unknown option');
    const entry = buildEntry(option, req.values, option.kind === 'package' ? rawArgsOf(server, req.option) : undefined);
    const project = req.project ? current().projects.find((p) => p.key === req.project) : null;
    if (req.project && !project) throw new Error('unknown project; rescan');
    let claudeProjectKeys: string[] = [];
    try {
      claudeProjectKeys = Object.keys(JSON.parse(fs.readFileSync(path.join(home, '.claude.json'), 'utf8')).projects ?? {});
    } catch {
      /* no ~/.claude.json yet */
    }
    const plan = mcpInstallPlan(req, item, entry, { home, project: project ?? null, installed: current().packages, claudeProjectKeys });
    return { plan, run: entryLine(entry) };
  };
  ipcMain.handle('mcp:installPlan', async (_e, raw: unknown) => {
    const { plan, run } = await planMcp(raw);
    return { steps: plan.steps.map(describeStep), run };
  });
  ipcMain.handle('mcp:install', async (_e, raw: unknown) => manager.runPlan((await planMcp(raw)).plan));
  ipcMain.handle('explore:file', (_e, id: unknown, file: unknown) => {
    const v = str.parse(id);
    const f = z.string().min(1).max(500).parse(file);
    const sh = /^skills_sh:([^/]+\/[^/]+)\/([^/]+)$/.exec(v);
    return sh ? skillsShFile(sh[1]!, sh[2]!, f) : localFile(home, v, f);
  });
  ipcMain.handle('index:rebuild', () => {
    db.close();
    for (const ext of ['', '-wal', '-shm']) fs.rmSync(indexFile() + ext, { force: true });
    db = openIndex();
    last = null;
    return view(rescan());
  });

  // Managing installed packages. The renderer names a package key or finding; main builds the plan.
  const actionReq = z.union([
    z.object({ kind: z.enum(ACTION_KINDS as [ActionKind, ...ActionKind[]]), key: str }).strict(),
    z.object({ kind: z.literal('remove_broken_link'), fingerprint: str }).strict(),
  ]);
  ipcMain.handle('manage:preview', (_e, raw: unknown) => manager.preview(actionReq.parse(raw)));
  ipcMain.handle('manage:run', (_e, raw: unknown) => manager.run(actionReq.parse(raw)));
  // The review before an update: installed files next to the new ones.
  ipcMain.handle('manage:updatePreview', (_e, key: unknown) => {
    const p = current().packages.find((x) => x.key === str.parse(key));
    if (!p || !actionsFor(p).includes('update')) throw new Error('nothing to update; rescan');
    return reviewer.preview(p);
  });
  ipcMain.handle('manage:updateFile', (_e, key: unknown, file: unknown) => reviewer.file(str.parse(key), z.string().min(1).max(500).parse(file)));
  ipcMain.handle('manage:undo', (_e, id: unknown) => manager.undo(str.parse(id)));
  ipcMain.handle('manage:history', () => manager.history());
  ipcMain.handle('findings:dismiss', (_e, fp: unknown) => {
    manager.dismiss(str.parse(fp));
    return view(current());
  });
  ipcMain.handle('findings:restore', () => {
    manager.restoreDismissed();
    return view(current());
  });

  // Publishing your own skills (§6.5), through Rigbox's own GitHub sign-in.
  ipcMain.handle('publish:list', () => ({ keys: current().packages.filter(isOwnSkill).map((p) => p.key), remembered: publisher.remembered() }));
  ipcMain.handle('publish:check', (_e, key: unknown) => publisher.check(str.parse(key)));
  ipcMain.handle('publish:preview', (_e, key: unknown, target: unknown) => publisher.preview(str.parse(key), publishTargetSchema.parse(target)));
  ipcMain.handle('publish:file', (_e, key: unknown, file: unknown) => publisher.file(str.parse(key), z.string().min(1).max(500).parse(file)));
  ipcMain.handle('publish:run', (_e, key: unknown, target: unknown) => publisher.publish(str.parse(key), publishTargetSchema.parse(target)));
  ipcMain.handle('publish:zip', async (_e, key: unknown) => {
    const { name, data } = publisher.zip(str.parse(key));
    const opts = { defaultPath: path.join(app.getPath('downloads'), `${name}.zip`), filters: [{ name: 'ZIP', extensions: ['zip'] }] };
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return { file: null, bytes: 0 };
    fs.writeFileSync(res.filePath, data);
    return { file: res.filePath, bytes: data.length };
  });
  ipcMain.handle('publish:showZip', (_e, file: unknown) => {
    const f = str.parse(file);
    if (!/\.zip$/i.test(f) || !fs.existsSync(f)) throw new Error('no such zip');
    shell.showItemInFolder(f);
  });
  // Skill Studio: the key stays in main; the renderer sends what to write and gets the draft back.
  const studioPaths = (): StudioPaths => ({ home, codexDir: path.join(home, '.codex'), dataDir: dataDir() });
  ipcMain.handle('ai:key', () => (captureDir ? { set: true, last4: 'demo', saved: true } : claudeKey.state()));
  ipcMain.handle('ai:setKey', (_e, key: unknown) => claudeKey.set(z.string().max(400).parse(key)));
  ipcMain.handle('ai:clearKey', () => claudeKey.clear());
  const engineState = (): StudioEngineState => ({
    engine: settings.get().studioEngine,
    installed: captureDir ? { claude: true, codex: true } : { claude: !!findAgent('claude'), codex: !!findAgent('codex') },
  });
  ipcMain.handle('ai:engine', () => engineState());
  ipcMain.handle('ai:setEngine', (_e, engine: unknown) => {
    settings.update({ studioEngine: z.enum(['claude', 'codex', 'api']).parse(engine) });
    const s = engineState();
    sendTo(win, 'ai:engine', s);
    return s;
  });
  const installedSkills = () =>
    current()
      .packages.flatMap((p) => (p.kind === 'skill' ? [{ name: p.name, description: p.description }] : p.skills.map((s) => ({ name: s.name, description: s.description }))))
      .filter((s, i, all) => all.findIndex((x) => x.name === s.name) === i)
      .slice(0, 300);
  /** Runs one Studio call on the chosen engine; a new call cancels the one before. */
  const studioCall = async <T,>(fn: (ask: Ask, engine: 'claude' | 'codex' | 'api', signal: AbortSignal) => Promise<T>): Promise<T> => {
    drafting?.abort();
    const ac = new AbortController();
    drafting = ac;
    try {
      const engine = settings.get().studioEngine;
      if (engine !== 'api') {
        const exe = findAgent(engine);
        if (!exe) throw new DraftError('no_cli');
        return await fn(cliAsker(engine, agentRunner(exe), ac.signal), engine, ac.signal);
      }
      const client = claudeKey.client();
      return await fn((system, user, schema) => askApi(client, system, user, schema, ac.signal), engine, ac.signal);
    } catch (e) {
      // Short codes the UI translates; the API's own message otherwise.
      if (e instanceof DraftError || (e instanceof Error && e.message === 'no_key')) throw e;
      if (ac.signal.aborted) throw new Error('cancelled');
      throw e;
    } finally {
      if (drafting === ac) drafting = null;
    }
  };
  ipcMain.handle('studio:draft', async (_e, raw: unknown) => {
    const req = draftRequestSchema.parse(raw);
    if (captureDir) return new Promise((r) => setTimeout(() => r(CAPTURE_DRAFT), 1500)); // screenshots: no call, a short wait
    const installed = installedSkills();
    return studioCall((_ask, engine, signal) => {
      if (engine === 'api') return draftSkill(claudeKey.client(), req, installed, signal);
      const exe = findAgent(engine)!;
      return (engine === 'claude' ? draftWithClaude : draftWithCodex)(agentRunner(exe), req, installed, signal);
    });
  });
  ipcMain.handle('studio:improve', async (_e, raw: unknown) => {
    const req = improveRequestSchema.parse(raw);
    if (captureDir) return new Promise((r) => setTimeout(() => r(captureImprove(req)), 1500));
    return studioCall((ask) => improveSkill(ask, req));
  });
  ipcMain.handle('studio:score', async (_e, raw: unknown) => {
    const req = scoreRequestSchema.parse(raw);
    if (captureDir) return new Promise((r) => setTimeout(() => r(captureScore(req)), 1200));
    const installed = installedSkills();
    return studioCall((ask) => scoreTriggers(ask, req, installed));
  });
  ipcMain.handle('studio:cancel', () => drafting?.abort());
  // The renderer names a package by its key, never a path.
  const skillByKey = (key: unknown) => {
    const k = z.string().max(400).parse(key);
    const p = current().packages.find((x) => x.key === k);
    if (!p || p.kind !== 'skill') throw new Error('no such skill; rescan');
    return p;
  };
  ipcMain.handle('studio:check', (_e, skillMd: unknown, files: unknown, key: unknown) =>
    checkDraft(
      studioPaths(),
      z.string().max(200_000).parse(skillMd),
      saveRequestSchema.shape.files.parse(files),
      key === undefined || key === null ? null : editFolder(skillByKey(key)),
    ),
  );
  ipcMain.handle('studio:open', (_e, key: unknown) => readSkill(skillByKey(key)));
  ipcMain.handle('studio:saveEdit', async (_e, raw: unknown) => {
    const req = editSaveSchema.parse(raw);
    const { plan, stage, dir, backup } = editPlan(studioPaths(), skillByKey(req.key), req);
    try {
      const r = await manager.runPlan(plan); // recorded in History; undo puts the old folder back
      // The swap stopped halfway (the old folder moved out, the new one not in): put the old one back.
      if (!r.ok && !fs.existsSync(dir) && fs.existsSync(backup)) moveDir(backup, dir);
      return r;
    } finally {
      fs.rmSync(path.dirname(stage), { recursive: true, force: true });
    }
  });
  ipcMain.handle('studio:save', async (_e, raw: unknown) => {
    const plan = savePlan(studioPaths(), saveRequestSchema.parse(raw));
    const first = plan.steps[0];
    try {
      return await manager.runPlan(plan); // recorded in History, undo moves it to Rigbox's trash
    } finally {
      if (first?.type === 'move') fs.rmSync(path.dirname(first.from), { recursive: true, force: true });
    }
  });
  ipcMain.handle('studio:model', () => STUDIO_MODEL);
  ipcMain.handle('github:account', () =>
    // Screenshots of the sign-in code (SKM_GH_CODE): a made-up code, no request to GitHub.
    // SKM_GH_REPOS (a comma list, maybe empty): signed in as "octo-dev" with those repositories.
    captureDir && process.env.SKM_GH_CODE
      ? { ...github.account(), status: 'signing_in', userCode: process.env.SKM_GH_CODE }
      : captureDir && process.env.SKM_GH_REPOS !== undefined
        ? { ...github.account(), status: 'signed_in', login: 'octo-dev', userCode: null, error: null }
        : github.account(),
  );
  ipcMain.handle('github:signIn', () => github.signIn());
  ipcMain.handle('github:cancel', () => github.cancel());
  ipcMain.handle('github:signOut', () => github.signOut());
  ipcMain.handle('github:repos', () =>
    captureDir && process.env.SKM_GH_REPOS !== undefined
      ? new Promise((r) =>
          setTimeout(
            () => r(process.env.SKM_GH_REPOS!.split(',').filter(Boolean).map((fullName) => ({ fullName, private: false, defaultBranch: 'main' }))),
            process.env.SKM_GH_SLOW ? 60_000 : 0, // SKM_GH_SLOW: keep the list loading, to see the wait
          ),
        )
      : publisher.repos(),
  );
  // Fixed pages on github.com only: the renderer picks which, never the address.
  ipcMain.handle('github:open', (_e, page: unknown, arg: unknown) => {
    const which = z.enum(['device', 'install', 'manage', 'authorizations', 'newRepo', 'repo']).parse(page);
    const a = z.string().max(400).optional().parse(arg) ?? '';
    const slug = encodeURIComponent(GITHUB_APP.slug);
    const urls = {
      device: 'https://github.com/login/device',
      install: `https://github.com/apps/${slug}/installations/new`,
      manage: 'https://github.com/settings/installations',
      authorizations: 'https://github.com/settings/apps/authorizations',
      newRepo: `https://github.com/new?${new URLSearchParams({ name: a.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 100), visibility: 'public', owner: '@me' })}`,
      repo: /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(a) ? `https://github.com/${a}` : null,
    };
    const url = urls[which];
    if (!url) throw new Error('bad page');
    return shell.openExternal(url);
  });

  // Project folders.
  ipcMain.handle('projects:add', async () => {
    const opts = { title: 'Project', properties: ['openDirectory' as const] };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    const dir = res.canceled ? undefined : res.filePaths[0];
    if (!dir) return { settings: settings.get(), library: view(current()) };
    const projects = settings.get().projects;
    if (!projects.some((p) => path.resolve(p).toLowerCase() === path.resolve(dir).toLowerCase())) {
      settings.setProjects([...projects, dir]);
    }
    const library = rescanAndNotify();
    restartWatcher();
    return { settings: settings.get(), library };
  });
  ipcMain.handle('projects:remove', (_e, dir: unknown) => {
    const target = str.parse(dir);
    settings.setProjects(settings.get().projects.filter((p) => p !== target));
    const library = rescanAndNotify();
    restartWatcher();
    return { settings: settings.get(), library };
  });
}

function createWindow(): void {
  const s = settings.get();
  const dark = s.theme === 'dark' || (s.theme === 'system' && nativeTheme.shouldUseDarkColors);
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 960,
    minHeight: 600,
    show: false,
    title: 'Rigbox',
    ...(windowIcon() ? { icon: windowIcon() } : {}),
    backgroundColor: dark ? '#1e1e1e' : '#ffffff',
    titleBarStyle: 'hidden',
    // macOS: the traffic lights centred in the 40px title row, over the 72px rail.
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 16, y: 14 } } : { titleBarOverlay: { color: TITLEBAR[dark ? 'dark' : 'light'].color, symbolColor: TITLEBAR[dark ? 'dark' : 'light'].symbolColor, height: 40 } }),
    webPreferences: {
      preload: path.join(here, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
    },
  });
  win.on('closed', () => {
    win = null;
  });
  win.once('ready-to-show', () => win?.show());
  // No pop-ups, no navigation away from the app.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void win.loadFile(path.join(here, '../renderer/index.html'));
}

const captureDir = !app.isPackaged ? process.env.SKM_CAPTURE : undefined;
app.setName('Rigbox');
if (captureDir) app.setPath('userData', path.join(captureDir, 'userData'));
// A development build next to the installed app: its own data folder, so the two never share a database.
else if (process.env.SKM_DATA) app.setPath('userData', process.env.SKM_DATA);
else {
  // Data lives in %APPDATA%/Rigbox; bring it over from the folder the app used before its rename.
  const appData = app.getPath('appData');
  const dir = path.join(appData, 'Rigbox');
  app.setPath('userData', dir);
  migrateDataDir(path.join(appData, '@skill-manager', 'desktop'), dir);
}

app.whenReady().then(() => {
  device = loadOrCreateDevice(dataDir());
  settings = new SettingsStore(dataDir());
  nearby = new LanDiscovery({ id: device.deviceId, name: device.name, version: app.getVersion() }, (s) => sendTo(win, 'lan:state', s));
  app.on('before-quit', () => nearby.stop());
  // Capture (SKM_LANG=en|vi): the language the screenshots are taken in, set before the window opens.
  if (captureDir && (process.env.SKM_LANG === 'en' || process.env.SKM_LANG === 'vi')) settings.update({ language: process.env.SKM_LANG });
  nativeTheme.themeSource = settings.get().theme;
  db = openIndex();
  manager = new Manager({
    home,
    dataDir: dataDir(),
    deviceId: device.deviceId,
    state: new LocalFileStateStore(path.join(dataDir(), 'state')),
    current,
    rescan: rescanAndNotify,
  });
  updates = new UpdateChecker({
    file: path.join(dataDir(), 'updates.json'),
    packages: () => current().packages,
    refreshMarketplaces: async () => {
      // The official way to pull the Claude marketplaces; skipped when Claude Code is not installed.
      if (!resolveBin('claude')) return;
      const r = await runCli({ bin: 'claude', args: ['plugin', 'marketplace', 'update'] }, 2 * 60_000);
      if (!r.ok) throw new Error(r.output.trim().split(/\r?\n/).pop() || 'failed');
      rescan();
    },
    onChange: () => {
      sendTo(win, 'updates:status', updates.status());
      sendTo(win, 'library:changed', view(current()));
    },
  });
  reviewer = new UpdateReviewer({
    home,
    trees: () => updates.trees(),
    steps: (p) => manager.preview({ kind: 'update', key: p.key }),
  });
  github = new GithubAuth(path.join(dataDir(), 'github.bin'), (a) => sendTo(win, 'github:account', a));
  void github.init().then(() => sendTo(win, 'github:account', github.account()));
  claudeKey = new ClaudeKey(path.join(dataDir(), 'claude-key.bin'));
  void claudeKey.init().then(() => !captureDir && sendTo(win, 'ai:key', claudeKey.state()));
  publisher = new Publisher({
    dataDir: dataDir(),
    github,
    packages: () => current().packages,
    record: (name, ok, command, output) => manager.note('publish', name, ok, command, output),
    // Capture: a repo that already has a README and a marketplace, so the review shows every state.
    readRepo:
      captureDir && process.env.SKM_GH_REPOS
        ? async (full) => ({
            repo: { fullName: full, private: false, defaultBranch: 'main' },
            head: { sha: 'c0ffee', tree: { sha: 'beef' } },
            files: ['README.md', 'LICENSE', '.claude-plugin/marketplace.json'].map((path) => ({ path, mode: '100644', type: 'blob', sha: '0'.repeat(40) })),
          })
        : undefined,
  });
  appUpdater = new AppUpdater((s) => sendTo(win, 'app:update', s));
  registerIpc();
  setMenu(settings.get().language);
  createWindow();
  if (captureDir && win) win.webContents.once('did-finish-load', () => void runCapture(win!, captureDir, process.env.SKM_SCENARIO));

  // Re-scan when an agent's or a project's folders change (an install from the CLI, a skills.sh update…).
  restartWatcher();
  nativeTheme.on('updated', () => applyTheme(settings.get()));

  // Look for updates a little after start, then whenever the last check is a day old.
  const autoCheck = () => {
    if (captureDir || !settings.get().autoCheckUpdates) return;
    if (updates.due(DAY)) void updates.check(false);
    if (Date.now() - appCheckedAt > DAY) {
      appCheckedAt = Date.now();
      void appUpdater.check();
    }
  };
  setTimeout(autoCheck, 10_000);
  setInterval(autoCheck, 60 * 60_000);
});

app.on('window-all-closed', () => {
  db?.close();
  app.quit();
});
