import { useEffect, useId, useMemo, useState } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  AGENT_PROFILES,
  AGENTS,
  MCP_NAME,
  mcpSse,
  type ActionResult,
  type Agent,
  type InstallScope,
  type InstalledPackage,
  type McpCatalogItem,
  type McpInput,
  type McpInstallRequest,
  type McpOption,
  type ProjectRef,
} from '@rigbox/shared';
import { AGENT_ICON } from './format';
import { cleanError, CommandLines, ResultPane, useModalChrome } from './InstallReview';
import { Select } from './Select';

const SUGGESTIONS = ['github', 'playwright', 'postgres', 'filesystem', 'notion', 'slack'];

/** How an option runs, in a few words: `npm · @scope/pkg` or `HTTP · host`. */
export function optionLabel(o: McpOption): string {
  if (o.kind === 'remote') {
    let host = o.identifier;
    try {
      host = new URL(o.identifier.replace(/[{}]/g, '')).host;
    } catch {
      /* keep the text */
    }
    return `${o.transport === 'sse' ? 'SSE' : 'HTTP'} · ${host}`;
  }
  return `${o.registryType ?? '?'} · ${o.identifier}`;
}

/** The installed server that came from this registry entry, if any: same package or same address. */
export function installedMatch(item: McpCatalogItem, packages: InstalledPackage[]): InstalledPackage | undefined {
  return packages.find(
    (p) =>
      p.kind === 'mcp' &&
      !!p.mcp &&
      item.options.some((o) => (o.kind === 'remote' ? p.mcp!.url === o.identifier : p.mcp!.args.some((a) => a === o.identifier || a.startsWith(`${o.identifier}@`) || a.startsWith(`${o.identifier}==`)))),
  );
}

interface ListProps {
  query: string;
  onQuery(q: string): void;
  packages: InstalledPackage[];
  selected: McpCatalogItem | null;
  onSelect(i: McpCatalogItem | null): void;
}

