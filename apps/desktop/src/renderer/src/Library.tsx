import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { actionsFor, AGENT_LABEL, AGENT_PROFILES, AGENTS, DESTRUCTIVE, type ActionKind, type Agent, type Finding, type InstalledPackage, type ScanResult } from '@rigbox/shared';
import type { RunAction } from './Actions';
import { actionText, AGENT_ICON, bySeverity, findingShort, findingText, mcpLine, sourceLabel, statusOf, worstByPackage } from './format';
import { MoreIcon, PenIcon, SearchIcon } from './Icons';
import type { Focus } from './Notifications';
import { Select } from './Select';
import { UpdateReview } from './UpdateReview';
import { PathText } from './PathText';

type Filter = 'all' | 'mcp' | 'attention' | 'updates';
/** 'all', 'user', or a project key. */
export type Scope = string;

const sevRank = (s?: Finding['severity']) => (s === 'high' ? 0 : s === 'warn' ? 1 : s === 'info' ? 2 : 3);
const FILTERS: Filter[] = ['all', 'mcp', 'attention', 'updates'];
const AGENT_ICONS_SHOWN = 3;

interface Props {
  library: ScanResult | null;
  error: string | null;
  scope: Scope;
  focus: Focus | null;
  busy: boolean;
  onScope(s: Scope): void;
  onAction: RunAction;
  onDismiss(fingerprint: string): void;
  /** Opens a skill in the Studio: in place if you made it, else as a copy. */
  onStudio(key: string): void;
}

/** Things the user can act on first, read-only copies after, MCP servers last. */
const KIND_RANK = { plugin: 0, skill: 1, mcp: 2 } as const;
const order = (a: InstalledPackage, b: InstalledPackage) =>
  Number(a.kind === 'mcp') - Number(b.kind === 'mcp') || Number(a.readOnly) - Number(b.readOnly) || KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.name.localeCompare(b.name);

export const inScope = (p: InstalledPackage, scope: Scope) =>
  scope === 'all' ? true : scope === 'user' ? !p.project : p.project?.key === scope;

