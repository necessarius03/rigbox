import type {
  ActionRequest,
  ActionResult,
  CatalogItem,
  McpCatalogItem,
  McpInstallRequest,
  ClaudeKeyState,
  DraftCheck,
  DraftFile,
  DraftRequest,
  SaveRequest,
  SkillSource,
  EditSaveRequest,
  SkillDraft,
  StudioEngine,
  ImproveRequest,
  ScoreRequest,
  SkillImprovement,
  TriggerScore,
  StudioEngineState,
  CatalogPreview,
  FileChange,
  FileContent,
  HistoryEntry,
  GithubAccount,
  GithubRepo,
  InstallRequest,
  PublishCheck,
  PublishPreview,
  PublishResult,
  PublishTarget,
  ZipResult,
  ScanResult,
  UpdatePreview,
} from '@rigbox/shared';

export interface AppSettings {
  language: 'vi' | 'en';
  theme: 'light' | 'dark' | 'system';
  projects: string[];
  autoCheckUpdates: boolean;
}

export interface NearbyDeviceView {
  id: string;
  name: string;
  os: 'win32' | 'darwin' | 'linux' | 'other';
  version: string;
  address: string;
  reachable: boolean | null;
  ms: number | null;
  lastSeen: number;
}

export interface NearbyState {
  on: boolean;
  until: number | null;
  error: string | null;
  devices: NearbyDeviceView[];
}

export interface AppUpdateState {
  current: string;
  latest: string | null;
  status: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error';
  canInstall: boolean;
  error: string | null;
}

export interface UpdateStatus {
  checkedAt: string | null;
  checking: boolean;
  errors: string[];
}

export interface ProjectsChange {
  settings: AppSettings;
  library: ScanResult;
}

export interface DeviceView {
  deviceId: string;
  name: string;
  createdAt: string;
  indexPath: string;
  dataDir: string;
}

export interface PublishMemory {
  /** "owner/name". */
  repo: string;
  marketplace: boolean;
  at: string;
}

/** What a menu item asks the window to do. */
export type MenuCommand = 'rescan' | 'addProject' | 'library' | 'explore' | 'publish' | 'settings';

