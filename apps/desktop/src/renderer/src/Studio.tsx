import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DraftCheck, DraftFile, HistoryEntry, SkillDraft, StudioTarget } from '@rigbox/shared';
import { ClaudeKeyForm, useClaudeKey, useStudioEngine } from './ClaudeKey';
import { AGENT_ICON } from './format';
import { CheckIcon, FolderIcon } from './Icons';
import { cleanError, FileIcon } from './InstallReview';
import { Loading, Spinner } from './Loading';
import { problemText } from './Publish';
import { Select } from './Select';

// Skill Studio (§6.4.1): describe the skill, Claude writes a draft, you edit it, Rigbox saves it.

interface Request {
  purpose: string;
  examples: string;
  notes: string;
}

interface Draft {
  skillMd: string;
  files: DraftFile[];
  should: string;
  shouldNot: string;
  suggestions: string[];
  usage: SkillDraft['usage'];
  model: string;
  engine: SkillDraft['engine'];
}

const lines = (s: string) => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const TARGETS: StudioTarget[] = ['claude', 'codex', 'both'];

export function Studio({ onUndo, hidden, onSettings }: { onUndo(id: string): void; hidden?: boolean; onSettings(): void }) {
  const { t } = useTranslation();
  const { key, setKey } = useClaudeKey();
  const engine = useStudioEngine();
  const via = engine?.engine;
  // Ready when the chosen way to reach Claude is there: Claude Code installed, or a key saved.
  const ready = !!engine && (via === 'api' ? !!key?.set : !!via && engine.installed[via]);
  const [model, setModel] = useState('');
  const [req, setReq] = useState<Request>({ purpose: '', examples: '', notes: '' });
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState<HistoryEntry | null>(null);

  useEffect(() => void window.api.studioModel().then(setModel), []);

  const write = async () => {
    setDrafting(true);
    setError(null);
    try {
      const d = await window.api.draftSkill({ purpose: req.purpose.trim(), examples: lines(req.examples), notes: req.notes });
      setDraft({ skillMd: d.skillMd, files: d.files, should: d.triggers.should.join('\n'), shouldNot: d.triggers.shouldNot.join('\n'), suggestions: d.suggestions, usage: d.usage, model: d.model, engine: d.engine });
    } catch (e) {
      const m = cleanError((e as Error).message);
      setError(t(`studio.error.${m}`, { defaultValue: m }));
    } finally {
      setDrafting(false);
    }
  };

  const restart = (keepRequest: boolean) => {
    if (draft && !saved && !window.confirm(t('studio.discard'))) return;
    setDraft(null);
    setSaved(null);
    setError(null);
    if (!keepRequest) setReq({ purpose: '', examples: '', notes: '' });
  };

  return (
    // Kept mounted while you look at other pages, so a draft (or one being written) is still here when you come back.
    <div className="page fill" style={hidden ? { display: 'none' } : undefined}>
      {!draft && (
        <header className="page-head">
          <div>
            <h1>{t('nav.studio')}</h1>
            <p className="lead">{t('studio.lead')}</p>
          </div>
        </header>
      )}

      {engine && via && via !== 'api' && !engine.installed[via] && (
        <section className="card studio-form">
          <p>{t('studio.noCli', { agent: t(`settings.engines.${via}`), bin: via })}</p>
          <div className="btn-row">
            <button type="button" className="btn small" onClick={onSettings}>{t('studio.chooseEngine')}</button>
          </div>
        </section>
      )}

      {engine && via === 'api' && key && !key.set && (
        <section className="card studio-form">
          <p>{t('studio.needKey')}</p>
          <ClaudeKeyForm onSaved={setKey} />
          <div className="btn-row">
            <button type="button" className="btn small" onClick={onSettings}>{t('studio.chooseEngine')}</button>
          </div>
        </section>
      )}

      {ready && !draft && (
        <section className="card studio-form" aria-busy={drafting}>
          <label className="field">
            <span>{t('studio.purpose')}</span>
            <span className="hint">{t('studio.purposeHint')}</span>
            <textarea rows={4} value={req.purpose} disabled={drafting} onChange={(e) => setReq({ ...req, purpose: e.target.value })} />
          </label>
          <label className="field">
            <span>{t('studio.examples')}</span>
            <span className="hint">{t('studio.examplesHint')}</span>
            <textarea rows={4} value={req.examples} disabled={drafting} onChange={(e) => setReq({ ...req, examples: e.target.value })} />
          </label>
          <label className="field">
            <span>{t('studio.notes')}</span>
            <span className="hint">{t('studio.notesHint')}</span>
            <textarea rows={5} value={req.notes} disabled={drafting} onChange={(e) => setReq({ ...req, notes: e.target.value })} />
          </label>
          <div className="studio-via">
            <span className="via">{t('studio.via', { agent: via ? t(`settings.engines.${via}`) : '' })}</span>
            <button type="button" className="link plain" disabled={drafting} onClick={onSettings}>{t('studio.change')}</button>
          </div>
          <span className="meta small">{via === 'claude' ? t('studio.sendsClaude') : via === 'codex' ? t('studio.sendsCodex') : t('studio.sends', { model })}</span>
          {error && <div className="note high">{error}</div>}
          <div className="btn-row studio-actions">
            {/* The Write button stays where it is and shows the wait; Cancel sits beside it. */}
            <button type="button" className="btn primary" disabled={drafting || req.purpose.trim().length < 10} aria-busy={drafting} onClick={() => void write()}>
              {drafting && <Spinner />}
              {drafting ? t('studio.writingShort') : t('studio.write')}
            </button>
            {drafting && (
              <>
                <button type="button" className="btn" onClick={() => void window.api.cancelDraft()}>{t('install.cancel')}</button>
                <span className="meta">{t('studio.writingHint')}</span>
              </>
            )}
          </div>
        </section>
      )}

      {draft && (
        <DraftEditor draft={draft} onChange={setDraft} saved={saved} onSaved={setSaved} onUndo={onUndo} onRestart={restart} />
      )}
    </div>
  );
}


