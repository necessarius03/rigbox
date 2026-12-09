import { useCallback, useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { ScanResult } from '@rigbox/shared';
import type { AppSettings, AppUpdateState, ProjectsChange } from '../../preload/api';
import { useActionRunner } from './Actions';
import { CompassIcon, DevicesIcon, GearIcon, GridIcon, MenuIcon, PenIcon, UploadIcon } from './Icons';
import { Devices } from './Devices';
import { Bell, type Focus } from './Notifications';
import { Explore } from './Explore';
import { Library, type Scope } from './Library';
import { Publish } from './Publish';
import { Settings, type SettingsSection } from './Settings';
import { Studio } from './Studio';

type Page = 'library' | 'explore' | 'studio' | 'publish' | 'devices';

const NAV: { page: Page; icon: () => ReactElement; soon?: boolean }[] = [
  { page: 'library', icon: GridIcon },
  { page: 'explore', icon: CompassIcon },
  { page: 'studio', icon: PenIcon },
  { page: 'publish', icon: UploadIcon },
];

function useTheme(theme: AppSettings['theme']) {
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && mq.matches);
      document.documentElement.className = dark ? 't-dark' : 't-light';
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [theme]);
}

export function App() {
  const { t, i18n } = useTranslation();
  const [page, setPage] = useState<Page>('library');
  // The Studio stays mounted once opened, so its request and draft survive a visit to another page.
  const [studioOpened, setStudioOpened] = useState(false);
  // A skill to open in the Studio, from the Library; n tells a second click on the same one apart.
  const [studioSkill, setStudioSkill] = useState<{ key: string; n: number } | null>(null);
  // Settings is a modal over whatever page is open, at one of its sections.
  const [settingsAt, setSettingsAt] = useState<SettingsSection | null>(null);
  useEffect(() => {
    if (page === 'studio') setStudioOpened(true);
  }, [page]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [appUpdate, setAppUpdate] = useState<AppUpdateState | null>(null);
  useEffect(() => {
    void window.api.getAppUpdate().then(setAppUpdate);
    return window.api.onAppUpdate(setAppUpdate);
  }, []);
  const appNews = appUpdate?.status === 'ready' || appUpdate?.status === 'available';
  const [library, setLibrary] = useState<ScanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scope, setScope] = useState<Scope>('all');
  const actions = useActionRunner();
  // A request from the bell or the menu for the Library to show a package or a filter.
  const [focus, setFocus] = useState<Focus | null>(null);
  const focusOn = (f: Omit<Focus, 'n'>) => {
    setPage('library');
    setFocus((old) => ({ ...f, n: (old?.n ?? 0) + 1 }));
  };

  useTheme(settings?.theme ?? 'light');

  useEffect(() => {
    void window.api.getSettings().then((s) => {
      setSettings(s);
      void i18n.changeLanguage(s.language);
    });
    window.api
      .getLibrary()
      .then(setLibrary)
      .catch((e: Error) => setError(e.message));
    return window.api.onLibraryChanged(setLibrary);
  }, [i18n]);

  useEffect(() => {
    document.documentElement.lang = i18n.language;
  }, [i18n.language]);


  const dismiss = (fp: string) => void window.api.dismissFinding(fp).then(setLibrary);
  const projectsChanged = (c: ProjectsChange) => {
    setSettings(c.settings);
    setLibrary(c.library);
    if (scope !== 'all' && scope !== 'user' && !c.library.projects.some((p) => p.key === scope)) setScope('all');
  };

  useEffect(
    () =>
      window.api.onMenuCommand((c) => {
        if (c === 'rescan') void window.api.scan().then(setLibrary);
        else if (c === 'addProject') void window.api.addProject().then((r) => r && projectsChanged(r));
        else if (c === 'settings') setSettingsAt((s) => s ?? 'general');
        else setPage(c);
      }),
  );

  const closeSettings = useCallback(() => setSettingsAt(null), []);
  const changeSettings = async (patch: Partial<Pick<AppSettings, 'language' | 'theme' | 'autoCheckUpdates'>>) => {
    const next = await window.api.setSettings(patch);
    setSettings(next);
    if (patch.language) void i18n.changeLanguage(next.language);
  };


  return (
    <div className="app">
      <nav className="rail" aria-label={t('nav.label')}>
        {/* The title row: on macOS the traffic lights sit here, elsewhere the menu button. */}
        <div className="rail-top">
          {window.api.platform !== 'darwin' && (
            <button
              type="button"
              className="tb-btn"
              title={t('nav.menu')}
              aria-label={t('nav.menu')}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                void window.api.openMenu(Math.round(r.left), Math.round(r.bottom + 2));
              }}
            >
              <MenuIcon />
            </button>
          )}
        </div>
        {NAV.map(({ page: p, icon: Icon, soon }) => (
          <button
            key={p}
            type="button"
            className="rail-item"
            title={soon ? `${t(`nav.${p}`)} · ${t('nav.soon')}` : t(`nav.${p}`)}
            aria-current={page === p ? 'page' : undefined}
            onClick={() => setPage(p)}
          >
            <Icon />
            <span>{t(`nav.${p}`)}</span>
          </button>
        ))}
        <div className="spacer" />
        {/* Nearby devices sits with Settings: a tool for this machine, not a page of the library. */}
        <button type="button" className="rail-item" title={t('nav.devices')} aria-current={page === 'devices' && !settingsAt ? 'page' : undefined} onClick={() => setPage('devices')}>
          <DevicesIcon />
          <span>{t('nav.devices')}</span>
        </button>
        <button type="button" className="rail-item rail-settings" title={t('nav.settings')} aria-current={settingsAt ? 'page' : undefined} aria-haspopup="dialog" onClick={() => setSettingsAt('general')}>
          <GearIcon />
          {appNews && <i className="dot rail-dot" aria-label={t('settings.appNew')} />}
          <span>{t('nav.settings')}</span>
        </button>
      </nav>

      <main className="main">
        <div className="topbar">
          <div className="spacer" />
          <Bell library={library} appUpdate={appUpdate} onFocus={focusOn} />
        </div>
        {page === 'library' && (
          <Library
            library={library}
            error={error}
            scope={scope}
            focus={focus}
            busy={actions.busy}
            onScope={setScope}
            onAction={actions.run}
            onDismiss={dismiss}
            onStudio={(key) => {
              setStudioSkill({ key, n: Date.now() });
              setPage('studio');
            }}
          />
        )}
        {page === 'explore' && <Explore library={library} onUndo={actions.undo} onOpenInLibrary={(key) => focusOn({ key })} />}
        {page === 'publish' && <Publish library={library} />}
        {page === 'devices' && <Devices />}
        {studioOpened && <Studio onUndo={actions.undo} hidden={page !== 'studio'} onSettings={() => setSettingsAt('studio')} open={studioSkill} />}
      </main>
      {settingsAt && settings && (
        <Settings
          settings={settings}
          appUpdate={appUpdate}
          library={library}
          busy={actions.busy}
          onChange={(p) => void changeSettings(p)}
          onLibrary={setLibrary}
          onProjects={projectsChanged}
          onUndo={actions.undo}
          section={settingsAt}
          onSection={setSettingsAt}
          onClose={closeSettings}
        />
      )}
      {actions.ui}
    </div>
  );
}
