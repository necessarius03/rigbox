import type {
  ActionRequest,
  ActionResult,
  CatalogItem,
  CatalogPreview,
  FileChange,
  FileContent,
  HistoryEntry,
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
  repo: string;
  owner: string;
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
  listCatalog(source: 'claude' | 'codex'): Promise<CatalogItem[]>;
  searchSkillsSh(query: string): Promise<CatalogItem[]>;
  preview(id: string): Promise<CatalogPreview>;
  /** One file of a package being previewed. */
  previewFile(id: string, path: string): Promise<FileContent>;
  /** The exact commands an install would run. */
  installPlan(req: InstallRequest): Promise<string[]>;
  install(req: InstallRequest): Promise<ActionResult>;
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
  publishAccount(): Promise<{ state: PublishPreview['account']; login: string | null }>;
  publishPreview(key: string, target: PublishTarget): Promise<PublishPreview>;
  publishFile(key: string, path: string): Promise<FileContent>;
  publish(key: string, target: PublishTarget): Promise<PublishResult>;
  /** Asks where to save, then writes the .zip for claude.ai. */
  exportZip(key: string): Promise<ZipResult>;
  openRepo(url: string): Promise<void>;
  showZip(file: string): Promise<void>;
  platform: string;
}
