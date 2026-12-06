import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HistoryEntry, ScanResult } from '@rigbox/shared';
import type { AppSettings, AppUpdateState, DeviceView, ProjectsChange, UpdateStatus } from '../../preload/api';
import { AGENT_ICON } from './format';
import { CloseIcon, FolderIcon } from './Icons';
import { inScope } from './Library';
import githubIcon from './assets/github.svg';
import { GithubSignIn, useGithub } from './Github';
import { ClaudeKeyForm, useClaudeKey, useStudioEngine } from './ClaudeKey';

interface Props {
  settings: AppSettings;
  appUpdate: AppUpdateState | null;
  library: ScanResult | null;
  busy: boolean;
  onChange(patch: Partial<Pick<AppSettings, 'language' | 'theme' | 'autoCheckUpdates'>>): void;
  onLibrary(r: ScanResult): void;
  onProjects(c: ProjectsChange): void;
  onUndo(id: string): void;
}

const samePath = (a: string, b: string) => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();

export function Settings({ settings, appUpdate, library, busy, onChange, onLibrary, onProjects, onUndo }: Props) {
  const { t, i18n } = useTranslation();
  const [device, setDevice] = useState<DeviceView | null>(null);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuiltMsg, setRebuiltMsg] = useState('');
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [updates, setUpdates] = useState<UpdateStatus | null>(null);
  const gh = useGithub();
  const claude = useClaudeKey();
  const engine = useStudioEngine();

  useEffect(() => {
    void window.api.getDevice().then(setDevice);
    void window.api.getUpdateStatus().then(setUpdates);
    return window.api.onUpdateStatus(setUpdates);
  }, []);
  // History changes after every action, which also rescans; reload it with the library.
  useEffect(() => {
    if (!busy) void window.api.history().then(setHistory);
  }, [library, busy]);

  const rebuild = async () => {
    setRebuilding(true);
    try {
      const r = await window.api.rebuildIndex();
      onLibrary(r);
      setRebuiltMsg(t('settings.rebuilt', { count: r.packages.length }));
    } finally {
      setRebuilding(false);
    }
  };

  const agentRow = (agent: 'claude-code' | 'codex', root: string | undefined) => {
    const count = library?.packages.filter((p) => p.agents.includes(agent)).length ?? 0;
    const icon = AGENT_ICON[agent];
    return (
      <div className="set-row" key={agent}>
        <img src={icon.src} alt="" className={icon.ink ? 'ink' : ''} />
        <div className="label">
          <span>{icon.label}</span>
          <span className="hint mono">{count > 0 && root ? t('settings.agentFound', { count, path: root }) : t('settings.agentMissing')}</span>
        </div>
      </div>
    );
  };

  const projects = library?.projects ?? [];
  const available = library?.findings.filter((f) => f.kind === 'outdated').length ?? 0;
  const fmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' });

  return (
    <div className="page fill">
      <header className="page-head">
        <div>
          <h1>{t('settings.title')}</h1>
          <p className="lead">{t('settings.lead')}</p>
        </div>
      </header>
      <div className="scroll-area">
        <div className="settings">
          <div className="col">
          <section className="group">
            <h2>{t('settings.general')}</h2>
            <div className="card">
              <div className="set-row">
                <div className="label">
                  <span>{t('settings.language')}</span>
                  <span className="hint">{t('settings.languageHint')}</span>
                </div>
                <div className="segmented" role="group" aria-label={t('settings.language')}>
                  {(['vi', 'en'] as const).map((l) => (
                    <button key={l} type="button" aria-pressed={settings.language === l} onClick={() => onChange({ language: l })}>
                      {l === 'vi' ? 'Tiếng Việt' : 'English'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="set-row">
                <div className="label">
                  <span>{t('settings.theme')}</span>
                </div>
                <div className="segmented" role="group" aria-label={t('settings.theme')}>
                  {(['light', 'dark', 'system'] as const).map((th) => (
                    <button key={th} type="button" aria-pressed={settings.theme === th} onClick={() => onChange({ theme: th })}>
                      {t(`settings.themes.${th}`)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          <section className="group">
            <h2>{t('settings.updates')}</h2>
            <div className="card">
              {appUpdate && (
                <div className="set-row">
                  <div className="label">
                    <span>Rigbox {appUpdate.current}</span>
                    <span className={appUpdate.status === 'error' ? 'hint warn-text' : 'hint'}>
                      {t(`settings.app.${appUpdate.status}`, { version: appUpdate.latest ?? '', error: appUpdate.error ?? '' })}
                    </span>
                  </div>
                  {appUpdate.status === 'ready' ? (
                    <button type="button" className="btn primary" onClick={() => void window.api.installAppUpdate()}>
                      {t('settings.appRestart')}
                    </button>
                  ) : appUpdate.status === 'available' ? (
                    <button type="button" className="btn text" onClick={() => void window.api.openReleases()}>
                      {t('settings.appDownload')}
                    </button>
                  ) : null}
                </div>
              )}
              <div className="set-row">
                <div className="label">
                  <span>{t('settings.autoCheck')}</span>
                  <span className="hint">{t('settings.autoCheckHint')}</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  className="switch"
                  aria-checked={settings.autoCheckUpdates}
                  aria-label={t('settings.autoCheck')}
                  onClick={() => onChange({ autoCheckUpdates: !settings.autoCheckUpdates })}
                >
                  <span />
                </button>
              </div>
              <div className="set-row">
                <div className="label">
                  <span>
                    {updates?.checkedAt ? (available ? t('settings.available', { count: available }) : t('settings.upToDate')) : t('settings.neverChecked')}
                  </span>
                  <span className="hint">
                    {updates?.checkedAt ? `${t('settings.lastChecked', { time: fmt.format(new Date(updates.checkedAt)) })} · ` : ''}
                    {t('settings.checkHint')}
                  </span>
                  {updates && updates.errors.length > 0 && (
                    <span className="hint warn-text">{t('settings.checkErrors', { list: updates.errors.join('; ') })}</span>
                  )}
                </div>
                {/* One button for both: Rigbox itself and what it manages. */}
                <button
                  type="button"
                  className="btn text"
                  disabled={updates?.checking || appUpdate?.status === 'checking'}
                  onClick={() => {
                    void window.api.checkUpdates();
                    void window.api.checkAppUpdate();
                  }}
                >
                  {updates?.checking || appUpdate?.status === 'checking' ? t('settings.checking') : t('settings.checkNow')}
                </button>
              </div>
            </div>
          </section>

          <section className="group">
            <h2>{t('settings.agents')}</h2>
            <div className="card">
              {agentRow('claude-code', library?.roots.claude)}
              {agentRow('codex', library?.roots.codex)}
              <div className="set-row">
                <img src={githubIcon} alt="" className="ink" />
                <div className="label">
                  <span>{t('settings.github')}</span>
                  <span className="hint">{t('settings.githubHint')}</span>
                  {gh.account?.status === 'signed_in' && (
                    <span className="f-actions">
                      <button type="button" onClick={() => void window.api.openGithub('install')}>{t('github.chooseRepos')}</button>
                      <button type="button" onClick={() => void window.api.openGithub('authorizations')}>{t('github.revoke')}</button>
                    </span>
                  )}
                  {gh.account && gh.account.status !== 'signed_in' && gh.account.status !== 'signed_out' && <GithubSignIn gh={gh} />}
                </div>
                {gh.account?.status === 'signed_in' && (
                  <>
                    <span className="value mono">{gh.account.login}</span>
                    <button type="button" className="btn text" onClick={gh.signOut}>{t('github.signOut')}</button>
                  </>
                )}
                {gh.account?.status === 'signed_out' && (
                  <button type="button" className="btn text" onClick={gh.signIn}>{t('github.signIn')}</button>
                )}
              </div>
            </div>
          </section>

          <section className="group">
            <h2>{t('settings.data')}</h2>
            <div className="card">
              <div className="set-row">
                <div className="label"><span>{t('settings.device')}</span></div>
                <span className="value">{device?.name}</span>
              </div>
              <div className="set-row">
                <div className="label"><span>{t('settings.deviceId')}</span></div>
                <span className="value mono">{device?.deviceId}</span>
              </div>
              <div className="set-row">
                <div className="label">
                  <span>{t('settings.dismissed')}</span>
                  <span className="hint">{t('settings.dismissedCount', { count: library?.dismissedCount ?? 0 })}</span>
                </div>
                <button
                  type="button"
                  className="btn text"
                  disabled={!library?.dismissedCount}
                  onClick={() => void window.api.restoreFindings().then(onLibrary)}
                >
                  {t('settings.restore')}
                </button>
              </div>
              <div className="set-row">
                <div className="label">
                  <span>{t('settings.index')}</span>
                  <span className="hint">{rebuiltMsg || t('settings.indexHint')}</span>
                  <span className="hint mono">{device?.indexPath}</span>
                </div>
                <button type="button" className="btn text" onClick={() => void rebuild()} disabled={rebuilding}>
                  {t('settings.rebuild')}
                </button>
              </div>
            </div>
          </section>
          <section className="group">
            <h2>{t('settings.ai')}</h2>
            <div className="card">
              {engine && (
                <div className="set-row">
                  <div className="label">
                    <span>{t('settings.engine')}</span>
                    <span className={engine.engine === 'cli' && !engine.cli ? 'hint warn-text' : 'hint'}>
                      {engine.engine === 'api' ? t('settings.engineApiHint') : engine.cli ? t('settings.engineCliHint') : t('settings.engineNoCli')}
                    </span>
                  </div>
                  <div className="segmented" role="group" aria-label={t('settings.engine')}>
                    {(['cli', 'api'] as const).map((x) => (
                      <button key={x} type="button" aria-pressed={engine.engine === x} onClick={() => void window.api.setStudioEngine(x)}>
                        {t(`settings.engines.${x}`)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="set-row">
                <div className="label">
                  <span>{t('settings.apiKey')}</span>
                  <span className="hint">{t('settings.apiKeyHint')}</span>
                  {claude.key && !claude.key.set && <ClaudeKeyForm onSaved={claude.setKey} />}
                  {claude.key?.set && !claude.key.saved && <span className="hint">{t('ai.notSaved')}</span>}
                </div>
                {claude.key?.set && (
                  <>
                    <span className="value mono">{t('ai.set', { last4: claude.key.last4 })}</span>
                    <button type="button" className="btn text" onClick={() => void window.api.clearClaudeKey().then(claude.setKey)}>{t('ai.remove')}</button>
                  </>
                )}
              </div>
            </div>
          </section>
          </div>

          <div className="col">
          <section className="group">
            <h2>{t('settings.projects')}</h2>
            <div className="card">
              {projects.length === 0 && (
                <div className="set-row">
                  <div className="label"><span className="hint">{t('settings.noProjects')}</span></div>
                </div>
              )}
              {projects.map((pr) => {
                const added = settings.projects.find((p) => samePath(p, pr.path));
                const count = library?.packages.filter((p) => inScope(p, pr.key)).length ?? 0;
                return (
                  <div className="set-row" key={pr.key}>
                    <FolderIcon />
                    <div className="label">
                      <span>
                        {pr.name} <span className="hint">· {t('settings.projectCount', { count })}</span>
                      </span>
                      <span className="hint mono">{pr.path}</span>
                      {!added && <span className="hint">{t('settings.discovered')}</span>}
                    </div>
                    {added && (
                      <button
                        type="button"
                        className="icon-btn bare"
                        aria-label={t('settings.removeProjectNamed', { name: pr.name })}
                        title={t('settings.removeProject')}
                        onClick={() => void window.api.removeProject(added).then(onProjects)}
                      >
                        <CloseIcon />
                      </button>
                    )}
                  </div>
                );
              })}
              <div className="set-row">
                <div className="label">
                  <button type="button" className="link plain" onClick={() => void window.api.addProject().then(onProjects)}>
                    + {t('settings.addProject')}
                  </button>
                  <span className="hint">{t('settings.projectsHint')}</span>
                </div>
              </div>
            </div>
          </section>

          <section className="group">
            <h2>{t('settings.history')}</h2>
            <div className="card hist">
              {history.length === 0 && (
                <div className="set-row"><div className="label"><span className="hint">{t('settings.historyEmpty')}</span></div></div>
              )}
              {history.slice(0, 20).map((h) => (
                <div className="hist-row" key={h.id} title={h.command ?? ''}>
                  <time dateTime={h.at}>{fmt.format(new Date(h.at))}</time>
                  <span className="what">
                    {t(`action.done.${h.kind}`, { name: h.name })}
                  </span>
                  {!h.ok && <span className="pill fail-tag">{t('settings.failedTag')}</span>}
                  {h.undoable && (
                    <button type="button" className="btn text" disabled={busy} onClick={() => onUndo(h.id)}>
                      {t('action.undo')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>


          </div>
        </div>
      </div>
    </div>
  );
}