export interface Api {
  getLibrary(): Promise<ScanResult>;
  scan(): Promise<ScanResult>;
  search(query: string): Promise<string[]>;
  openPath(path: string): Promise<void>;
  /** Tints the window's caption buttons to match a dialog's overlay. */
  setModal(open: boolean): Promise<void>;
  getDevice(): Promise<DeviceView>;
  getSettings(): Promise<AppSettings>;
  setSettings(patch: Partial<Pick<AppSettings, 'language' | 'theme' | 'autoCheckUpdates'>>): Promise<AppSettings>;
  getNearby(): Promise<NearbyState>;
  /** Looks for other Rigbox devices on the network for a minute, then stops by itself. */
  scanNearby(): Promise<NearbyState>;
  stopNearby(): Promise<NearbyState>;
  onNearby(cb: (s: NearbyState) => void): () => void;
  getUpdateStatus(): Promise<UpdateStatus>;
  /** Pulls the marketplaces, asks GitHub, and rescans; the new library arrives through onLibraryChanged. */
  checkUpdates(): Promise<UpdateStatus>;
  onUpdateStatus(cb: (s: UpdateStatus) => void): () => void;
  /** Rigbox itself. */
  getAppUpdate(): Promise<AppUpdateState>;
  checkAppUpdate(): Promise<AppUpdateState>;
  installAppUpdate(): Promise<void>;
  openReleases(): Promise<void>;
  onAppUpdate(cb: (s: AppUpdateState) => void): () => void;
  /** Opens the application menu at (x, y) in the window (Windows and Linux; macOS has the menu bar). */
  openMenu(x: number, y: number): Promise<void>;
  onMenuCommand(cb: (c: MenuCommand) => void): () => void;
  rebuildIndex(): Promise<ScanResult>;
  listCatalog(source: 'claude' | 'codex' | 'antigravity'): Promise<CatalogItem[]>;
  searchSkillsSh(query: string): Promise<CatalogItem[]>;
  preview(id: string): Promise<CatalogPreview>;
  /** One file of a package being previewed. */
  previewFile(id: string, path: string): Promise<FileContent>;
  /** The exact commands an install would run. */
  installPlan(req: InstallRequest): Promise<string[]>;
  install(req: InstallRequest): Promise<ActionResult>;
  /** The official MCP Registry. */
  searchMcp(query: string): Promise<McpCatalogItem[]>;
  /** What an MCP install would run: the steps, and the command or address the agent will use (values hidden). */
  mcpInstallPlan(req: McpInstallRequest): Promise<{ steps: string[]; run: string }>;
  installMcp(req: McpInstallRequest): Promise<ActionResult>;
  previewAction(req: ActionRequest): Promise<string[]>;
  runAction(req: ActionRequest): Promise<ActionResult>;
  undo(historyId: string): Promise<ActionResult>;
  /** What an update would change, before running it. */
  updatePreview(key: string): Promise<UpdatePreview>;
  updateFile(key: string, path: string): Promise<FileChange>;
  history(): Promise<HistoryEntry[]>;
  dismissFinding(fingerprint: string): Promise<ScanResult>;
  restoreFindings(): Promise<ScanResult>;
  addProject(): Promise<ProjectsChange>;
  removeProject(path: string): Promise<ProjectsChange>;
  onLibraryChanged(cb: (r: ScanResult) => void): () => void;
  /** Your own skills (package keys) and where each was published last. */
  publishList(): Promise<{ keys: string[]; remembered: Record<string, PublishMemory> }>;
  publishCheck(key: string): Promise<PublishCheck>;
  publishPreview(key: string, target: PublishTarget): Promise<PublishPreview>;
  publishFile(key: string, path: string): Promise<FileContent>;
  publish(key: string, target: PublishTarget): Promise<PublishResult>;
  /** Asks where to save, then writes the .zip for claude.ai. */
  exportZip(key: string): Promise<ZipResult>;
  showZip(file: string): Promise<void>;
  /** Rigbox's own GitHub sign-in (device flow). */
  githubAccount(): Promise<GithubAccount>;
  githubSignIn(): Promise<GithubAccount>;
  githubCancel(): Promise<void>;
  githubSignOut(): Promise<GithubAccount>;
  onGithubAccount(cb: (a: GithubAccount) => void): () => void;
  /** Repositories the user installed the Rigbox app on. */
  githubRepos(): Promise<GithubRepo[]>;
  /** A fixed page on github.com: install the app, manage it, revoke it, a new repo (prefilled name), a repo. */
  openGithub(page: 'device' | 'install' | 'manage' | 'authorizations' | 'newRepo' | 'repo', arg?: string): Promise<void>;
  /** The user's Claude API key: whether it is set, never the key. setClaudeKey checks it with Anthropic first. */
  claudeKey(): Promise<ClaudeKeyState>;
  setClaudeKey(key: string): Promise<ClaudeKeyState>;
  clearClaudeKey(): Promise<ClaudeKeyState>;
  onClaudeKey(cb: (k: ClaudeKeyState) => void): () => void;
  /** How the Studio reaches Claude (the installed Claude Code, or the API key), and whether `claude` is installed. */
  studioEngine(): Promise<StudioEngineState>;
  setStudioEngine(engine: StudioEngine): Promise<StudioEngineState>;
  onStudioEngine(cb: (s: StudioEngineState) => void): () => void;
  /** Skill Studio: a draft written by Claude, its check, and saving it as a skill. */
  studioModel(): Promise<string>;
  draftSkill(req: DraftRequest): Promise<SkillDraft>;
  /** A proposed improvement to a skill (nothing is written), and whether its test prompts pick it. */
  improveSkill(req: ImproveRequest): Promise<SkillImprovement>;
  scoreTriggers(req: ScoreRequest): Promise<TriggerScore>;
  cancelDraft(): Promise<void>;
  /** With `key`: checked as the skill saved in place, so its name must stay its folder's. */
  checkDraft(skillMd: string, files: DraftFile[], key?: string): Promise<DraftCheck>;
  saveSkill(req: SaveRequest): Promise<ActionResult>;
  /** An installed skill's files, to edit in place (a skill you made) or to start a copy from. */
  openSkill(key: string): Promise<SkillSource>;
  /** Saves an edited skill over its folder; the old one goes to Rigbox's trash, and undo brings it back. */
  saveSkillEdit(req: EditSaveRequest): Promise<ActionResult>;
  platform: string;
}