const TRIGGERS = 'evals/triggers.json';

/** The draft's files as a folder tree: SKILL.md at the top, then references/ and evals/. */
function tree(files: DraftFile[]): [string, string[]][] {
  return [
    ['', ['SKILL.md']],
    ...(files.length ? ([['references', files.map((f) => f.path)]] as [string, string[]][]) : []),
    ['evals', [TRIGGERS]],
  ];
}

/** Lines of SKILL.md coloured by what they are: frontmatter, headings. Colour only, so the text keeps its width. */
function lineKinds(lines: string[]): string[] {
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  return lines.map((l, i) => (end > 0 && i <= end ? 'fm' : /^#{1,6}\s/.test(l) ? 'h' : ''));
}

/**
 * A code view you can type in: the numbered lines are drawn underneath and a transparent textarea
 * with the same font, padding and wrapping sits on top, so numbers stay with their (wrapped) lines.
 */
function CodeEditor({ label, value, onChange, readOnly, marked }: { label: string; value: string; onChange(v: string): void; readOnly: boolean; marked: Set<number> }) {
  const lines = value.split('\n');
  const kinds = lineKinds(lines);
  return (
    <div className="code mono code-editor">
      <div className="ce-wrap">
        <div aria-hidden>
          {lines.map((l, i) => (
            <div key={i} className={`ln ${kinds[i]}${marked.has(i + 1) ? ' hit high' : ''}`}>
              <span className="no">{i + 1}</span>
              <span className="tx">{l || ' '}</span>
            </div>
          ))}
        </div>
        <textarea className="ce-input" aria-label={label} spellCheck={false} readOnly={readOnly} value={value} onChange={(e) => onChange(e.target.value)} />
      </div>
    </div>
  );
}

function DraftEditor({
  draft,
  onChange,
  saved,
  onSaved,
  onUndo,
  onRestart,
}: {
  draft: Draft;
  onChange(d: Draft): void;
  saved: HistoryEntry | null;
  onSaved(e: HistoryEntry | null): void;
  onUndo(id: string): void;
  onRestart(keepRequest: boolean): void;
}) {
  const { t, i18n } = useTranslation();
  const [file, setFile] = useState('SKILL.md');
  const [check, setCheck] = useState<DraftCheck | null>(null);
  const [target, setTarget] = useState<StudioTarget>('claude');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editTriggers, setEditTriggers] = useState(false);
  const usd = useMemo(() => new Intl.NumberFormat(i18n.language, { style: 'currency', currency: 'USD', maximumFractionDigits: 3 }), [i18n.language]);
  const num = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);

  // Checked as you type, a moment after you stop.
  useEffect(() => {
    let live = true;
    const id = setTimeout(() => {
      window.api
        .checkDraft(draft.skillMd, draft.files)
        .then((c) => live && setCheck(c))
        .catch((e: Error) => live && setError(cleanError(e.message)));
    }, 300);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [draft.skillMd, draft.files, saved]);

  const ref = draft.files.find((f) => f.path === file);
  const problems = [...(check?.problems.filter((p) => p.level === 'error') ?? []), ...(check?.problems.filter((p) => p.level === 'warn') ?? [])];
  const errors = problems.filter((p) => p.level === 'error').length;
  // Problems that point at a file (a key pasted in): counted in the tree, marked on their line.
  const fileOf = (p: (typeof problems)[number]) => p.params.file ?? 'SKILL.md';
  const perFile = new Map<string, number>();
  for (const p of problems) {
    const f = fileOf(p);
    if (f) perFile.set(f, (perFile.get(f) ?? 0) + 1);
  }
  const marked = new Set(problems.filter((p) => p.params.file === file && p.params.line).map((p) => Number(p.params.line)));
  // Once saved, the name is "taken" by this very skill: that is not a problem to show.
  const taken = !saved && !!check?.taken.includes(target);
  const editable = !saved;
  const name = check?.name || '…';
  const agents = target === 'both' ? (['claude-code', 'codex'] as const) : target === 'codex' ? (['codex'] as const) : (['claude-code'] as const);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const r = await window.api.saveSkill({
        skillMd: draft.skillMd,
        files: draft.files,
        triggers: { should: lines(draft.should), shouldNot: lines(draft.shouldNot) },
        target,
      });
      if (r.ok) onSaved(r.entry);
      else setError(r.entry.output);
    } catch (e) {
      setError(cleanError((e as Error).message));
    } finally {
      setSaving(false);
    }
  };

  const should = lines(draft.should);
  const shouldNot = lines(draft.shouldNot);
  // evals/triggers.json is shown as it will be written; the prompts are edited in their own card.
  const isTriggers = file === TRIGGERS;
  const text = file === 'SKILL.md' ? draft.skillMd : isTriggers ? JSON.stringify({ version: 1, should, shouldNot }, null, 2) + '\n' : (ref?.text ?? '');
  const lineCount = (p: string) => (p === 'SKILL.md' ? draft.skillMd : (draft.files.find((f) => f.path === p)?.text ?? '')).split('\n').length;

  return (
    <>
      <header className="page-head studio-head">
        <div>
          <div className="studio-path">
            <span className="mono">{check?.paths ? check.paths[target] : t('nav.studio')}</span>
            {agents.map((a) => (
              <img key={a} src={AGENT_ICON[a].src} alt={AGENT_ICON[a].label} className={AGENT_ICON[a].ink ? 'ink' : undefined} width={15} height={15} />
            ))}
          </div>
          <h1>{name}</h1>
        </div>
        <span className="meta studio-state">{saved ? t('studio.stateSaved') : t('studio.stateDraft')}</span>
        {saved ? (
          <button type="button" className="btn primary" onClick={() => onRestart(false)}>{t('studio.another')}</button>
        ) : (
          <>
            <div className="studio-target" title={t('studio.target')}>
              <Select value={target} onChange={(v) => setTarget(v as StudioTarget)} options={TARGETS.map((x) => ({ value: x, label: `${t('studio.target')}: ${t(`studio.targets.${x}`)}` }))} />
            </div>
            <button type="button" className="btn" disabled={saving} onClick={() => onRestart(true)}>{t('studio.editRequest')}</button>
            <button type="button" className="btn primary" disabled={!check?.ok || taken || saving} onClick={() => void save()}>{t('studio.save')}</button>
          </>
        )}
      </header>

      {saved && (
        <div className="studio-saved" role="status">
          <span className="ok-mark" aria-hidden><CheckIcon /></span>
          <span className="grow">
            <b>{t('studio.saved', { name: saved.name })}</b> {t('studio.savedHint')}
          </span>
          {saved.undoable && (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                onUndo(saved.id);
                onSaved(null); // back to the draft, to change it and save again
              }}
            >
              {t('action.undo')}
            </button>
          )}
        </div>
      )}

      <div className="studio-cols">
        <section className="studio-main" aria-label={t('review.content')}>
          {!saved && (problems.length > 0 || taken || error) && (
            <div className="card studio-notes">
              {problems.map((x, i) => (
                <button key={i} type="button" className={`f-line studio-problem ${x.level === 'error' ? 'high' : 'warn'}`} onClick={() => setFile(fileOf(x))}>
                  {problemText(t, x)}
                </button>
              ))}
              {taken && <div className="f-line high">{t('studio.taken', { name: check?.name })}</div>}
              {error && <div className="note high">{error}</div>}
            </div>
          )}
          <article className="card studio-file">
            <nav className="review-files studio-tree" aria-label={t('review.files')}>
              <div className="dir-head mono root" title={name}>
                <FolderIcon />
                <span>{name}/</span>
              </div>
              {tree(draft.files).map(([dir, paths]) => (
                <div key={dir || '.'} className="folder">
                  {dir && (
                    <div className="dir-head mono nested" title={dir}>
                      <FolderIcon />
                      <span>{dir}/</span>
                    </div>
                  )}
                  {paths.map((p) => (
                    <button key={p} type="button" className={`mono ${dir ? 'nested2' : 'nested'}`} aria-current={file === p} title={p} onClick={() => setFile(p)}>
                      <span className="name">
                        <FileIcon path={p} />
                        <span className="base">{p.slice(p.lastIndexOf('/') + 1)}</span>
                      </span>
                      {perFile.get(p) ? <span className="count high">{perFile.get(p)}</span> : p !== TRIGGERS && <span className="count">{lineCount(p)}</span>}
                    </button>
                  ))}
                </div>
              ))}
            </nav>
            <div className="studio-code">
              <div className="file-head">
                <FileIcon path={file} />
                <span className="mono path">{file}</span>
                <span className="mono lines">{t('studio.lines', { count: text.split('\n').length })}</span>
                <span className="meta grow-right">
                  {isTriggers ? t('studio.triggersJson') : !check ? t('publish.checking') : check.ok ? t('studio.ready') : t('studio.blocked', { count: errors })}
                </span>
              </div>
              <CodeEditor
                label={file}
                value={text}
                readOnly={!editable || isTriggers}
                marked={marked}
                onChange={(v) =>
                  file === 'SKILL.md'
                    ? onChange({ ...draft, skillMd: v })
                    : onChange({ ...draft, files: draft.files.map((f) => (f.path === file ? { ...f, text: v } : f)) })
                }
              />
            </div>
          </article>
        </section>

        <aside className="card studio-side" aria-label={t('studio.triggersTab')}>
          <div className="side-title">
            <h2>{t('studio.triggersTab')}</h2>
            <span className="mono meta">{TRIGGERS}</span>
          </div>
          <div className="score-tiles">
            <div className="tile"><span>{t('studio.should')}</span><b>{should.length}</b></div>
            <div className="tile"><span>{t('studio.shouldNot')}</span><b>{shouldNot.length}</b></div>
          </div>
          {editTriggers && editable ? (
            <div className="trigger-edit">
              <label className="field">
                <span>{t('studio.should')}</span>
                <textarea rows={8} value={draft.should} onChange={(e) => onChange({ ...draft, should: e.target.value })} />
              </label>
              <label className="field">
                <span>{t('studio.shouldNot')}</span>
                <textarea rows={8} value={draft.shouldNot} onChange={(e) => onChange({ ...draft, shouldNot: e.target.value })} />
              </label>
            </div>
          ) : (
            <ul className="cases">
              {should.map((x, i) => (
                <li key={`y${i}`}><span className="badge yes">{t('studio.badgeYes')}</span><span>{x}</span></li>
              ))}
              {shouldNot.map((x, i) => (
                <li key={`n${i}`}><span className="badge no">{t('studio.badgeNo')}</span><span>{x}</span></li>
              ))}
            </ul>
          )}
          {editable && (
            <div className="btn-row">
              <button type="button" className="btn small" onClick={() => setEditTriggers(!editTriggers)}>{editTriggers ? t('studio.doneTriggers') : t('studio.editTriggers')}</button>
            </div>
          )}
          <p className="meta small foot">{t('studio.triggersHint')}</p>

          {draft.suggestions.length > 0 && (
            <div className="side-section">
              <h3>{t('studio.suggestions')}</h3>
              {draft.suggestions.map((x, i) => (
                <p key={i} className="studio-suggest">{x}</p>
              ))}
            </div>
          )}
          <p className="meta small foot">
            {t(draft.engine === 'claude' ? 'studio.usageClaude' : draft.engine === 'codex' ? 'studio.usageCodex' : 'studio.usage', {
              input: num.format(draft.usage.inputTokens),
              output: num.format(draft.usage.outputTokens),
              usd: usd.format(draft.usage.usd),
              model: draft.model,
            })}
          </p>
        </aside>
      </div>
    </>
  );
}
