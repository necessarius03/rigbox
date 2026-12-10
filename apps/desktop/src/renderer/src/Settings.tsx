import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AGENT_LABEL, AGENT_PROFILES, AGENTS, type Agent, type HistoryEntry, type ScanResult, type StudioEngine } from '@rigbox/shared';
import type { AppSettings, AppUpdateState, DeviceView, ProjectsChange, UpdateStatus } from '../../preload/api';
import { actionText, AGENT_ICON } from './format';
import { CloseIcon, FolderIcon } from './Icons';
import { inScope } from './Library';
import githubIcon from './assets/github.svg';
import { GithubSignIn, useGithub } from './Github';
import { ClaudeKeyForm, useClaudeKey, useStudioEngine } from './ClaudeKey';
import { PathText } from './PathText';

interface Props {
  settings: AppSettings;
  appUpdate: AppUpdateState | null;
  library: ScanResult | null;
  busy: boolean;
  onChange(patch: Partial<Pick<AppSettings, 'language' | 'theme' | 'autoCheckUpdates'>>): void;
  onLibrary(r: ScanResult): void;
  onProjects(c: ProjectsChange): void;
  onUndo(id: string): void;
  /** Which section is open; the modal reports changes so App can open it at a given one. */
  section: SettingsSection;
  onSection(s: SettingsSection): void;
  onClose(): void;
}

export type SettingsSection = 'general' | 'agents' | 'studio' | 'data';
const SECTIONS: SettingsSection[] = ['general', 'agents', 'studio', 'data'];
const ENGINES: StudioEngine[] = ['claude', 'codex', 'api'];

const samePath = (a: string, b: string) => a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase();

