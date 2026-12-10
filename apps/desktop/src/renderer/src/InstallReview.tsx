import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AGENT_PROFILES, AGENTS, type ActionResult, type Agent, type CatalogItem, type CatalogPreview, type FileContent, type InstallRequest, type ProjectRef, type ScanHit } from '@rigbox/shared';
import { AGENT_ICON } from './format';
import githubIcon from './assets/github.svg';
import { CloseIcon, FolderIcon } from './Icons';
import { Select } from './Select';
import { FILE_ICON_FALLBACK, FILE_ICON_RULES, FILE_ICONS } from './fileIcons';

export const cleanError = (m: string) => m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

// Previews are kept for the session: the side panel and the review screen share them.
const previews = new Map<string, CatalogPreview>();

export function usePreview(id: string | null) {
  const [state, setState] = useState<{ id: string | null; preview: CatalogPreview | null; error: string | null }>({ id: null, preview: null, error: null });
  useEffect(() => {
    if (!id) return;
    const hit = previews.get(id);
    if (hit) return setState({ id, preview: hit, error: null });
    let live = true;
    setState({ id, preview: null, error: null });
    window.api
      .preview(id)
      .then((p) => {
        previews.set(id, p);
        if (live) setState({ id, preview: p, error: null });
      })
      .catch((e: Error) => live && setState({ id, preview: null, error: cleanError(e.message) }));
    return () => {
      live = false;
    };
  }, [id]);
  return state.id === id ? state : { id, preview: null, error: null };
}

/** While a dialog is open, the window's caption buttons take the overlay colour. */
export function useModalChrome() {
  useEffect(() => {
    void window.api.setModal(true);
    return () => void window.api.setModal(false);
  }, []);
}

/** Hooks and MCP servers start on their own; scripts run only when a skill uses them. */
const AUTO_RUN = /(^|\/)(hooks\/hooks\.json|\.mcp\.json|hooks\.json)$/i;
const fmtSize = (b: number) => (b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);
const MAX_LINES = 4000;

interface Props {
  item: CatalogItem;
  projects: ProjectRef[];
  /** Agents found on this machine: Antigravity is offered only when it is there. */
  installedAgents?: Agent[];
  onClose(): void;
  onUndo(id: string): void;
}

