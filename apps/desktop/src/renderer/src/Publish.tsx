import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FileContent, GithubRepo, RepoChange, InstalledPackage, PublishCheck, PublishPreview, PublishProblem, PublishResult, PublishTarget, ScanResult, ZipResult } from '@rigbox/shared';
import type { PublishMemory } from '../../preload/api';
import githubIcon from './assets/github.svg';
import { sourceLabel } from './format';
import { CloseIcon, FolderIcon } from './Icons';
import { cleanError, CommandLines, FileIcon, useModalChrome } from './InstallReview';
import { Loading, SkeletonRows, Spinner } from './Loading';
import { GithubSignIn, useGithub } from './Github';
import { Select } from './Select';

const fmtSize = (b: number) => (b < 1024 ? `${b} B` : b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

interface Props {
  library: ScanResult | null;
}

/** Your own skills, checked, and sent to GitHub (for `npx skills add`) or saved as a .zip for claude.ai. */
export function Publish({ library }: Props) {
  const { t } = useTranslation();
  const [own, setOwn] = useState<{ keys: string[]; remembered: Record<string, PublishMemory> } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<{ p: InstalledPackage; target: PublishTarget } | null>(null);
  const reload = () => void window.api.publishList().then(setOwn);

  useEffect(() => {
    void window.api.publishList().then(setOwn);
  }, [library]);

  const skills = useMemo(() => {
    const keys = new Set(own?.keys ?? []);
    return (library?.packages ?? []).filter((p) => keys.has(p.key)).sort((a, b) => a.name.localeCompare(b.name));
  }, [library, own]);
  const current = skills.find((p) => p.key === selected) ?? skills[0] ?? null;

  return (
    <div className="page fill">
      <header className="page-head">
        <div>
          <h1>{t('publish.title')}</h1>
          <p className="lead">{t('publish.lead')}</p>
        </div>
      </header>

      <div className="lib">
        <section className="card table" aria-label={t('publish.yours')}>
          <div className="tbody" role="listbox">
            {!own && <SkeletonRows n={6} />}
            {own && skills.length === 0 && <div className="hint-box">{t('publish.none')}</div>}
            {skills.map((p) => {
              const r = own?.remembered[p.key];
              return (
                <button key={p.key} type="button" role="option" aria-selected={current?.key === p.key} className="ex-row" onClick={() => setSelected(p.key)}>
                  <span className="body">
                    <span className="title">
                      {p.name}
                      {p.project && <span className="tag">{p.project.name}</span>}
                    </span>
                    {p.description && <span className="desc">{p.description}</span>}
                    <span className="facts">
                      {sourceLabel(t, p)}
                      {r && ` · ${t('publish.publishedTo', { repo: r.repo })}`}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>
        {current ? (
          <Detail key={current.key} p={current} memory={own?.remembered[current.key]} onReview={(target) => setReviewing({ p: current, target })} />
        ) : (
          <aside className="card detail detail-empty">{t('publish.pick')}</aside>
        )}
      </div>
      {reviewing && <PublishReview p={reviewing.p} target={reviewing.target} onClose={() => setReviewing(null)} onDone={reload} />}
    </div>
  );
}

export function problemText(t: ReturnType<typeof useTranslation>['t'], p: PublishProblem): string {
  return t(`publish.problem.${p.code}`, p.params);
}

function Detail({ p, memory, onReview }: { p: InstalledPackage; memory?: PublishMemory; onReview(t: PublishTarget): void }) {
  const { t } = useTranslation();
  const [check, setCheck] = useState<PublishCheck | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const gh = useGithub();
  const signedIn = gh.account?.status === 'signed_in';
  const [repos, setRepos] = useState<GithubRepo[] | null>(null);
  const [reposError, setReposError] = useState<string | null>(null);
  const [repo, setRepo] = useState(memory?.repo ?? '');
  const [marketplace, setMarketplace] = useState(memory?.marketplace ?? true);
  const [zip, setZip] = useState<ZipResult | null>(null);
  const [zipError, setZipError] = useState<string | null>(null);

  const recheck = () => {
    setCheck(null);
    setCheckError(null);
    window.api
      .publishCheck(p.key)
      .then(setCheck)
      .catch((e: Error) => setCheckError(cleanError(e.message)));
  };
  useEffect(recheck, [p.key]);
  // The repositories the Rigbox app may write to; asked again when the window comes back from GitHub.
  useEffect(() => {
    if (!signedIn) return setRepos(null);
    const load = () =>
      window.api
        .githubRepos()
        .then((r) => {
          setRepos(r);
          setReposError(null);
        })
        .catch((e: Error) => setReposError(cleanError(e.message)));
    void load();
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [signedIn]);
  const chosen = repos?.find((r) => r.fullName === repo) ?? (repos?.length === 1 ? repos[0] : undefined);

  const errors = check?.problems.filter((x) => x.level === 'error') ?? [];
  const warnings = check?.problems.filter((x) => x.level === 'warn') ?? [];
  const canPublish = !!check?.ok && signedIn && !!chosen;

  const exportZip = async () => {
    setZipError(null);
    try {
      const r = await window.api.exportZip(p.key);
      if (r.file) setZip(r);
    } catch (e) {
      setZipError(cleanError((e as Error).message));
    }
  };

  return (
    <aside className="card detail split" aria-label={p.name}>
      <div className="detail-body">
        <div>
          <div className="kind">{t('kind.skill')} · {sourceLabel(t, p)}</div>
          <h2>{p.name}</h2>
        </div>
        {p.description ? <p>{p.description}</p> : <p className="meta">{t('publish.noDescription')}</p>}

        <div className="section">
          <h3>{t('publish.check')}</h3>
          {checkError && <div className="note high">{checkError}</div>}
          {!check && !checkError && <Loading text={t('publish.checking')} />}
          {check && (
            <>
              <span className="meta">
                {check.ok ? t('publish.ready') : t('publish.blocked', { count: errors.length })} · {t('review.fileCount', { count: check.files.length })}, {fmtSize(check.totalBytes)}
              </span>
              {[...errors, ...warnings].map((x, i) => (
                <div key={i} className={`f-line ${x.level === 'error' ? 'high' : 'warn'}`}>{problemText(t, x)}</div>
              ))}
              {!check.ok && (
                <div className="f-actions">
                  <button type="button" onClick={() => void window.api.openPath(p.installPath)}>{t('detail.openFolder')}</button>
                  <button type="button" onClick={recheck}>{t('publish.recheck')}</button>
                </div>
              )}
            </>
          )}
        </div>

        <div className="section gh-section">
          <h3>{t('publish.github')}</h3>
          {gh.account && !signedIn && <GithubSignIn gh={gh} />}
          {signedIn && (
            <>
              <div className="gh-account">
                <img src={githubIcon} alt="" width={16} height={16} className="ink" />
                <b>{gh.account!.login}</b>
                {repos && <span className="tag" title={t('github.repoCount', { count: repos.length })}>{t('github.repoShort', { count: repos.length })}</span>}
                {/* While the list loads, the wait sits on the account's line instead of a line of its own. */}
                {!repos && !reposError && (
                  <span className="meta small gh-loading" role="status">
                    <Spinner />
                    {t('github.loadingRepos')}
                  </span>
                )}
              </div>
              {reposError && <div className="note warn">{reposError}</div>}
              {repos && repos.length === 0 && (
                // Nothing to write to yet: the two steps on GitHub, then back here.
                <div className="gh-empty">
                  <p>{t('github.noRepos')}</p>
                  <div className="btn-row">
                    <button type="button" className="btn small primary" onClick={() => void window.api.openGithub('newRepo', p.name)}>{t('github.newRepo')}</button>
                    <button type="button" className="btn small" onClick={() => void window.api.openGithub('install')}>{t('github.chooseRepos')}</button>
                  </div>
                  <span className="meta small">{t('github.scopeNote')}</span>
                </div>
              )}
              {repos && repos.length > 0 && (
                <>
                  {/* The label above, so the select gets the whole width for the repository's name. */}
                  <div className="gh-field">
                    {/* The label, with what you may do on GitHub beside it, then the select across the panel. */}
                    <div className="gh-field-head">
                      <span id={`repo-${p.key}`}>{t('publish.repo')}</span>
                      <button type="button" className="link plain" onClick={() => void window.api.openGithub('newRepo', p.name)}>+ {t('github.newRepoShort')}</button>
                      <button type="button" className="link plain" onClick={() => void window.api.openGithub('install')}>{t('github.chooseMore')}</button>
                    </div>
                    <Select
                      labelledBy={`repo-${p.key}`}
                      value={chosen?.fullName ?? ''}
                      onChange={setRepo}
                      options={[
                        ...(chosen ? [] : [{ value: '', label: t('github.pickRepo') }]),
                        ...repos.map((r) => {
                          // Your own repositories by name; someone else's (an organisation's) in full.
                          const name = r.fullName.startsWith(`${gh.account!.login}/`) ? r.fullName.slice(gh.account!.login!.length + 1) : r.fullName;
                          return { value: r.fullName, label: r.private ? `${name} · ${t('github.private')}` : name };
                        }),
                      ]}
                    />
                  </div>
                </>
              )}
              <label className="opt gh-opt">
                <input type="checkbox" checked={marketplace} onChange={(e) => setMarketplace(e.target.checked)} />
                <span>
                  {t('publish.marketplace')}
                  <span className="meta small">{t('publish.marketplaceHint')}</span>
                </span>
              </label>
            </>
          )}
        </div>

        <div className="section">
          <h3>{t('publish.claudeAi')}</h3>
          <span className="meta">{t('publish.zipNote')}</span>
          {zipError && <div className="note high">{zipError}</div>}
          {zip?.file && (
            <span className="meta">
              {t('publish.zipSaved', { size: fmtSize(zip.bytes) })}{' '}
              <span className="f-actions">
                <button type="button" onClick={() => void window.api.showZip(zip.file!)}>{t('publish.showZip')}</button>
              </span>
            </span>
          )}
          <div>
            <button type="button" className="btn small" disabled={!check?.ok} onClick={() => void exportZip()}>
              {t('publish.exportZip')}
            </button>
          </div>
        </div>
      </div>
      <div className="detail-foot">
        <button type="button" className="btn primary wide" disabled={!canPublish} onClick={() => chosen && onReview({ repo: chosen.fullName, marketplace })}>
          {memory ? t('publish.republish') : t('publish.reviewPublish')}
        </button>
      </div>
    </aside>
  );
}

const MARK = { add: '+', change: '•', remove: '−' } as const;
const MARK_CLASS = { add: 'added', change: 'changed', remove: 'removed' } as const;

interface FileEntry {
  /** Path in the repo. */
  path: string;
  change: RepoChange;
  /** Path in the skill folder, for skill files. */
  rel?: string;
  /** Text of a generated file. */
  text?: string;
}

/** Everything the commit will contain and do, before it happens; then the result. */
function PublishReview({ p, target, onClose, onDone }: { p: InstalledPackage; target: PublishTarget; onClose(): void; onDone(): void }) {
  const { t } = useTranslation();
  useModalChrome();
  const gh = useGithub();
  const [preview, setPreview] = useState<PublishPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<'review' | 'running' | 'done'>('review');
  const [result, setResult] = useState<PublishResult | null>(null);
  const [file, setFile] = useState<string | null>(null);

  useEffect(() => {
    window.api
      .publishPreview(p.key, target)
      .then((v) => {
        setPreview(v);
        setFile(`${v.folder}/SKILL.md`);
      })
      .catch((e: Error) => setError(cleanError(e.message)));
  }, [p.key, target]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && phase !== 'running' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [phase, onClose]);

  const { generated, skill } = useMemo(() => {
    if (!preview) return { generated: [] as FileEntry[], skill: [] as FileEntry[] };
    const prefix = `${preview.folder}/`;
    const skill: FileEntry[] = Object.entries(preview.changes)
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, change]) => ({ path, change, ...(change === 'remove' ? {} : { rel: path.slice(prefix.length) }) }));
    const generated: FileEntry[] = preview.generated.map((g) => ({ path: g.path, change: preview.changes[g.path] ?? 'add', text: g.text }));
    return { generated, skill };
  }, [preview]);
  const shown = [...generated, ...skill].find((f) => f.path === file) ?? null;
  const counts = { add: 0, change: 0, remove: 0 };
  for (const c of Object.values(preview?.changes ?? {})) if (c === 'add' || c === 'change' || c === 'remove') counts[c]++;
  const nothing = !!preview && counts.add + counts.change + counts.remove === 0;
  const blocked = !preview || !preview.check.ok || nothing || gh.account?.status !== 'signed_in' || phase !== 'review';

  const run = async () => {
    setPhase('running');
    try {
      const r = await window.api.publish(p.key, target);
      setResult(r);
      if (r.ok) onDone();
    } catch (e) {
      setResult({ ok: false, url: null, installCommand: null, marketplaceCommand: null, unchanged: false, verified: null, log: cleanError((e as Error).message) });
    }
    setPhase('done');
  };

  const fileButton = (f: FileEntry, depth: number) => (
    <button key={f.path} type="button" className="mono" style={{ paddingLeft: 8 + depth * 14 }} aria-current={file === f.path} title={`${f.path} · ${t(`publish.change.${f.change}`)}`} onClick={() => setFile(f.path)}>
      <span className="name">
        <FileIcon path={f.path} />
        <span className={`base${f.change === 'remove' ? ' struck' : ''}`}>{f.path.slice(f.path.lastIndexOf('/') + 1)}</span>
      </span>
      {f.change === 'add' || f.change === 'change' || f.change === 'remove' ? (
        <span className={`fmark ${MARK_CLASS[f.change]}`}>{MARK[f.change]}</span>
      ) : (
        <span className="fstate">{t(`publish.change.${f.change}`)}</span>
      )}
    </button>
  );

  // Every file the commit touches as one tree: each folder once, indented under the nearest folder above it.
  const treeRows = useMemo(() => {
    const files = [...generated, ...skill];
    const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
    const dirs = [...new Set(files.map((f) => dirOf(f.path)))].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
    const parent = (d: string) => dirs.filter((x) => x && d.startsWith(`${x}/`)).sort((a, b) => b.length - a.length)[0];
    const depth = (d: string): number => (d === '' ? 0 : parent(d) ? depth(parent(d)!) + 1 : 0);
    return dirs.map((d) => ({
      dir: d,
      label: d && parent(d) ? d.slice(parent(d)!.length + 1) : d,
      depth: depth(d),
      files: files.filter((f) => dirOf(f.path) === d).sort((a, b) => a.path.localeCompare(b.path)),
    }));
  }, [generated, skill]);

  return (
    <div className="review-scrim">
      <div className="review" role="dialog" aria-modal="true" aria-labelledby="publish-title">
        <header className="review-head">
          <div className="grow">
            <div className="meta">{t('publish.kicker')}</div>
            <h1 id="publish-title">{p.name}</h1>
            <div className="src mono">
              <img src={githubIcon} alt="GitHub" width={14} height={14} className="ink" />
              github.com/{preview?.repo ?? target.repo}
              {preview && ` · ${preview.branch}`}
            </div>
          </div>
          {preview && <span className={`risk ${preview.private ? 'medium' : 'low'}`}>{preview.private ? t('publish.privateRepo') : t('publish.publicRepo')}</span>}
          <button type="button" className="icon-btn bare" aria-label={t('install.close')} onClick={onClose} disabled={phase === 'running'}>
            <CloseIcon />
          </button>
        </header>
        {phase === 'running' && <div className="progress-bar" role="progressbar" aria-label={t('publish.running')} />}

        <div className="review-body">
          <nav className="review-files" aria-label={t('review.files')}>
            <div className="head">{t('publish.repoFiles')}</div>
            {!preview && !error && <SkeletonRows n={6} />}
            {preview &&
              treeRows.map((r) => (
                <div key={r.dir || '.'} className="folder">
                  {r.dir && (
                    <div className="dir-head mono" style={{ paddingLeft: 8 + r.depth * 14 }} title={r.dir}>
                      <FolderIcon />
                      <span>{r.label}/</span>
                    </div>
                  )}
                  {r.files.map((f) => fileButton(f, r.dir ? r.depth + 1 : 0))}
                </div>
              ))}
          </nav>

          <section className="review-code" aria-label={t('review.content')}>
            {phase === 'done' && result ? (
              <ResultPane result={result} repo={preview?.repo ?? target.repo} />
            ) : error ? (
              <div className="note high loose">{error}</div>
            ) : !preview ? (
              <Loading text={t('publish.preparing')} />
            ) : shown ? (
              <CodeView skillKey={p.key} entry={shown} />
            ) : null}
          </section>

          <aside className="review-side" aria-label={t('review.assessment')}>
            <h2>{t('publish.check')}</h2>
            {preview && (
              <>
                <p className="meta">{preview.check.ok ? t('publish.ready') : t('publish.blocked', { count: preview.check.problems.filter((x) => x.level === 'error').length })}</p>
                {preview.check.problems.map((x, i) => (
                  <div key={i} className={`f-line ${x.level === 'error' ? 'high' : 'warn'}`}>{problemText(t, x)}</div>
                ))}
              </>
            )}
            {preview?.private && <div className="note warn">{t('publish.privateNote')}</div>}

            <div className="side-sec">
              <h3>{t('publish.onGithub')}</h3>
              {preview ? (
                <>
                  <p className="meta">
                    {nothing
                      ? t('publish.nothing')
                      : t('publish.oneCommit', { branch: preview.branch, add: counts.add, change: counts.change, remove: counts.remove })}
                  </p>
                  {preview.empty && <p className="meta small">{t('publish.emptyRepo')}</p>}
                  {!nothing && <div className="cmd mono">{preview.message.split('\n')[0]}</div>}
                </>
              ) : (
                <span className="meta">…</span>
              )}
              <span className="meta small">{t('publish.apiNote')}</span>
            </div>

            {preview && (
              <div className="side-sec">
                <h3>{t('publish.afterwards')}</h3>
                <div className="cmd mono">
                  <CommandLines lines={[preview.installCommand, ...(preview.marketplaceCommand ? preview.marketplaceCommand.split('\n') : [])]} />
                </div>
              </div>
            )}
          </aside>
        </div>

        <footer className="review-foot">
          {phase === 'review' && (
            <>
              <span className="grow meta">{gh.account?.login ? t('publish.asUser', { login: gh.account.login }) : ''}</span>
              <button type="button" className="btn quiet" onClick={onClose}>{t('install.cancel')}</button>
              <button type="button" className="btn primary" disabled={blocked} onClick={() => void run()}>
                {t('publish.push', { repo: preview?.repo ?? target.repo })}
              </button>
            </>
          )}
          {phase === 'running' && (
            <span className="grow meta running-line">
              <Spinner /> {t('publish.running')}
            </span>
          )}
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

function CodeView({ skillKey, entry }: { skillKey: string; entry: FileEntry }) {
  const { t } = useTranslation();
  const [content, setContent] = useState<FileContent | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setErr(null);
    if (entry.text !== undefined) return setContent({ path: entry.path, text: entry.text, reason: null });
    if (!entry.rel) return setContent(null);
    let live = true;
    setContent(null);
    window.api
      .publishFile(skillKey, entry.rel)
      .then((c) => live && setContent(c))
      .catch((e: Error) => live && setErr(cleanError(e.message)));
    return () => {
      live = false;
    };
  }, [skillKey, entry]);

  useEffect(() => {
    box.current?.scrollTo({ top: 0 });
  }, [content]);

  const lines = content?.text?.split(/\r?\n/) ?? [];
  const note =
    entry.change === 'remove'
      ? t('publish.removedNote')
      : entry.change === 'keep'
        ? t('publish.keptNote')
        : entry.text !== undefined
          ? t('publish.generated')
          : entry.change === 'same'
            ? t('publish.change.same')
            : null;
  return (
    <>
      <div className="code-head">
        <FileIcon path={entry.path} />
        <strong className="mono">{entry.path}</strong>
        {note && <span className="meta">{note}</span>}
      </div>
      <div className="code mono" ref={box}>
        {err && <div className="note high loose">{err}</div>}
        {entry.change === 'remove' && <div className="meta pad">{t('publish.removedNote')}</div>}
        {entry.change !== 'remove' && !content && !err && <SkeletonRows n={12} code />}
        {content && content.text === null && <div className="meta pad">{t(`review.noText.${content.reason ?? 'missing'}`)}</div>}
        {entry.change !== 'remove' &&
          lines.slice(0, 4000).map((l, i) => (
            <div key={i} className="ln">
              <span className="no">{i + 1}</span>
              <span className="tx">{l || ' '}</span>
            </div>
          ))}
      </div>
    </>
  );
}

function ResultPane({ result, repo }: { result: PublishResult; repo: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const commands = [result.installCommand, ...(result.marketplaceCommand ? result.marketplaceCommand.split('\n') : [])].filter((c): c is string => !!c);
  const copy = () => {
    void navigator.clipboard.writeText(commands.join('\n')).then(() => setCopied(true));
  };
  return (
    <div className="pad-lg result">
      <div className={`note ${result.ok ? 'info' : 'high'}`}>
        {!result.ok ? t('publish.failed') : result.unchanged ? t('publish.unchanged') : t('publish.done')}
        {result.ok && (
          <div className="note-actions text">
            <button type="button" className="strong" onClick={() => void window.api.openGithub('repo', repo)}>{t('publish.openRepo')}</button>
            {commands.length > 0 && <button type="button" onClick={copy}>{copied ? t('publish.copied') : t('publish.copy')}</button>}
          </div>
        )}
      </div>
      {result.ok && result.verified !== null && (
        <span className={`f-line ${result.verified ? 'info' : 'warn'}`}>{result.verified ? t('publish.verified') : t('publish.notVerified')}</span>
      )}
      {result.ok && commands.length > 0 && (
        <div className="cmd mono">
          <CommandLines lines={commands} />
        </div>
      )}
      {result.log && <pre className="output mono tall">{result.log}</pre>}
    </div>
  );
}
