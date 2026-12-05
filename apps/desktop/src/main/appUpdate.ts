import { app } from 'electron';
import electronUpdater from 'electron-updater';
import { compareVersions } from '@rigbox/shared';

const { autoUpdater } = electronUpdater;

export const RELEASES = 'https://github.com/necessarius03/rigbox/releases';
const LATEST_API = 'https://api.github.com/repos/necessarius03/rigbox/releases/latest';

export interface AppUpdateState {
  current: string;
  latest: string | null;
  /**
   * idle: not checked yet; none: up to date; available: a newer release to download by hand;
   * downloading / ready: the installer is fetching it / restart to finish.
   */
  status: 'idle' | 'checking' | 'none' | 'available' | 'downloading' | 'ready' | 'error';
  /** Whether this build can replace itself (Windows installer, AppImage). Others get a link. */
  canInstall: boolean;
  error: string | null;
}

/**
 * Updates of Rigbox itself. The Windows installer and the AppImage download the new release and
 * install it on restart. The macOS and .deb builds are not signed or are managed by the system,
 * so they only learn that a release exists and link to it.
 */
export class AppUpdater {
  private state: AppUpdateState;

  constructor(private onChange: (s: AppUpdateState) => void, private f: typeof fetch = fetch) {
    const canInstall = app.isPackaged && (process.platform === 'win32' || (process.platform === 'linux' && !!process.env.APPIMAGE));
    this.state = { current: app.getVersion(), latest: null, status: 'idle', canInstall, error: null };
    if (!canInstall) return;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.on('update-available', (i) => this.set({ status: 'downloading', latest: i.version }));
    autoUpdater.on('update-not-available', () => this.set({ status: 'none' }));
    autoUpdater.on('update-downloaded', (i) => this.set({ status: 'ready', latest: i.version }));
    autoUpdater.on('error', (e) => this.set({ status: 'error', error: e.message.split('\n')[0] ?? 'failed' }));
  }

  get(): AppUpdateState {
    return { ...this.state };
  }

  private set(patch: Partial<AppUpdateState>): void {
    this.state = { ...this.state, error: null, ...patch };
    this.onChange(this.get());
  }

  async check(): Promise<AppUpdateState> {
    // A dev build has no release to compare with.
    if (!app.isPackaged) return this.get();
    if (this.state.status === 'checking' || this.state.status === 'downloading' || this.state.status === 'ready') return this.get();
    this.set({ status: 'checking' });
    if (this.state.canInstall) {
      try {
        await autoUpdater.checkForUpdates(); // the events above set the outcome
        return this.get();
      } catch {
        // A release without latest.yml, for one: still say whether there is a newer one.
      }
    }
    try {
      const res = await this.f(LATEST_API, { signal: AbortSignal.timeout(15_000), headers: { 'user-agent': 'rigbox', accept: 'application/vnd.github+json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const tag = String(((await res.json()) as { tag_name?: string }).tag_name ?? '');
      const newer = (compareVersions(tag, this.state.current) ?? 0) > 0;
      this.set({ status: newer ? 'available' : 'none', latest: tag.replace(/^v/, '') || null });
    } catch (e) {
      this.set({ status: 'error', error: e instanceof Error ? e.message.split('\n')[0]! : String(e) });
    }
    return this.get();
  }

  /** Restarts into the downloaded version. */
  install(): void {
    if (this.state.status === 'ready') autoUpdater.quitAndInstall();
  }
}