/** The full review before an install: every file, what the static scan found, and the exact commands. */
export function InstallReview({ item, projects, installedAgents, onClose, onUndo }: Props) {
  const { t } = useTranslation();
  const { preview, error } = usePreview(item.id);
  useModalChrome();
  const [file, setFile] = useState<string | null>(null);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  // skills.sh puts a skill where each agent reads it: for Antigravity, a link in ~/.gemini/config/skills.
  // Claude Code and Codex always; any other agent once it is on this machine.
  const choices: Agent[] = AGENTS.filter((a) => AGENT_PROFILES[a].alwaysScanned || installedAgents?.includes(a));
  const [agents, setAgents] = useState<Agent[]>(choices);
  const [project, setProject] = useState('');
  const [ack, setAck] = useState(false);
  const [steps, setSteps] = useState<string[] | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [phase, setPhase] = useState<'review' | 'running' | 'done'>('review');
  const [result, setResult] = useState<ActionResult | null>(null);

  const hits = preview?.hits ?? [];
  const serious = hits.filter((h) => h.severity !== 'info');
  const infos = hits.filter((h) => h.severity === 'info');
  const auditWarn = (preview?.audits ?? []).filter((a) => a.status !== 'pass');
  const reviewCount = serious.length + auditWarn.length;
  const remote = preview?.note === 'remote_source' || preview?.note === 'remote_archive';
  const canProject = (item.source === 'claude' || item.source === 'skills_sh') && projects.length > 0;
  const scopeLabel = useId();
  const sourceAgent: Agent = item.source === 'claude' ? 'claude-code' : item.source === 'antigravity' ? 'antigravity' : 'codex';

  const req: InstallRequest = useMemo(() => {
    const p = project || undefined;
    if (item.source === 'skills_sh') return { source: 'skills_sh', repo: item.locator, skill: item.name, agents, ...(p ? { project: p } : {}) };
    if (item.source === 'claude') return { source: 'claude', name: item.name, market: item.locator, ...(p ? { project: p } : {}) };
    if (item.source === 'antigravity') return { source: 'antigravity', name: item.name, market: item.locator };
    return { source: 'codex', name: item.name, market: item.locator };
  }, [item, agents, project]);

  // Main builds the commands; show exactly those.
  useEffect(() => {
    if (item.source === 'skills_sh' && agents.length === 0) return setSteps(null);
    let live = true;
    window.api
      .installPlan(req)
      .then((s) => live && (setSteps(s), setPlanError(null)))
      .catch((e: Error) => live && setPlanError(cleanError(e.message)));
    return () => {
      live = false;
    };
  }, [req, item.source, agents.length]);

  // Open the most serious file first.
  useEffect(() => {
    if (!preview || file) return;
    const first = sortForReview(preview.hits)[0];
    setFile(first?.file ?? preview.files.find((f) => f.path === 'SKILL.md')?.path ?? preview.files[0]?.path ?? null);
    setFocusLine(first?.line ?? null);
  }, [preview, file]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && phase !== 'running' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, onClose]);

  const perFile = useMemo(() => {
    const m = new Map<string, { n: number; sev: ScanHit['severity'] }>();
    for (const h of hits) {
      const cur = m.get(h.file);
      const sev = !cur || rank(h.severity) < rank(cur.sev) ? h.severity : cur.sev;
      m.set(h.file, { n: (cur?.n ?? 0) + 1, sev });
    }
    return m;
  }, [hits]);

  const install = async () => {
    setPhase('running');
    try {
      setResult(await window.api.install(req));
    } catch (e) {
      setResult({
        ok: false,
        entry: { id: '', at: new Date().toISOString(), kind: 'install', name: item.name, ok: false, command: steps?.join('\n') ?? null, output: cleanError((e as Error).message), undoable: false },
      });
    }
    setPhase('done');
  };

  const needsAck = reviewCount > 0 && phase === 'review';
  const blocked = !preview && !error ? true : (item.source === 'skills_sh' && agents.length === 0) || !steps || (needsAck && !ack);
  const totalBytes = preview?.files.reduce((s, f) => s + f.bytes, 0) ?? 0;
  const risk = preview ? (remote ? 'unknown' : preview.risk) : null;

  const sourceLine = [
    item.source === 'skills_sh' ? `skills.sh · ${item.locator}` : `${t(`explore.tabs.${item.source}`)} · ${item.locator}`,
    item.version,
    preview && !remote ? t('review.fileCount', { count: preview.files.length }) : null,
    preview && !remote ? fmtSize(totalBytes) : null,
  ].filter(Boolean);

  return (
    <div className="review-scrim">
      <div className="review" role="dialog" aria-modal="true" aria-labelledby="review-title">
        <header className="review-head">
          <div className="grow">
            <div className="meta">{t('review.kicker')}</div>
            <h1 id="review-title">{item.displayName}</h1>
            <div className="src mono">
              {item.source === 'skills_sh' && <img src={githubIcon} alt="GitHub" width={14} height={14} className="ink" />}
              {sourceLine.join(' · ')}
            </div>
          </div>
          {risk && (
            <span className={`risk ${risk}`}>
              {t(`review.risk.${risk}`)}
              {reviewCount > 0 && ` · ${t('review.toReview', { count: reviewCount })}`}
            </span>
          )}
          <button type="button" className="icon-btn bare" aria-label={t('install.close')} onClick={onClose} disabled={phase === 'running'}>
            <CloseIcon />
          </button>
        </header>

        <div className="review-body">
          <nav className="review-files" aria-label={t('review.files')}>
            <div className="head">{t('review.files')}</div>
            {!preview && !error && <div className="meta pad">{t('explore.loadingPreview')}</div>}
            {preview &&
              byFolder(preview.files.map((f) => f.path)).map(([dir, paths]) => (
                <div key={dir || '.'} className="folder">
                  {dir && (
                    <div className="dir-head mono" title={dir}>
                      <FolderIcon />
                      <span>{dir}/</span>
                    </div>
                  )}
                  {paths.map((path) => {
                    const c = perFile.get(path);
                    return (
                      <button
                        key={path}
                        type="button"
                        className={`mono${dir ? ' nested' : ''}`}
                        aria-current={file === path}
                        title={path}
                        onClick={() => {
                          setFile(path);
                          setFocusLine(sortForReview(hits.filter((h) => h.file === path))[0]?.line ?? null);
                        }}
                      >
                        <span className="name">
                          <FileIcon path={path} />
                          <span className="base">{path.slice(path.lastIndexOf('/') + 1)}</span>
                        </span>
                        {c && <span className={`count ${c.sev}`}>{c.n}</span>}
                      </button>
                    );
                  })}
                </div>
              ))}
            {preview && remote && <div className="meta pad">{t('review.remoteFiles')}</div>}
            {preview && !remote && <Contains files={preview.files.map((f) => f.path)} />}
          </nav>

          <section className="review-code" aria-label={t('review.content')}>
            {phase === 'done' && result ? (
              <ResultPane result={result} onUndo={(id) => { onUndo(id); onClose(); }} />
            ) : error ? (
              <div className="note high loose">{t('explore.previewFailed', { message: error })}</div>
            ) : remote ? (
              <RemoteNote item={item} />
            ) : file ? (
              <FileView id={item.id} path={file} hits={hits.filter((h) => h.file === file)} focusLine={focusLine} />
            ) : null}
          </section>

          <aside className="review-side" aria-label={t('review.assessment')}>
            <h2>{t('review.scan')}</h2>
            {preview && !remote && serious.length === 0 && <p className="meta">{t('review.clean')}</p>}
            {remote && <p className="meta">{t('review.scanRemote')}</p>}
            {serious.length > 0 && (
              <ul className="hits">
                {sortForReview(serious).slice(0, 40).map((h) => (
                  <li key={`${h.file}:${h.line}:${h.rule}`}>
                    <button
                      type="button"
                      onClick={() => {
                        setFile(h.file);
                        setFocusLine(h.line);
                      }}
                    >
                      <span className={`sev ${h.severity}`}>{t(`review.sev.${h.severity}`)}</span>
                      <span>
                        {t(`review.rule.${h.rule}`)} <span className="mono loc">({h.file.split('/').pop()}:{h.line})</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {infos.length > 0 && (
              <details className="more-info">
                <summary>{t('review.moreInfo', { count: infos.length })}</summary>
                <ul className="hits">
                  {sortForReview(infos).slice(0, 40).map((h) => (
                    <li key={`${h.file}:${h.line}:${h.rule}`}>
                      <button type="button" onClick={() => { setFile(h.file); setFocusLine(h.line); }}>
                        <span>
                          {t(`review.rule.${h.rule}`)} <span className="mono loc">({h.file.split('/').pop()}:{h.line})</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <p className="meta small">{t('review.scanNote')}</p>

            {preview && preview.audits.length > 0 && (
              <div className="side-sec">
                <h3>{t('explore.audits')}</h3>
                {preview.audits.map((a) => (
                  <div key={a.provider} className="audit" title={a.summary}>
                    <span className={`pill ${a.status === 'pass' ? 'pass' : a.status === 'fail' ? 'fail' : 'warn'}`}>{a.risk ?? a.status}</span>
                    <span>{a.provider}</span>
                  </div>
                ))}
              </div>
            )}

            {item.components && (item.components.hooks > 0 || item.components.mcpServers.length > 0) && (
              <div className="side-sec">
                <h3>{t('review.autoRun')}</h3>
                <p className="meta">
                  {[
                    item.components.hooks ? t('explore.comp.hooks', { count: item.components.hooks }) : null,
                    item.components.mcpServers.length ? t('explore.comp.mcp', { names: item.components.mcpServers.join(', ') }) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              </div>
            )}

            <div className="side-sec" role="group" aria-labelledby="review-for">
              <h3 id="review-for">{t('install.for')}</h3>
              {item.source === 'skills_sh' ? (
                choices.map((a) => (
                  <label key={a} className="opt">
                    <input type="checkbox" disabled={phase !== 'review'} checked={agents.includes(a)} onChange={(e) => setAgents((cur) => (e.target.checked ? [...cur, a] : cur.filter((x) => x !== a)))} />
                    <img src={AGENT_ICON[a].src} alt="" width={16} height={16} className={AGENT_ICON[a].ink ? 'ink' : ''} />
                    {AGENT_ICON[a].label}
                  </label>
                ))
              ) : (
                <div className="opt static">
                  <img src={AGENT_ICON[sourceAgent].src} alt="" width={16} height={16} className={AGENT_ICON[sourceAgent].ink ? 'ink' : ''} />
                  {AGENT_ICON[sourceAgent].label}
                </div>
              )}
              {canProject && (
                <div className="field-inline scope">
                  <span id={scopeLabel}>{t('detail.scope')}</span>
                  <Select
                    labelledBy={scopeLabel}
                    disabled={phase !== 'review'}
                    value={project}
                    onChange={setProject}
                    options={[
                      { value: '', label: t('review.scopeUser') },
                      ...projects.map((p) => ({ value: p.key, label: t('review.scopeProject', { name: p.name }) })),
                    ]}
                  />
                </div>
              )}
              {item.source === 'codex' && <span className="meta small">{t('review.codexUserOnly')}</span>}
              {item.source === 'antigravity' && <span className="meta small">{t('review.agyUserOnly')}</span>}
            </div>

            <div className="side-sec">
              <h3>{t('install.command')}</h3>
              <div className="cmd mono">{planError ?? (steps ? <CommandLines lines={steps} /> : '…')}</div>
            </div>
          </aside>
        </div>

        <footer className="review-foot">
          {phase === 'review' && (
            <>
              {needsAck ? (
                <label className="ack">
                  <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> {t('review.ack', { count: reviewCount })}
                </label>
              ) : (
                <span className="grow meta">{remote ? t('review.remoteAck') : preview ? t('review.lowNote') : ''}</span>
              )}
              <button type="button" className="btn quiet" onClick={onClose}>{t('install.cancel')}</button>
              <button type="button" className="btn primary" disabled={blocked} onClick={() => void install()}>
                {t('review.install', { name: item.displayName })}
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

/** Files grouped by folder, root files first, in the order the package lists them. */
function byFolder(paths: string[]): [string, string[]][] {
  const m = new Map<string, string[]>();
  for (const p of paths) {
    const dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    m.set(dir, [...(m.get(dir) ?? []), p]);
  }
  return [...m.entries()].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
}

const rank = (s: ScanHit['severity']) => ({ high: 0, medium: 1, info: 2 })[s];
export const sortForReview = (h: ScanHit[]) => [...h].sort((a, b) => rank(a.severity) - rank(b.severity) || a.file.localeCompare(b.file) || a.line - b.line);

function FileView({ id, path, hits, focusLine }: { id: string; path: string; hits: ScanHit[]; focusLine: number | null }) {
  const { t } = useTranslation();
  const [content, setContent] = useState<FileContent | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    setContent(null);
    setErr(null);
    window.api
      .previewFile(id, path)
      .then((c) => live && setContent(c))
      .catch((e: Error) => live && setErr(cleanError(e.message)));
    return () => {
      live = false;
    };
  }, [id, path]);

  useEffect(() => {
    if (!content?.text) return;
    const el = focusLine ? box.current?.querySelector<HTMLElement>(`[data-line="${focusLine}"]`) : null;
    if (el) el.scrollIntoView({ block: 'center' });
    else box.current?.scrollTo({ top: 0 });
  }, [content, focusLine]);

  const byLine = new Map(hits.map((h) => [h.line, h]));
  const lines = content?.text?.split(/\r?\n/) ?? [];
  const hint = AUTO_RUN.test(path) ? t('review.hintAuto') : /\.(sh|bash|zsh|ps1|bat|cmd|py|js|mjs|cjs|ts|rb)$/i.test(path) ? t('review.hintScript') : null;

  return (
    <>
      <div className="code-head">
        <FileIcon path={path} />
        <strong className="mono">{path}</strong>
        {hint && <span className="meta">{hint}</span>}
      </div>
      <div className="code mono" ref={box}>
        {err && <div className="note high loose">{err}</div>}
        {!content && !err && <div className="meta pad">…</div>}
        {content && content.text === null && <div className="meta pad">{t(`review.noText.${content.reason ?? 'missing'}`)}</div>}
        {lines.slice(0, MAX_LINES).map((l, i) => {
          const h = byLine.get(i + 1);
          return (
            <div key={i} data-line={i + 1} className={`ln${h ? ` hit ${h.severity}` : ''}${focusLine === i + 1 ? ' focus' : ''}`} title={h ? t(`review.rule.${h.rule}`) : undefined}>
              <span className="no">{i + 1}</span>
              <span className="tx">{l || ' '}</span>
            </div>
          );
        })}
        {lines.length > MAX_LINES && <div className="meta pad">{t('review.truncated', { count: lines.length - MAX_LINES })}</div>}
      </div>
    </>
  );
}

/** Breaks a command only between arguments, never inside "--scope". */
export function CommandLines({ lines }: { lines: string[] }) {
  return (
    <>
      {lines.map((l, i) => (
        <div key={i}>
          {flagGroups(l).map((w, j) => (
            <span key={j} className="nw">{j > 0 ? ' ' : ''}{w}</span>
          ))}
        </div>
      ))}
    </>
  );
}

/** The words of a command, with each option kept beside its value ("--scope user"), so a line never breaks between them. */
export function flagGroups(line: string): string[] {
  const words = line.split(' ');
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    const next = words[i + 1];
    if (/^--?[A-Za-z]/.test(w) && !w.includes('=') && next !== undefined && !next.startsWith('-')) {
      out.push(`${w} ${next}`);
      i++;
    } else out.push(w);
  }
  return out;
}

const BINARY = /\.(exe|dll|so|dylib|bin|node|wasm|jar|pyc|class)$/i;
/** The file's type as VS Code shows it (Material Icon Theme). The SVGs are our own generated, static file. */
export function FileIcon({ path }: { path: string }) {
  const name = FILE_ICON_RULES.find(([re]) => re.test(path))?.[1] ?? FILE_ICON_FALLBACK;
  return <span className="ficon" aria-hidden dangerouslySetInnerHTML={{ __html: FILE_ICONS[name] ?? FILE_ICONS[FILE_ICON_FALLBACK]! }} />;
}

/** What kinds of thing the package carries, the way the mockup lists them under the files. */
function Contains({ files }: { files: string[] }) {
  const { t } = useTranslation();
  const kinds = {
    scripts: files.some((f) => /\.(sh|bash|zsh|ps1|bat|cmd|py|js|mjs|cjs|ts|rb)$/i.test(f)),
    hooks: files.some((f) => /(^|\/)hooks(\/hooks)?\.json$/i.test(f)),
    mcp: files.some((f) => /(^|\/)\.mcp\.json$/i.test(f)),
    binary: files.some((f) => BINARY.test(f)),
  };
  const has = (Object.keys(kinds) as (keyof typeof kinds)[]).filter((k) => kinds[k]);
  const not = (Object.keys(kinds) as (keyof typeof kinds)[]).filter((k) => !kinds[k]);
  return (
    <div className="contains">
      {has.length > 0 && (
        <>
          <div className="head">{t('review.has')}</div>
          <div className="pad warn-text">{has.map((k) => t(`review.kinds.${k}`)).join(' · ')}</div>
        </>
      )}
      {not.length > 0 && (
        <>
          <div className="head">{t('review.hasNot')}</div>
          <div className="pad">{not.map((k) => t(`review.kinds.${k}`)).join(' · ')}</div>
        </>
      )}
    </div>
  );
}

function RemoteNote({ item }: { item: CatalogItem }) {
  const { t } = useTranslation();
  return (
    <div className="pad-lg">
      <div className="note info">{t(item.source === 'antigravity' ? 'explore.note.remote_archive' : 'explore.note.remote_source')}</div>
      <p className="meta" style={{ marginTop: 12 }}>{t('review.remoteBody')}</p>
      {item.homepage && <div className="cmd mono" style={{ marginTop: 8 }}>{item.homepage}</div>}
      {item.description && <p style={{ marginTop: 16, lineHeight: 1.55 }}>{item.description}</p>}
    </div>
  );
}

export function ResultPane({ result, onUndo }: { result: ActionResult; onUndo(id: string): void }) {
  const { t } = useTranslation();
  return (
    <div className="pad-lg result">
      <div className={`note ${result.ok ? 'info' : 'high'}`}>
        {result.ok ? t('install.done') : t('install.failed')}
        {result.ok && result.entry.undoable && (
          <div className="note-actions">
            <button type="button" onClick={() => onUndo(result.entry.id)}>{t('action.undo')}</button>
          </div>
        )}
      </div>
      {result.entry.command && <div className="cmd mono">{result.entry.command}</div>}
      {result.entry.output && <pre className="output mono tall">{result.entry.output}</pre>}
      {!result.ok && <p className="meta">{t('review.failedHint')}</p>}
    </div>
  );
}