export function Settings({ settings, appUpdate, library, busy, onChange, onLibrary, onProjects, onUndo, section, onSection, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const [device, setDevice] = useState<DeviceView | null>(null);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuiltMsg, setRebuiltMsg] = useState('');
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [updates, setUpdates] = useState<UpdateStatus | null>(null);
  const gh = useGithub();
  const claude = useClaudeKey();
  const engine = useStudioEngine();
  const dialog = useRef<HTMLDivElement>(null);

  // A modal: Esc closes it, focus starts inside and goes back where it was.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.select-list')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      before?.focus();
    };
  }, [onClose]);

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

  const agentRow = (agent: Agent, root: string | undefined) => {
    const count = library?.packages.filter((p) => p.agents.includes(agent)).length ?? 0;
    const icon = AGENT_ICON[agent];
    return (
      <div className="set-row" key={agent}>
        <img src={icon.src} alt="" className={icon.ink ? 'ink' : ''} />
        <div className="label">
          <span>{icon.label}</span>
          {root && (count > 0 || library?.installedAgents?.includes(agent)) ? (
            <>
              <span className="hint">{t('settings.agentCount', { count })}</span>
              <span className="hint mono"><PathText path={root} /></span>
            </>
          ) : (
            <span className="hint">{t('settings.agentMissing')}</span>
          )}
        </div>
      </div>
    );
  };

  // Agents that are not on this machine and have nothing: one line, not a row each.
  const absent = AGENTS.filter((a) => !AGENT_PROFILES[a].alwaysScanned && !library?.installedAgents?.includes(a) && !library?.packages.some((p) => p.agents.includes(a)));
  const projects = library?.projects ?? [];
  const available = library?.findings.filter((f) => f.kind === 'outdated').length ?? 0;
  const fmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' });

  /** A feature planned for a later phase: shown so you know it is coming, not usable yet. */
  const soon = (key: string) => (
    <div className="set-row soon" key={key}>
      <div className="label">
        <span>
          {t(`settings.soon.${key}`)}
          <span className="tag">{t('settings.later')}</span>
        </span>
        <span className="hint wrap">{t(`settings.soon.${key}Hint`)}</span>
      </div>
    </div>
  );
  const sub = (key: string) => <h3 className="pane-sub">{t(key)}</h3>;

  const panes: Record<SettingsSection, ReactNode> = {
    general: (
          <>
            <div className="card">
              <div className="set-row">
                <div className="label">
                  <span>{t('settings.language')}</span>
                  <span className="hint">{t('settings.languageHint')}</span>
                </div>
                <div className="segmented" role="group" aria-label={t('settings.language')}>
                  {(['en', 'vi'] as const).map((l) => (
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
            {sub('settings.updates')}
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
            {sub('settings.thisDevice')}
            <div className="card">
              <div className="set-row">
                <div className="label"><span>{t('settings.device')}</span></div>
                <span className="value">{device?.name}</span>
              </div>
              <div className="set-row">
                <div className="label"><span>{t('settings.deviceId')}</span></div>
                <span className="value mono">{device?.deviceId}</span>
              </div>
            </div>
          </>
    ),
    agents: (
          <>
            <div className="card">
              {AGENTS.filter((a) => !absent.includes(a)).map((a) => agentRow(a, library?.roots[a]))}
              {absent.length > 0 && (
                <div className="set-row">
                  <div className="label">
                    <span>{t('settings.agentsAbsent')}</span>
                    <span className="hint">{absent.map((a) => AGENT_LABEL[a]).join(', ')}</span>
                  </div>
                </div>
              )}
              {soon('agents')}
            </div>
            {sub('settings.accounts')}
            <div className="card">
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
              {soon('team')}
            </div>
          </>
    ),
    studio: (
          <>
            <p className="pane-lead">{t('settings.engineLead')}</p>
            <div className="card" role="radiogroup" aria-label={t('settings.engine')}>
              {engine &&
                ENGINES.map((x) => {
                  const icon = AGENT_ICON[x === 'codex' ? 'codex' : 'claude-code'];
                  const missing = x !== 'api' && !engine.installed[x];
                  return (
                    <button
                      key={x}
                      type="button"
                      role="radio"
                      aria-checked={engine.engine === x}
                      className="set-row engine-opt"
                      onClick={() => void window.api.setStudioEngine(x)}
                    >
                      <img src={icon.src} alt="" className={icon.ink ? 'ink' : ''} />
                      <span className="label">
                        <span>
                          {t(`settings.engines.${x}`)}
                          {x !== 'api' && <span className={missing ? 'tag warn' : 'tag ok'}>{missing ? t('settings.notInstalled') : t('settings.installed')}</span>}
                        </span>
                        <span className="hint wrap">{t(`settings.engineHints.${x}`)}</span>
                      </span>
                      <span className="radio" aria-hidden />
                    </button>
                  );
                })}
            </div>
            <div className="card">
              <div className="set-row">
                <div className="label">
                  <span>{t('settings.apiKey')}</span>
                  <span className="hint wrap">{t('settings.apiKeyHint')}</span>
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
            {sub('settings.next')}
            <div className="card">
              {soon('versions')}
            </div>
          </>
    ),
    data: (
          <>
            {sub('settings.projects')}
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
                      <span className="hint mono"><PathText path={pr.path} /></span>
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
            {sub('settings.history')}
            <div className="card hist">
              {history.length === 0 && (
                <div className="set-row"><div className="label"><span className="hint">{t('settings.historyEmpty')}</span></div></div>
              )}
              {history.slice(0, 20).map((h) => (
                <div className="hist-row" key={h.id} title={h.command ?? ''}>
                  <time dateTime={h.at}>{fmt.format(new Date(h.at))}</time>
                  <span className="what">
                    {actionText(t, h.kind, h.name, true)}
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
            {sub('settings.maintenance')}
            <div className="card">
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
                  {device?.indexPath && <span className="hint mono"><PathText path={device.indexPath} /></span>}
                </div>
                <button type="button" className="btn text" onClick={() => void rebuild()} disabled={rebuilding}>
                  {t('settings.rebuild')}
                </button>
              </div>
            </div>
          </>
    ),
  };

  return (
    <div
      className="modal-scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title" ref={dialog} tabIndex={-1}>
        <nav className="settings-nav" aria-label={t('settings.title')}>
          <h1 id="settings-title">{t('settings.title')}</h1>
          {SECTIONS.map((x) => (
            <button key={x} type="button" aria-current={section === x ? 'page' : undefined} onClick={() => onSection(x)}>
              {t(`settings.${x}`)}
              {x === 'general' && appUpdate && (appUpdate.status === 'ready' || appUpdate.status === 'available') && <i className="dot" />}
            </button>
          ))}
          <p className="meta small nav-foot">{t('settings.lead')}</p>
        </nav>
        <section className="settings-pane" aria-labelledby="settings-pane-title">
          <header>
            <h2 id="settings-pane-title">{t(`settings.${section}`)}</h2>
            <button type="button" className="icon-btn bare" aria-label={t('settings.close')} title={t('settings.close')} onClick={onClose}>
              <CloseIcon />
            </button>
          </header>
          <div className="pane-body">{panes[section]}</div>
        </section>
      </div>
    </div>
  );
}