export function Library({ library, error, scope, focus, busy, onScope, onAction, onDismiss, onStudio }: Props) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<Filter>('all');
  // One agent, or every one. A menu, not tabs: thirteen agents do not fit in a row.
  const [agent, setAgent] = useState<'all' | Agent>('all');
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Set<string> | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const scopeLabel = useId();
  // Updates go through a review of what changes; several are reviewed one after the other.
  const [reviewing, setReviewing] = useState<{ key: string; name: string }[] | null>(null);

  const all = library?.packages ?? [];
  const scoped = useMemo(() => all.filter((p) => inScope(p, scope)), [all, scope]);
  const packages = useMemo(() => (agent === 'all' ? scoped : scoped.filter((p) => p.agents.includes(agent))), [scoped, agent]);
  const perAgent = useMemo(() => Object.fromEntries(AGENTS.map((a) => [a, scoped.filter((p) => p.agents.includes(a)).length])) as Record<Agent, number>, [scoped]);
  // Agents with something here, and Claude Code and Codex always.
  const agentsShown = AGENTS.filter((a) => AGENT_PROFILES[a].alwaysScanned || perAgent[a] > 0);
  const findings = useMemo(() => [...(library?.findings ?? [])].sort(bySeverity), [library]);
  // An update is news, not a problem: it gets its own tab and tag, not the attention dot.
  const worst = useMemo(() => worstByPackage(findings.filter((f) => f.kind !== 'outdated')), [findings]);
  const outdated = useMemo(() => new Set(findings.filter((f) => f.kind === 'outdated').flatMap((f) => f.targets)), [findings]);

  // Ctrl/Cmd+K focuses search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Full-text search in the index, plus a plain match on names and sources.
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits(null);
      return;
    }
    let live = true;
    const id = setTimeout(() => {
      void window.api.search(q).then((keys) => {
        if (!live) return;
        const lower = q.toLowerCase();
        const extra = all
          .filter((p) => p.key.includes(lower) || sourceLabel(t, p).toLowerCase().includes(lower) || p.project?.name.toLowerCase().includes(lower) || mcpLine(p).toLowerCase().includes(lower))
          .map((p) => p.key);
        setHits(new Set([...keys, ...extra]));
      });
    }, 120);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [query, all, t]);

  const counts = useMemo(
    () => ({
      all: packages.length,
      mcp: packages.filter((p) => p.kind === 'mcp').length,
      attention: packages.filter((p) => worst.has(p.key)).length,
      updates: packages.filter((p) => outdated.has(p.key)).length,
    }),
    [packages, worst, outdated],
  );

  const rows = useMemo(
    () =>
      packages
        .filter((p) =>
          filter === 'all' ? true : filter === 'attention' ? worst.has(p.key) : filter === 'updates' ? outdated.has(p.key) : p.kind === 'mcp',
        )
        .filter((p) => !hits || hits.has(p.key))
        .sort(
          (a, b) =>
            // Updates first: they are what is new.
            Number(outdated.has(b.key)) - Number(outdated.has(a.key)) ||
            (filter === 'attention' ? sevRank(worst.get(a.key)) - sevRank(worst.get(b.key)) : 0) ||
            order(a, b),
        ),
    [packages, filter, hits, worst, outdated],
  );

  // The updates tab goes away once everything is up to date; the MCP tab is there only when there are servers.
  const shown = (f: Filter) => (f !== 'updates' && f !== 'mcp') || counts[f] > 0;
  useEffect(() => {
    if (!shown(filter)) setFilter('all');
    if (agent !== 'all' && !agentsShown.includes(agent)) setAgent('all');
  });

  // A filter, scope or search that hides the selected item moves the detail to the first row.
  // Not on every change of rows: "see other copies" may select a copy the filter hides.
  useEffect(() => {
    if (selected && !rows.some((p) => p.key === selected)) setSelected(null);
  }, [filter, agent, scope, hits]);

  // The bell picked a package or a filter: show it, whatever the search or scope hid.
  useEffect(() => {
    if (!focus) return;
    setQuery('');
    if (focus.filter) setFilter(focus.filter);
    if (focus.key) {
      const p = all.find((x) => x.key === focus.key);
      if (p && !inScope(p, scope)) onScope('all');
      if (p && agent !== 'all' && !p.agents.includes(agent)) setAgent('all');
      if (!focus.filter) setFilter('all');
      setSelected(focus.key);
    }
  }, [focus?.n]);

  const current = all.find((p) => p.key === selected) ?? rows[0] ?? null;
  const loose = findings.filter((f) => f.targets.length === 0 && (scope === 'all' || (f.params.project ?? '') === (scope === 'user' ? '' : scope)));

  return (
    <div className="page fill">
      <header className="page-head">
        <div>
          <h1>{t('library.title')}</h1>
          <p className="lead">{library ? t('library.lead', { count: all.length }) : '…'}</p>
        </div>
        <label className="search">
          <SearchIcon />
          <span className="sr-only">{t('library.searchLabel')}</span>
          <input ref={searchRef} type="search" placeholder={t('library.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
          <span className="kbd mono">{window.api.platform === 'darwin' ? '⌘K' : 'Ctrl K'}</span>
        </label>
      </header>

      {error && <div className="note high">{t('error.generic', { message: error })}</div>}

      <div className="filters">
        <div className="segmented" role="tablist" aria-label={t('library.title')}>
          {FILTERS.filter(shown).map((f) => (
            <button key={f} type="button" role="tab" data-tab={f} aria-selected={filter === f} onClick={() => setFilter(f)}>
              {f === 'attention' && counts.attention > 0 && <i className="dot" aria-hidden />}
              {t(`library.filters.${f}`)}
              <span className="count">{counts[f]}</span>
            </button>
          ))}
        </div>
        {filter === 'updates' && rows.length > 0 && (
          <button
            type="button"
            className="btn small primary"
            disabled={busy}
            onClick={() => setReviewing(rows.filter((p) => actionsFor(p).includes('update')).map((p) => ({ key: p.key, name: p.name })))}
          >
            {t('library.updateAll', { count: rows.length })}
          </button>
        )}
        {/* One agent, or all: icons, named in their tooltip; the pressed one again shows every agent. */}
        <div className="segmented agent-filter" role="group" aria-label={t('library.cols.agents')} data-filter="agent">
          <button type="button" aria-pressed={agent === 'all'} onClick={() => setAgent('all')} title={t('library.allAgents', { count: scoped.length })}>
            {t('library.filters.all')}
          </button>
          {agentsShown.map((a) => (
            <button
              key={a}
              type="button"
              data-agent={a}
              aria-pressed={agent === a}
              aria-label={`${AGENT_LABEL[a]} · ${perAgent[a]}`}
              title={`${AGENT_LABEL[a]} · ${perAgent[a]}`}
              onClick={() => setAgent(agent === a ? 'all' : a)}
            >
              <img src={AGENT_ICON[a].src} alt="" className={AGENT_ICON[a].ink ? 'ink' : ''} />
            </button>
          ))}
        </div>
        {(library?.projects.length ?? 0) > 0 && (
          <div className="field-inline">
            <span id={scopeLabel}>{t('detail.scope')}</span>
            <Select
              labelledBy={scopeLabel}
              value={scope}
              onChange={onScope}
              options={[
                { value: 'all', label: t('scope.all') },
                { value: 'user', label: t('scope.user') },
                ...library!.projects.map((p) => ({ value: p.key, label: t('scope.project', { name: p.name }) })),
              ]}
            />
          </div>
        )}
      </div>

      <div className="lib">
        <section className="card table" aria-label={t('library.title')}>
          <div className="thead">
            <span>{t('library.cols.name')}</span>
            <span>{t('library.cols.source')}</span>
            <span>{t('library.cols.version')}</span>
            <span>{t('library.cols.agents')}</span>
            <span>{t('library.cols.status')}</span>
          </div>
          <div className="tbody" role="listbox" aria-label={t('library.title')}>
            {rows.map((p) => (
              <Row key={p.key} p={p} severity={worst.get(p.key)} outdated={outdated.has(p.key)} selected={current?.key === p.key} showProject={scope === 'all'} onPick={() => setSelected(p.key)} />
            ))}
            {rows.length === 0 && library && <div className="empty">{packages.length ? t('library.empty') : t('library.emptyAll')}</div>}
            {/* Findings that are not about one package (broken links, unreadable files). */}
            {(filter === 'attention' || filter === 'all') && !hits &&
              loose.map((f) => (
                <Issue key={f.fingerprint} f={f} loose>
                    {f.kind === 'broken_link' && (
                      <button type="button" disabled={busy} onClick={() => onAction({ kind: 'remove_broken_link', fingerprint: f.fingerprint }, f.params.name ?? '')}>
                        {t('findingAction.removeLink')}
                      </button>
                    )}
                    <button type="button" onClick={() => onDismiss(f.fingerprint)}>{t('findingAction.dismiss')}</button>
                </Issue>
              ))}
          </div>
        </section>
        <Detail
          p={current}
          all={all}
          findings={findings.filter((f) => current && f.targets.includes(current.key))}
          busy={busy}
          onAction={onAction}
          onDismiss={onDismiss}
          onSelect={setSelected}
          onUpdate={(p) => setReviewing([{ key: p.key, name: p.name }])}
          onStudio={onStudio}
        />
      </div>
      {reviewing && <UpdateReview queue={reviewing} onClose={() => setReviewing(null)} />}
    </div>
  );
}

interface RowProps {
  p: InstalledPackage;
  severity?: Finding['severity'];
  outdated: boolean;
  selected: boolean;
  showProject: boolean;
  onPick(): void;
}

function Row({ p, severity, outdated, selected, showProject, onPick }: RowProps) {
  const { t } = useTranslation();
  const status = statusOf(p);
  // A plugin without skills (a Codex plugin that only brings an app or tools) is just "Plugin".
  const sub =
    p.kind === 'plugin'
      ? p.skills.length ? `${t('kind.plugin')} · ${t('library.skills', { count: p.skills.length })}` : t('kind.plugin')
      : p.kind === 'mcp' ? `${t('kind.mcp')} · ${t(`mcp.transport.${p.mcp?.transport ?? 'stdio'}`)}` : t('kind.skill');
  return (
    <button type="button" role="option" aria-selected={selected} className="row" onClick={onPick}>
      <span className="name">
        <b>
          {severity && <i className={`dot ${severity}`} aria-hidden />}
          {p.name}
          {showProject && p.project && <span className="tag">{p.project.name}</span>}
          {outdated && <span className="tag update">{t('library.updateTag')}</span>}
        </b>
        <small>{sub}</small>
      </span>
      <span className="src">{sourceLabel(t, p)}</span>
      <span className="ver mono">{p.version ?? (p.commit ? p.commit.slice(0, 7) : '—')}</span>
      <span className="agents" title={p.agents.length > AGENT_ICONS_SHOWN ? p.agents.map((a) => AGENT_ICON[a].label).join(', ') : undefined}>
        {/* The column fits three icons; the rest are counted, and named in the detail panel. */}
        {p.agents.slice(0, p.agents.length > AGENT_ICONS_SHOWN ? AGENT_ICONS_SHOWN - 1 : AGENT_ICONS_SHOWN).map((a) => (
          <img key={a} src={AGENT_ICON[a].src} alt={AGENT_ICON[a].label} title={AGENT_ICON[a].label} className={AGENT_ICON[a].ink ? 'ink' : ''} />
        ))}
        {p.agents.length > AGENT_ICONS_SHOWN && <span className="more">+{p.agents.length - AGENT_ICONS_SHOWN + 1}</span>}
      </span>
      <span className={`pill ${status === 'readOnly' ? 'ro' : status}`} title={p.kind === 'mcp' && status === 'pending' ? t('mcp.pendingHint') : undefined}>{t(`status.${status}`)}</span>
    </button>
  );
}

interface DetailProps {
  p: InstalledPackage | null;
  all: InstalledPackage[];
  findings: Finding[];
  busy: boolean;
  onAction: RunAction;
  onDismiss(fingerprint: string): void;
  onSelect(key: string): void;
  onUpdate(p: InstalledPackage): void;
  onStudio(key: string): void;
}

function Detail({ p, all, findings, busy, onAction, onDismiss, onSelect, onUpdate, onStudio }: DetailProps) {
  const { t } = useTranslation();
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const menuButton = useRef<HTMLButtonElement>(null);
  const menuItems = () => [...(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];

  useEffect(() => setMenu(false), [p?.key]);
  // Keyboard users land on the first item, as in a native menu.
  useEffect(() => {
    if (menu) menuItems()[0]?.focus();
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) {
        if (e.key !== 'Escape') return;
        setMenu(false);
        menuButton.current?.focus();
      } else if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', close);
    };
  }, [menu]);

  if (!p) return <aside className="card detail detail-empty">{t('detail.pick')}</aside>;
  const who = p.sourceKind === 'claude_ai_synced' ? 'claude.ai' : p.sourceKind === 'antigravity_builtin' ? 'Antigravity' : 'Codex';
  const actions = actionsFor(p);
  const toggle = actions.find((a) => a === 'enable' || a === 'disable');
  const canUpdate = findings.some((f) => f.kind === 'outdated') && actions.includes('update');
  const fixLink = findings.some((f) => f.kind === 'missing_link') && actions.includes('link_claude');
  const others = actions.filter((a) => a !== toggle && !DESTRUCTIVE.has(a));
  const removals = actions.filter((a) => DESTRUCTIVE.has(a));
  const scopeText = p.project ? t(`scope.label.${p.scope}`, { name: p.project.name }) : t('scope.label.user');
  const open = () => void window.api.openPath(p.installPath);
  const isMcp = p.kind === 'mcp';
  const inPlace = p.sourceKind === 'local' && !p.readOnly;
  const act = (a: ActionKind) => {
    setMenu(false);
    if (a === 'update') return onUpdate(p);
    onAction({ kind: a, key: p.key }, p.name);
  };

  return (
    <aside className="card detail" aria-label={p.name}>
      <div className="detail-head">
        <div className="grow">
          <div className="kind">{t(`kind.${p.kind}`)}</div>
          <h2>{p.name}</h2>
          <div className="src">{sourceLabel(t, p)}</div>
        </div>
        {toggle && (
          <button
            type="button"
            role="switch"
            className="switch"
            aria-checked={toggle === 'disable'}
            aria-label={t('detail.toggle')}
            title={actionText(t, toggle)}
            disabled={busy}
            onClick={() => act(toggle)}
          >
            <span />
          </button>
        )}
        <div className="menu-wrap" ref={menuRef}>
          <button ref={menuButton} type="button" className="icon-btn bare" aria-label={canUpdate ? t('detail.moreUpdate') : t('detail.more')} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <MoreIcon />
            {/* An update waits in this menu. */}
            {canUpdate && <i className="dot more-dot" aria-hidden />}
          </button>
          {menu && (
            <div
              className="menu"
              role="menu"
              aria-label={t('detail.more')}
              onKeyDown={(e) => {
                const items = menuItems();
                const i = items.indexOf(document.activeElement as HTMLButtonElement);
                const go = (n: number) => { e.preventDefault(); items[(n + items.length) % items.length]?.focus(); };
                if (e.key === 'ArrowDown') go(i + 1);
                else if (e.key === 'ArrowUp') go(i - 1);
                else if (e.key === 'Home') go(0);
                else if (e.key === 'End') go(items.length - 1);
                else if (e.key === 'Tab') setMenu(false);
              }}
            >
              {others.map((a) => (
                <button key={a} type="button" role="menuitem" className={a === 'update' && canUpdate ? 'has-news' : undefined} disabled={busy} onClick={() => act(a)}>
                  {actionText(t, a)}
                  {a === 'update' && canUpdate && <i className="dot" aria-label={t('detail.updateReady')} />}
                </button>
              ))}
              <button type="button" role="menuitem" onClick={() => { setMenu(false); open(); }}>{t(isMcp ? 'detail.showFile' : 'detail.openFolder')}</button>
              {removals.length > 0 && <hr />}
              {removals.map((a) => (
                <button key={a} type="button" role="menuitem" className="danger" disabled={busy} onClick={() => act(a)}>{actionText(t, a)}</button>
              ))}
            </div>
          )}
        </div>
      </div>

      {isMcp ? (
        // What the agent runs (or connects to) is the most useful fact about a server: shown whole.
        <pre className="mcp-cmd mono" aria-label={t(p.mcp?.url ? 'mcp.url' : 'mcp.command')}>{mcpLine(p) || '—'}</pre>
      ) : (
        <p>{p.description || t('detail.noDescription')}</p>
      )}
      {p.kind === 'skill' && (
        // A skill you made opens to edit in place; any other opens as a copy to save as your own.
        <div className="btn-row detail-studio">
          <button type="button" className="btn small" disabled={busy} title={inPlace ? undefined : t('detail.copyHint')} onClick={() => onStudio(p.key)}>
            <PenIcon />
            {inPlace ? t('detail.editInStudio') : t('detail.copyToStudio')}
          </button>
        </div>
      )}
      <dl>
        {/* What needs doing sits with the facts it is about: a label, a short line, small actions. */}
        {findings.map((f) => (
          <FindingRow key={f.fingerprint} f={f}>
            {f.kind === 'missing_link' && fixLink && (
              <button type="button" className="strong" disabled={busy} onClick={() => act('link_claude')}>
                {t('findingAction.fixLink')}
              </button>
            )}
            {/* A duplicate: jump to the other copies to choose which one to remove. */}
            {f.kind === 'duplicate' &&
              f.targets
                .filter((k) => k !== p.key)
                .map((k) => {
                  const other = all.find((x) => x.key === k);
                  return other ? (
                    <button key={k} type="button" className="strong" onClick={() => onSelect(k)}>
                      {t('findingAction.seeOther', { name: other.name })}
                    </button>
                  ) : null;
                })}
            <button type="button" onClick={() => onDismiss(f.fingerprint)}>{t('findingAction.dismiss')}</button>
          </FindingRow>
        ))}
        {p.readOnly && (
          <>
            <dt>{t('detail.access')}</dt>
            <dd className="plain">{t('detail.readOnlyShort', { who })}</dd>
          </>
        )}
        {isMcp && p.sourceKind === 'claude_config' && p.enabled !== null && (
          <>
            <dt>{t('library.cols.status')}</dt>
            <dd className="plain">{t(`status.${p.enabled ? 'on' : 'off'}`)} · {t('mcp.onOffClaude')}</dd>
          </>
        )}
        {isMcp && p.enabled === null && (
          <>
            <dt>{t('library.cols.status')}</dt>
            <dd className="plain">{t('mcp.pendingHint')}</dd>
          </>
        )}
        {isMcp && p.mcp && (
          <>
            <dt>{t('mcp.transportLabel')}</dt>
            <dd>{t(`mcp.transport.${p.mcp.transport}`)}</dd>
            {p.mcp.envKeys.length > 0 && (
              <>
                <dt>{t('mcp.env')}</dt>
                <dd className="mono">{p.mcp.envKeys.join(', ')}</dd>
              </>
            )}
          </>
        )}
        <dt>{t('detail.scope')}</dt>
        <dd>{scopeText}</dd>
        <dt>{t(isMcp ? 'mcp.declaredIn' : 'detail.path')}</dt>
        <dd>
          <button type="button" className="link mono" title={t(isMcp ? 'detail.showFile' : 'detail.openFolder')} onClick={open}><PathText path={p.installPath} /></button>
        </dd>
        {p.version && (
          <>
            <dt>{t('detail.version')}</dt>
            <dd className="mono">{p.version}</dd>
          </>
        )}
        {p.commit && (
          <>
            <dt>{t('detail.commit')}</dt>
            <dd className="mono">{p.commit.slice(0, 12)}</dd>
          </>
        )}
        {p.originRepo && (
          <>
            <dt>{t('detail.origin')}</dt>
            <dd className="mono">{p.originRepo}</dd>
          </>
        )}
        <dt>{t('detail.agents')}</dt>
        <dd>{p.agents.map((a) => AGENT_ICON[a].label).join(', ')}</dd>
      </dl>
      {p.kind === 'plugin' && p.skills.length > 0 && (
        <div className="skill-list">
          <h3>{t('detail.skills')}</h3>
          {p.skills.map((s) => (
            <div key={s.relPath}>
              <b>{s.name}</b>
              <span>{s.description || t('detail.noDescription')}</span>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}

/** A finding that is about no single package, as a row of the list: the sentence and small text actions. */
function Issue({ f, children }: { f: Finding; loose?: boolean; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="issue">
      <p>{findingText(t, f)}</p>
      <div className="f-actions">{children}</div>
    </div>
  );
}

/** A finding as a row of the detail's facts: what it is about, a short line in its colour, the actions. */
function FindingRow({ f, children }: { f: Finding; children: ReactNode }) {
  const { t } = useTranslation();
  const tone = f.kind === 'outdated' ? 'update' : f.severity;
  return (
    <>
      <dt>{t(`findingLabel.${f.kind}`)}</dt>
      <dd className="finding">
        <span className={`f-line ${tone}`} title={findingText(t, f)}>{findingShort(t, f)}</span>
        {/* A skill inside a plugin: its description is not the one shown above, so quote it. */}
        {f.kind === 'weak_description' && f.params.description && <span className="f-quote">“{f.params.description}”</span>}
        <span className="f-actions">{children}</span>
      </dd>
    </>
  );
}

