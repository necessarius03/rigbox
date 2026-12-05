import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { diffLines, hunks, type ActionResult, type FileChange, type UpdateFile, type UpdatePreview } from '@rigbox/shared';
import { CloseIcon } from './Icons';
import { Loading, SkeletonRows, Spinner } from './Loading';
import { cleanError, CommandLines, FileIcon, sortForReview, useModalChrome } from './InstallReview';

type Hit = UpdatePreview['hits'][number];

interface Props {
  /** Packages to review one after the other ("Update all" passes several). */
  queue: { key: string; name: string }[];
  onClose(): void;
}

/**
 * The review before an update: which files the new version adds, changes or removes, each as a
 * diff, and what the static scan finds that the installed version did not have.
 */
export function UpdateReview({ queue, onClose }: Props) {
  const { t } = useTranslation();
  useModalChrome();
  const [index, setIndex] = useState(0);
  const [preview, setPreview] = useState<UpdatePreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [focusLine, setFocusLine] = useState<number | null>(null);
  const [ack, setAck] = useState(false);
  const [phase, setPhase] = useState<'review' | 'running' | 'done'>('review');
  const [result, setResult] = useState<ActionResult | null>(null);
  const item = queue[index]!;
  const last = index === queue.length - 1;

  useEffect(() => {
    let live = true;
    setPreview(null);
    setError(null);
    setFile(null);
    setAck(false);
    setPhase('review');
    setResult(null);
    window.api
      .updatePreview(item.key)
      .then((p) => {
        if (!live) return;
        setPreview(p);
        // Open the most serious new finding, else the first changed file.
        const first = sortForReview(p.hits.filter((h) => h.isNew && h.severity !== 'info'))[0];
        setFile(first?.file ?? p.files.find((f) => f.status !== 'same' && f.status !== 'removed')?.path ?? p.files[0]?.path ?? null);
        setFocusLine(first?.line ?? null);
      })
      .catch((e: Error) => live && setError(cleanError(e.message)));
    return () => {
      live = false;
    };
  }, [item.key]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && phase !== 'running' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, onClose]);

  const hits = preview?.hits ?? [];
  const fresh = hits.filter((h) => h.isNew && h.severity !== 'info');
  const before = hits.filter((h) => !h.isNew && h.severity !== 'info');
  const changed = preview?.files.filter((f) => f.status !== 'same') ?? [];
  const same = preview?.files.filter((f) => f.status === 'same') ?? [];
  const newExec = changed.filter((f) => f.executable && f.status !== 'removed');
  const remote = preview?.note === 'remote_source' || preview?.note === 'no_files';
  const reviewCount = fresh.length + (newExec.length > 0 ? 1 : 0);
  const needsAck = reviewCount > 0 && phase === 'review';

  const perFile = useMemo(() => {
    const m = new Map<string, Hit['severity']>();
    for (const h of fresh) if (!m.has(h.file)) m.set(h.file, h.severity);
    return m;
  }, [fresh]);

  const run = async () => {
    setPhase('running');
    try {
      setResult(await window.api.runAction({ kind: 'update', key: item.key }));
    } catch (e) {
      setResult({
        ok: false,
        entry: { id: '', at: new Date().toISOString(), kind: 'update', name: item.name, ok: false, command: preview?.steps.join('\n') ?? null, output: cleanError((e as Error).message), undoable: false },
      });
    }
    setPhase('done');
  };
  const next = () => (last ? onClose() : setIndex(index + 1));

  const versions = preview ? [preview.current, preview.latest ?? t('updateReview.newer')].filter(Boolean).join(' → ') : '';
  const pick = (path: string, line: number | null = null) => {
    setFile(path);
    setFocusLine(line);
  };

  return (
    <div className="review-scrim">
      <div className="review" role="dialog" aria-modal="true" aria-labelledby="update-title">
        <header className="review-head">
          <div className="grow">
            <div className="meta">
              {t('updateReview.kicker')}
              {queue.length > 1 && ` · ${t('updateReview.queue', { n: index + 1, total: queue.length })}`}
            </div>
            <h1 id="update-title">{item.name}</h1>
            <div className="src mono">
              {[versions, preview && !remote ? t('updateReview.changed', { count: changed.length }) : null].filter(Boolean).join(' · ')}
            </div>
          </div>
          {preview && (
            <span className={`risk ${remote ? 'unknown' : fresh.some((h) => h.severity === 'high') ? 'high' : fresh.length || newExec.length ? 'medium' : 'low'}`}>
              {remote ? t('review.risk.unknown') : reviewCount ? t('review.toReview', { count: reviewCount }) : t('updateReview.nothingNew')}
            </span>
          )}
          <button type="button" className="icon-btn bare" aria-label={t('install.close')} onClick={onClose} disabled={phase === 'running'}>
            <CloseIcon />
          </button>
        </header>

        {((!preview && !error) || phase === 'running') && <div className="progress-bar" role="progressbar" aria-label={t('updateReview.busy')} />}
        <div className="review-body">
          <nav className="review-files" aria-label={t('review.files')}>
            <div className="head">{t('updateReview.changes')}</div>
            {!preview && !error && <SkeletonRows n={7} />}
            {preview && !remote && changed.length === 0 && <div className="meta pad">{t('updateReview.noChanges')}</div>}
            {changed.map((f) => (
              <FileButton key={f.path} f={f} current={file === f.path} sev={perFile.get(f.path)} onClick={() => pick(f.path)} />
            ))}
            {same.length > 0 && (
              <details className="same-files" open={changed.length === 0}>
                <summary>{t('updateReview.unchanged', { count: same.length })}</summary>
                {same.map((f) => (
                  <FileButton key={f.path} f={f} current={file === f.path} onClick={() => pick(f.path)} />
                ))}
              </details>
            )}
          </nav>

          <section className="review-code" aria-label={t('review.content')}>
            {phase === 'done' && result ? (
              <Result result={result} />
            ) : error ? (
              <div className="note high loose">{t('explore.previewFailed', { message: error })}</div>
            ) : remote ? (
              <div className="pad-lg">
                <div className="note info">{t(`updateReview.note.${preview!.note}`)}</div>
              </div>
            ) : !preview ? (
              <Loading text={t('updateReview.loading', { name: item.name })} />
            ) : file ? (
              <DiffView itemKey={item.key} f={preview.files.find((x) => x.path === file)!} hits={hits.filter((h) => h.file === file)} focusLine={focusLine} />
            ) : null}
          </section>

          <aside className="review-side" aria-label={t('review.assessment')}>
            <h2>{t('updateReview.newHits')}</h2>
            {preview && !remote && fresh.length === 0 && <p className="meta">{t('updateReview.noNewHits')}</p>}
            {fresh.length > 0 && <HitList hits={fresh} onPick={pick} />}
            {newExec.length > 0 && (
              <div className="note warn small-note">{t('updateReview.newExec', { list: listNames(newExec.map((f) => f.path.split('/').pop()!), (n) => t('updateReview.andMore', { count: n })) })}</div>
            )}
            {before.length > 0 && (
              <details className="more-info">
                <summary>{t('updateReview.oldHits', { count: before.length })}</summary>
                <HitList hits={before} onPick={pick} />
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

            <div className="side-sec">
              <h3>{t('install.command')}</h3>
              <div className="cmd mono">{preview ? <CommandLines lines={preview.steps} /> : '…'}</div>
            </div>
          </aside>
        </div>

        <footer className="review-foot">
          {phase === 'review' && (
            <>
              {needsAck ? (
                <label className="ack">
                  <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> {t('updateReview.ack', { count: reviewCount })}
                </label>
              ) : (
                <span className="grow meta">{remote ? t('updateReview.remoteAck') : ''}</span>
              )}
              <button type="button" className="btn quiet" onClick={onClose}>{t('install.cancel')}</button>
              {!last && <button type="button" className="btn quiet" onClick={next}>{t('updateReview.skip')}</button>}
              <button type="button" className="btn primary" disabled={(!preview && !error) || !!error || (needsAck && !ack)} onClick={() => void run()}>
                {t('updateReview.update', { name: item.name })}
              </button>
            </>
          )}
          {phase === 'running' && (
            <span className="grow meta loading-inline">
              <Spinner /> {t('updateReview.running', { name: item.name })}
            </span>
          )}
          {phase === 'done' && (
            <>
              <span className="grow" />
              <button type="button" className="btn primary" onClick={next} autoFocus>
                {last ? t('install.close') : t('updateReview.next')}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}

/** A few names, then how many more. */
const listNames = (names: string[], more: (n: number) => string) =>
  names.length <= 5 ? names.join(', ') : `${names.slice(0, 5).join(', ')} ${more(names.length - 5)}`;

const MARK = { added: '+', changed: '•', removed: '−' } as const;

function FileButton({ f, current, sev, onClick }: { f: UpdateFile; current: boolean; sev?: Hit['severity']; onClick(): void }) {
  const { t } = useTranslation();
  return (
    <button type="button" className="mono" aria-current={current} title={f.path} onClick={onClick}>
      {/* The file name whole, its folder after it in grey: the folder is what gets cut short. */}
      <span className="name">
        <FileIcon path={f.path} />
        <span className={`base${f.status === 'removed' ? ' struck' : ''}`}>{f.path.slice(f.path.lastIndexOf('/') + 1)}</span>
        {f.path.includes('/') && <span className="dir">{f.path.slice(0, f.path.lastIndexOf('/'))}</span>}
      </span>
      {/* In the list a one-letter mark (the word in its tooltip) leaves the name its room. */}
      {sev ? <span className={`count ${sev}`}>!</span> : f.status !== 'same' && <span className={`fmark ${f.status}`} title={t(`updateReview.status.${f.status}`)}>{MARK[f.status]}</span>}
    </button>
  );
}

function HitList({ hits, onPick }: { hits: Hit[]; onPick(file: string, line: number): void }) {
  const { t } = useTranslation();
  return (
    <ul className="hits">
      {sortForReview(hits).slice(0, 40).map((h) => (
        <li key={`${h.file}:${h.line}:${h.rule}`}>
          <button type="button" onClick={() => onPick(h.file, h.line)}>
            <span className={`sev ${h.severity}`}>{t(`review.sev.${h.severity}`)}</span>
            <span>
              {t(`review.rule.${h.rule}`)} <span className="mono loc">({h.file.split('/').pop()}:{h.line})</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const MAX_DIFF_LINES = 6000;

/** One file as a diff: removed lines red, added green, long unchanged runs folded. */
function DiffView({ itemKey, f, hits, focusLine }: { itemKey: string; f: UpdateFile; hits: Hit[]; focusLine: number | null }) {
  const { t } = useTranslation();
  const [change, setChange] = useState<FileChange | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    setChange(null);
    setErr(null);
    setOpen(new Set());
    window.api
      .updateFile(itemKey, f.path)
      .then((c) => live && setChange(c))
      .catch((e: Error) => live && setErr(cleanError(e.message)));
    return () => {
      live = false;
    };
  }, [itemKey, f.path]);

  const noText = change && ((change.old.text === null && change.old.reason !== 'missing') || (change.new.text === null && change.new.reason !== 'missing'));
  const lines = useMemo(() => (change && !noText ? diffLines(change.old.text ?? '', change.new.text ?? '') : []), [change, noText]);
  // An unchanged file is shown whole; a changed one as hunks with a few lines of context.
  const rows = useMemo(() => (f.status === 'changed' ? hunks(lines) : lines), [lines, f.status]);

  // A finding inside a folded run opens that run.
  useEffect(() => {
    if (!focusLine) return;
    rows.forEach((r, i) => {
      if (r.op === 'gap' && lines.slice(r.from, r.from + r.count).some((l) => l.op !== 'del' && l.newNo === focusLine)) {
        setOpen((o) => new Set(o).add(i));
      }
    });
  }, [rows, lines, focusLine]);

  useEffect(() => {
    if (!change) return;
    const el = focusLine ? box.current?.querySelector<HTMLElement>(`[data-new="${focusLine}"]`) : box.current?.querySelector<HTMLElement>('.ln.add, .ln.del');
    if (el) el.scrollIntoView({ block: 'center' });
    else box.current?.scrollTo({ top: 0 });
  }, [change, focusLine, open]);

  const byLine = new Map(hits.map((h) => [h.line, h]));
  let shown = 0;

  return (
    <>
      <div className="code-head">
        <FileIcon path={f.path} />
        <strong className="mono">{f.path}</strong>
        {f.status !== 'same' && <span className={`fstat ${f.status}`}>{t(`updateReview.status.${f.status}`)}</span>}
      </div>
      <div className="code diff mono" ref={box}>
        {err && <div className="note high loose">{err}</div>}
        {!change && !err && <div className="pad"><SkeletonRows n={12} code /></div>}
        {noText && <div className="meta pad">{t(`review.noText.${(change!.new.text === null ? change!.new.reason : change!.old.reason) ?? 'binary'}`)}</div>}
        {rows.map((r, i) => {
          if (shown >= MAX_DIFF_LINES) return null;
          if (r.op === 'gap') {
            if (!open.has(i)) {
              shown++;
              return (
                <button key={i} type="button" className="gap" onClick={() => setOpen(new Set(open).add(i))}>
                  {t('updateReview.gap', { count: r.count })}
                </button>
              );
            }
            return lines.slice(r.from, r.from + r.count).map((l, k) => {
              shown++;
              return <DiffRow key={`${i}:${k}`} l={l} hit={l.newNo ? byLine.get(l.newNo) : undefined} focus={false} />;
            });
          }
          shown++;
          const hit = r.op !== 'del' && r.newNo ? byLine.get(r.newNo) : undefined;
          return <DiffRow key={i} l={r} hit={hit} focus={!!focusLine && r.newNo === focusLine && r.op !== 'del'} />;
        })}
        {shown >= MAX_DIFF_LINES && <div className="meta pad">{t('review.truncated', { count: lines.length - MAX_DIFF_LINES })}</div>}
      </div>
    </>
  );
}

function DiffRow({ l, hit, focus }: { l: ReturnType<typeof diffLines>[number]; hit?: Hit; focus: boolean }) {
  const { t } = useTranslation();
  const cls = ['ln', l.op === 'same' ? '' : l.op, hit ? `hit ${hit.severity}` : '', focus ? 'focus' : ''].filter(Boolean).join(' ');
  return (
    <div className={cls} data-new={l.op !== 'del' ? l.newNo : undefined} title={hit ? t(`review.rule.${hit.rule}`) : undefined}>
      <span className="no">{l.oldNo ?? ''}</span>
      <span className="no">{l.newNo ?? ''}</span>
      <span className="sign">{l.op === 'add' ? '+' : l.op === 'del' ? '−' : ' '}</span>
      <span className="tx">{l.text || ' '}</span>
    </div>
  );
}

function Result({ result }: { result: ActionResult }) {
  const { t } = useTranslation();
  return (
    <div className="pad-lg result">
      <div className={`note ${result.ok ? 'info' : 'high'}`}>{result.ok ? t('updateReview.done') : t('updateReview.failed')}</div>
      {result.entry.command && <div className="cmd mono">{result.entry.command}</div>}
      {result.entry.output && <pre className="output mono tall">{result.entry.output}</pre>}
    </div>
  );
}
