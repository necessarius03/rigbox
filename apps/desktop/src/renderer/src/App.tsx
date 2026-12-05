import { useEffect, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { ScanResult } from '@rigbox/shared';
import type { AppSettings, AppUpdateState, ProjectsChange } from '../../preload/api';
import { useActionRunner } from './Actions';
import { CompassIcon, GearIcon, GridIcon, PenIcon, UploadIcon } from './Icons';
import { Explore } from './Explore';
import { Library, type Scope } from './Library';
import { Settings } from './Settings';

type Page = 'library' | 'explore' | 'studio' | 'publish' | 'settings';

const NAV: { page: Page; icon: () => ReactElement; soon?: boolean }[] = [
  { page: 'library', icon: GridIcon },
  { page: 'explore', icon: CompassIcon },
  { page: 'studio', icon: PenIcon, soon: true },
  { page: 'publish', icon: UploadIcon, soon: true },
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

  const changeSettings = async (patch: Partial<Pick<AppSettings, 'language' | 'theme' | 'autoCheckUpdates'>>) => {
    const next = await window.api.setSettings(patch);
    setSettings(next);
    if (patch.language) void i18n.changeLanguage(next.language);
  };


  return (
    <div className="app">
      <div className="drag" />
      <nav className="rail" aria-label={t('nav.label')}>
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
        <button type="button" className="rail-item" title={t('nav.settings')} aria-current={page === 'settings' ? 'page' : undefined} onClick={() => setPage('settings')}>
          <GearIcon />
          {appNews && <i className="dot rail-dot" aria-label={t('settings.appNew')} />}
          <span>{t('nav.settings')}</span>
        </button>
      </nav>

      <main className="main">
        {page === 'library' && (
          <Library
            library={library}
            error={error}
            scope={scope}
            busy={actions.busy}
            onScope={setScope}
            onAction={actions.run}
            onDismiss={dismiss}
          />
        )}
        {page === 'settings' && settings && (
          <Settings
            settings={settings}
            appUpdate={appUpdate}
            library={library}
            busy={actions.busy}
            onChange={(p) => void changeSettings(p)}
            onLibrary={setLibrary}
            onProjects={projectsChanged}
            onUndo={actions.undo}
          />
        )}
        {page === 'explore' && <Explore library={library} onUndo={actions.undo} />}
        {(page === 'studio' || page === 'publish') && (
          <div className="page placeholder">
            <h1>{t(`nav.${page}`)}</h1>
            <p>{t(`placeholder.${page}`)}</p>
            <span className="badge" style={{ width: 'fit-content' }}>{t('nav.soon')}</span>
          </div>
        )}
      </main>
      {actions.ui}
    </div>
  );
}