/** The registry search: rows in the Explore list. */
export function McpList({ query, onQuery, packages, selected, onSelect }: ListProps) {
  const { t } = useTranslation();
  const [items, setItems] = useState<McpCatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setItems([]);
      setError(null);
      return;
    }
    let live = true;
    setLoading(true);
    setError(null);
    const id = setTimeout(() => {
      window.api
        .searchMcp(q)
        .then((r) => live && setItems(r))
        .catch((e: Error) => live && setError(cleanError(e.message)))
        .finally(() => live && setLoading(false));
    }, 300);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [query]);

  // The detail follows the list: the first row until one is picked.
  useEffect(() => {
    if (!selected || !items.some((i) => i.id === selected.id)) onSelect(items[0] ?? null);
  }, [items]);

  if (query.trim().length < 2) {
    return (
      <div className="hint-box">
        <span>{t('mcpx.hint')}</span>
        <div className="chips">
          <span style={{ color: 'var(--muted)', fontSize: 13, alignSelf: 'center' }}>{t('explore.tryThese')}</span>
          {SUGGESTIONS.map((s) => (
            <button key={s} type="button" className="chip" onClick={() => onQuery(s)}>
              {s}
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <>
      {error && <div className="note high loose">{t('explore.loadFailed', { message: error })}</div>}
      {items.map((i) => {
        const usable = i.options.filter((o) => !o.unsupported);
        return (
          <button key={i.id} type="button" role="option" aria-selected={selected?.id === i.id} className="ex-row" onClick={() => onSelect(i)}>
            <span className="body">
              <span className="title">
                {i.title}
                {installedMatch(i, packages) && <span className="pill installed">{t('explore.installed')}</span>}
              </span>
              {i.description && <span className="desc">{i.description}</span>}
              <span className="facts">{[i.id, ...(usable.length ? [optionLabel(usable[0]!)] : [t('mcpx.noWay')])].join(' · ')}</span>
            </span>
          </button>
        );
      })}
      {loading && items.length === 0 && <div className="empty">{t('explore.searching')}</div>}
      {!loading && !error && items.length === 0 && <div className="empty">{t('explore.noResults')}</div>}
    </>
  );
}

interface DetailProps {
  item: McpCatalogItem | null;
  installed: InstalledPackage | undefined;
  onInstall(i: McpCatalogItem): void;
  onOpenInLibrary(key: string): void;
}

export function McpDetail({ item, installed, onInstall, onOpenInLibrary }: DetailProps) {
  const { t } = useTranslation();
  if (!item) return <aside className="card detail detail-empty">{t('explore.pick')}</aside>;
  const usable = item.options.some((o) => !o.unsupported);
  return (
    <aside className="card detail split" aria-label={item.title}>
      <div className="detail-body">
        <div>
          <div className="kind">{t('mcpx.kind')}</div>
          <h2>{item.title}</h2>
          <div className="src mono">{item.id} · v{item.version}</div>
        </div>
        {item.description && <p>{item.description}</p>}
        <div className="note warn">{t('mcpx.runsCode')}</div>
        <div className="skill-list">
          <h3>{t('mcpx.ways')}</h3>
          {item.options.map((o, n) => (
            <div key={n}>
              <b className="mono">{optionLabel(o)}{o.version ? ` ${o.version}` : ''}</b>
              <span>
                {o.unsupported
                  ? t('mcpx.unsupported', { type: o.registryType })
                  : o.inputs.length
                    ? t('mcpx.needs', { list: o.inputs.map((i) => i.name).join(', ') })
                    : t('mcpx.needsNothing')}
              </span>
            </div>
          ))}
        </div>
        {(item.repository || item.website) && (
          <dl>
            {item.repository && (
              <>
                <dt>{t('mcpx.repository')}</dt>
                <dd className="mono">{item.repository.replace(/^https:\/\//, '')}</dd>
              </>
            )}
            {item.website && (
              <>
                <dt>{t('mcpx.website')}</dt>
                <dd className="mono">{item.website.replace(/^https:\/\//, '')}</dd>
              </>
            )}
          </dl>
        )}
      </div>
      <div className="detail-foot">
        {installed ? (
          <button type="button" className="btn wide" onClick={() => onOpenInLibrary(installed.key)}>{t('explore.openInLibrary')}</button>
        ) : (
          <button type="button" className="btn primary wide" disabled={!usable} onClick={() => onInstall(item)}>
            {t('explore.install')}
          </button>
        )}
      </div>
    </aside>
  );
}

/** Where the server goes: the agent, and for Claude Code the scope. */
type Target = { agent: Agent; scope: InstallScope; project: string };

interface InstallProps {
  item: McpCatalogItem;
  projects: ProjectRef[];
  /** Agents found on this machine: Antigravity is offered only when it is there. */
  installedAgents?: Agent[];
  onClose(): void;
  onUndo(id: string): void;
}

/** The install dialog: how to run it, for which agent and where, the values it needs, and the exact steps. */
export function McpInstall({ item, projects, installedAgents, onClose, onUndo }: InstallProps) {
  const { t } = useTranslation();
  useModalChrome();
  const firstUsable = Math.max(0, item.options.findIndex((o) => !o.unsupported));
  const [option, setOption] = useState(firstUsable);
  const [target, setTarget] = useState<Target>({ agent: 'claude-code', scope: 'user', project: '' });
  const [name, setName] = useState(item.suggestedName);
  const [values, setValues] = useState<Record<string, string>>({});
  const [plan, setPlan] = useState<{ steps: string[]; run: string } | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [phase, setPhase] = useState<'review' | 'running' | 'done'>('review');
  const [result, setResult] = useState<ActionResult | null>(null);
  const ids = { way: useId(), scope: useId() };

  const o = item.options[option]!;
  // Most agents read stdio and streamable HTTP servers, not SSE.
  const sseOk = (a: Agent) => o.transport !== 'sse' || mcpSse(a);
  // Claude Code and Codex always; another agent once it is on this machine and Rigbox can write its servers.
  const agents: Agent[] = AGENTS.filter((a) => AGENT_PROFILES[a].alwaysScanned || (installedAgents?.includes(a) && (a === 'antigravity' || !!AGENT_PROFILES[a].mcp)));
  const noSse = agents.filter((a) => !sseOk(a));
  useEffect(() => {
    if (!sseOk(target.agent)) setTarget({ agent: 'claude-code', scope: 'user', project: '' });
  }, [o.transport, target.agent]);
  const spec = AGENT_PROFILES[target.agent].mcp;
  const agentLabel = AGENT_PROFILES[target.agent].label;
  // Codex, and agents with no file in a project, take servers for the user only.
  const userOnly = target.agent === 'codex' || (!!spec && !spec.project);

  const req: McpInstallRequest = useMemo(
    () => ({
      id: item.id,
      version: item.version,
      option,
      agent: target.agent,
      scope: userOnly ? 'user' : target.scope,
      ...(!userOnly && target.scope !== 'user' && target.project ? { project: target.project } : {}),
      name,
      values: Object.fromEntries(o.inputs.map((i) => [i.id, values[i.id] ?? ''])),
    }),
    [item, option, target, name, values, o, userOnly],
  );
  const nameOk = MCP_NAME.test(name) && name.length <= 80;

  // The steps come from main, which builds them from the registry itself; a missing value shows as the reason.
  useEffect(() => {
    if (phase !== 'review') return;
    if (!nameOk) {
      setPlan(null);
      setPlanError(t('mcpx.badName'));
      return;
    }
    let live = true;
    setPlanError(null);
    const id = setTimeout(() => {
      window.api
        .mcpInstallPlan(req)
        .then((p) => live && (setPlan(p), setPlanError(null)))
        .catch((e: Error) => live && (setPlan(null), setPlanError(explain(t, cleanError(e.message)))));
    }, 250);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [req, nameOk, phase]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && phase !== 'running' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, onClose]);

  const install = async () => {
    setPhase('running');
    try {
      setResult(await window.api.installMcp(req));
    } catch (e) {
      setResult({
        ok: false,
        entry: { id: '', at: new Date().toISOString(), kind: 'install', name, ok: false, command: plan?.steps.join('\n') ?? null, output: explain(t, cleanError((e as Error).message)), undoable: false },
      });
    }
    setPhase('done');
  };

  const scopeValue = target.scope === 'user' ? 'user' : `${target.scope}:${target.project}`;
  // Only Claude Code has a "this machine only" place for a project: the other agents' project files are shared.
  const agy = target.agent === 'antigravity';
  const scopeOptions = [
    { value: 'user', label: t('mcpx.scopeUser') },
    ...projects.flatMap((p) =>
      agy
        ? [{ value: `project:${p.key}`, label: t('mcpx.scopeProjectAgy', { name: p.name }) }]
        : spec
          ? [{ value: `project:${p.key}`, label: t('mcpx.scopeProjectFile', { name: p.name, file: spec.project }) }]
          : [
            { value: `local:${p.key}`, label: t('mcpx.scopeLocal', { name: p.name }) },
            { value: `project:${p.key}`, label: t('mcpx.scopeProject', { name: p.name }) },
          ],
    ),
  ];

  return (
    <div className="review-scrim">
      <div className="review mcp-install" role="dialog" aria-modal="true" aria-labelledby="mcp-title">
        <header className="review-head">
          <div className="grow">
            <div className="meta">{t('mcpx.kicker')}</div>
            <h1 id="mcp-title">{item.title}</h1>
            <div className="src mono">{item.id} · v{item.version}</div>
          </div>
          <button type="button" className="icon-btn bare" aria-label={t('install.close')} onClick={onClose} disabled={phase === 'running'}>
            ✕
          </button>
        </header>

        {phase === 'done' && result ? (
          <div className="mcp-body">
            <ResultPane result={result} onUndo={(id) => { onUndo(id); onClose(); }} />
            {result.ok && <p className="meta pad-lg">{t('mcpx.restart')}</p>}
          </div>
        ) : (
          <div className="mcp-body">
            <section className="mcp-form">
              <div className="note warn">{t('mcpx.runsCode')}</div>

              {item.options.filter((x) => !x.unsupported).length > 1 && (
                <div className="field">
                  <span id={ids.way}>{t('mcpx.way')}</span>
                  <Select
                    labelledBy={ids.way}
                    value={String(option)}
                    onChange={(v) => setOption(Number(v))}
                    options={item.options.flatMap((x, n) => (x.unsupported ? [] : [{ value: String(n), label: optionLabel(x) }]))}
                  />
                </div>
              )}

              <div className="field" role="group" aria-label={t('install.for')}>
                <span>{t('install.for')}</span>
                <div className="mcp-agents">
                  {agents.map((a) => (
                    <label key={a} className="opt">
                      <input
                        type="radio"
                        name="mcp-agent"
                        checked={target.agent === a}
                        disabled={!sseOk(a)}
                        onChange={() => setTarget({ agent: a, scope: 'user', project: '' })}
                      />
                      <img src={AGENT_ICON[a].src} alt="" width={16} height={16} className={AGENT_ICON[a].ink ? 'ink' : ''} />
                      {AGENT_ICON[a].label}
                    </label>
                  ))}
                </div>
                {noSse.length > 0 && <span className="meta small">{t('mcpx.noSse', { agents: noSse.map((a) => AGENT_PROFILES[a].label).join(', ') })}</span>}
              </div>

              {!userOnly ? (
                <div className="field">
                  <span id={ids.scope}>{t('detail.scope')}</span>
                  <Select
                    labelledBy={ids.scope}
                    value={scopeValue}
                    onChange={(v) => {
                      const [scope, ...rest] = v.split(':');
                      setTarget({ agent: target.agent, scope: scope as InstallScope, project: rest.join(':') });
                    }}
                    options={scopeOptions}
                  />
                  <span className="hint">
                    {agy
                      ? t(`mcpx.scopeHintAgy.${target.scope}`)
                      : spec
                        ? t(`mcpx.scopeHintFile.${target.scope === 'user' ? 'user' : 'project'}`, { agent: agentLabel, file: spec.project })
                        : t(`mcpx.scopeHint.${target.scope}`)}
                  </span>
                </div>
              ) : (
                <span className="meta small">{target.agent === 'codex' ? t('mcpx.codexUser') : t('mcpx.userOnlyFile', { agent: agentLabel })}</span>
              )}

              <label className="field">
                <span>{t('mcpx.name')}</span>
                <input className="text-input mono" value={name} onChange={(e) => setName(e.target.value.trim())} spellCheck={false} />
                <span className="hint">{t('mcpx.nameHint')}</span>
              </label>

              {o.inputs.map((i) => (
                <InputField key={`${option}:${i.id}`} input={i} value={values[i.id] ?? ''} onChange={(v) => setValues((cur) => ({ ...cur, [i.id]: v }))} />
              ))}
            </section>

            <aside className="review-side">
              <div className="side-sec first">
                <h3>{t('mcpx.willRun')}</h3>
                <div className="cmd mono">{plan ? plan.run : '…'}</div>
              </div>
              <div className="side-sec">
                <h3>{t('install.command')}</h3>
                <div className="cmd mono">{planError ?? (plan ? <CommandLines lines={plan.steps} /> : '…')}</div>
              </div>
              <p className="meta small">{t('mcpx.trust')}</p>
            </aside>
          </div>
        )}

        <footer className="review-foot">
          {phase === 'review' && (
            <>
              <span className="grow meta">{t('mcpx.undoNote')}</span>
              <button type="button" className="btn quiet" onClick={onClose}>{t('install.cancel')}</button>
              <button type="button" className="btn primary" disabled={!plan || !!planError} onClick={() => void install()}>
                {t('review.install', { name: item.title })}
              </button>
            </>
          )}
          {phase === 'running' && <span className="grow meta">{t('install.running')}</span>}
          {phase === 'done' && (
            <>
              <span className="grow" />
              <button type="button" className="btn primary" onClick={onClose} autoFocus>{t('install.close')}</button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}

function InputField({ input: i, value, onChange }: { input: McpInput; value: string; onChange(v: string): void }) {
  const { t } = useTranslation();
  const label = (
    <span>
      {i.kind === 'env' || i.kind === 'header' ? <span className="mono">{i.name}</span> : i.name}
      {i.required && <span className="req" aria-label={t('mcpx.required')}> *</span>}
      <span className="hint"> · {t(`mcpx.inputKind.${i.kind}`)}{i.secret ? ` · ${t('mcpx.secret')}` : ''}</span>
    </span>
  );
  return (
    <label className="field">
      {label}
      {i.choices.length ? (
        <select className="text-input" value={value || i.default || ''} onChange={(e) => onChange(e.target.value)}>
          {!i.required && <option value="" />}
          {i.choices.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      ) : i.kind === 'arg' ? (
        <textarea className="text-input mono" rows={2} value={value} placeholder={i.default ?? ''} onChange={(e) => onChange(e.target.value)} spellCheck={false} />
      ) : (
        <input
          className="text-input mono"
          type={i.secret ? 'password' : 'text'}
          autoComplete="off"
          value={value}
          placeholder={i.default ?? ''}
          onChange={(e) => onChange(e.target.value)}
          spellCheck={false}
        />
      )}
      {i.description && <span className="hint">{i.description}</span>}
    </label>
  );
}

/** Turns main's short reasons into sentences. */
function explain(t: TFunction, message: string): string {
  const secret = /^secret_in_project:(.*)$/.exec(message);
  if (secret) return t('mcpx.secretInProject', { list: secret[1]! });
  return message;
}
