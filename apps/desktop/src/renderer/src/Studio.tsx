import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DraftCheck, DraftFile, HistoryEntry, SkillDraft, SkillSource, StudioEngine, StudioTarget, TriggerScore } from '@rigbox/shared';
import { ClaudeKeyForm, useClaudeKey, useStudioEngine } from './ClaudeKey';
import { AGENT_ICON } from './format';
import { CheckIcon, FolderIcon } from './Icons';
import { cleanError, FileIcon } from './InstallReview';
import { Loading, Spinner } from './Loading';
import { problemText } from './Publish';
import { Select } from './Select';
import { AiBox, correct, ProposalDiff, ProposalSide, type AiPhase, type Proposal } from './StudioAi';

// Skill Studio (§6.4.1): describe the skill, Claude writes a draft, you edit it, Rigbox saves it.
// A skill already installed opens here too: in place if you made it, else as a copy to save as your own.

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
  /** How the model wrote it; null for a skill opened from disk. */
  usage: SkillDraft['usage'] | null;
  model: string;
  engine: SkillDraft['engine'] | null;
}

/** What decides whether an opened skill has unsaved changes. */
const snapshot = (d: Draft) => JSON.stringify([d.skillMd, d.files, lines(d.should), lines(d.shouldNot)]);

const fromSource = (s: SkillSource): Draft => ({
  skillMd: s.skillMd,
  files: s.files,
  should: s.triggers?.should.join('\n') ?? '',
  shouldNot: s.triggers?.shouldNot.join('\n') ?? '',
  suggestions: [],
  usage: null,
  model: '',
  engine: null,
});

const lines = (s: string) => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const TARGETS: StudioTarget[] = ['claude', 'codex', 'both'];

export function Studio({ onUndo, hidden, onSettings, open }: { onUndo(id: string): void; hidden?: boolean; onSettings(): void; open: { key: string; n: number } | null }) {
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
  // The installed skill the draft came from, if any, and the state on disk to compare against.
  const [opened, setOpened] = useState<SkillSource | null>(null);
  const [base, setBase] = useState('');

  useEffect(() => void window.api.studioModel().then(setModel), []);

  // Opened from the Library.
  useEffect(() => {
    if (!open) return;
    if (draft && !saved && (!opened || snapshot(draft) !== base) && !window.confirm(t('studio.discard'))) return;
    let live = true;
    setError(null);
    window.api
      .openSkill(open.key)
      .then((s) => {
        if (!live) return;
        const d = fromSource(s);
        setOpened(s);
        setDraft(d);
        setBase(snapshot(d));
        setSaved(null);
      })
      .catch((e: Error) => live && setError(cleanError(e.message)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open?.n]);

  const write = async () => {
    setDrafting(true);
    setError(null);
    try {
      const d = await window.api.draftSkill({ purpose: req.purpose.trim(), examples: lines(req.examples), notes: req.notes });
      setOpened(null);
      setDraft({ skillMd: d.skillMd, files: d.files, should: d.triggers.should.join('\n'), shouldNot: d.triggers.shouldNot.join('\n'), suggestions: d.suggestions, usage: d.usage, model: d.model, engine: d.engine });
    } catch (e) {
      const m = cleanError((e as Error).message);
      setError(t(`studio.error.${m}`, { defaultValue: m }));
    } finally {
      setDrafting(false);
    }
  };

  const restart = (keepRequest: boolean) => {
    const unsaved = !!draft && !saved && (!opened || snapshot(draft) !== base);
    if (unsaved && !window.confirm(t('studio.discard'))) return;
    setDraft(null);
    setSaved(null);
    setError(null);
    setOpened(null);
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

      {!draft && engine && via && via !== 'api' && !engine.installed[via] && (
        <section className="card studio-form">
          <p>{t('studio.noCli', { agent: t(`settings.engines.${via}`), bin: via })}</p>
          <div className="btn-row">
            <button type="button" className="btn small" onClick={onSettings}>{t('studio.chooseEngine')}</button>
          </div>
        </section>
      )}

      {!draft && engine && via === 'api' && key && !key.set && (
        <section className="card studio-form">
          <p>{t('studio.needKey')}</p>
          <ClaudeKeyForm onSaved={setKey} />
          <div className="btn-row">
            <button type="button" className="btn small" onClick={onSettings}>{t('studio.chooseEngine')}</button>
          </div>
        </section>
      )}

      {ready && !draft && (
        <div className="studio-start">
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
        {/* Beside the form: how it is written and what leaves the machine. */}
        <aside className="card studio-aside">
          <div className="side-section">
            <h3>{t('studio.engineTitle')}</h3>
            <div className="studio-engine">
              {via && <img src={AGENT_ICON[via === 'codex' ? 'codex' : 'claude-code'].src} alt="" className={AGENT_ICON[via === 'codex' ? 'codex' : 'claude-code'].ink ? 'ink' : undefined} width={18} height={18} />}
              <b className="grow">{via ? t(`settings.engines.${via}`) : ''}</b>
              <button type="button" className="link plain" disabled={drafting} onClick={onSettings}>{t('studio.change')}</button>
            </div>
          </div>
          <div className="side-section">
            <h3>{t('studio.sentTitle')}</h3>
            <p className="meta small">{via === 'claude' ? t('studio.sendsClaude') : via === 'codex' ? t('studio.sendsCodex') : t('studio.sends', { model })}</p>
          </div>
          <div className="side-section">
            <h3>{t('studio.editTitle')}</h3>
            <p className="meta small">{t('studio.editTip')}</p>
          </div>
        </aside>
        </div>
      )}

      {draft && (
        <DraftEditor
          key={opened?.key ?? 'new'}
          draft={draft}
          onChange={setDraft}
          saved={saved}
          onSaved={(e) => {
            setSaved(e);
            if (!e || !opened?.editable) return;
            setBase(snapshot(draft));
            // The save raised the skill's version: take SKILL.md back from disk, so the next save counts from it.
            void window.api.openSkill(opened.key).then((s) => {
              setOpened(s);
              setDraft((d) => {
                if (!d) return d;
                const next = { ...d, skillMd: s.skillMd };
                setBase(snapshot(next));
                return next;
              });
            });
          }}
          onUndo={(id) => {
            onUndo(id);
            if (opened?.editable) setBase(snapshot(fromSource(opened))); // the old version is back
          }}
          onRestart={restart}
          inPlace={opened?.editable ? opened : null}
          copyOf={opened && !opened.editable ? opened : null}
          dirty={!opened || snapshot(draft) !== base}
          ready={ready}
          engine={via ?? null}
          onSettings={onSettings}
        />
      )}
    </div>
  );
}


const TRIGGERS = 'evals/triggers.json';

/** The skill's files as a folder tree: the top folder first, then each folder in name order. */
function tree(files: DraftFile[], others: string[]): [string, string[]][] {
  const dirs = new Map<string, string[]>([['', ['SKILL.md']]]);
  for (const p of [...files.map((f) => f.path), TRIGGERS, ...others]) {
    const d = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    dirs.set(d, [...(dirs.get(d) ?? []), p]);
  }
  return [...dirs].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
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
  inPlace,
  copyOf,
  dirty,
  ready,
  engine,
  onSettings,
}: {
  draft: Draft;
  onChange(d: Draft): void;
  saved: HistoryEntry | null;
  onSaved(e: HistoryEntry | null): void;
  onUndo(id: string): void;
  onRestart(keepRequest: boolean): void;
  /** A skill you made, saved over its own folder. */
  inPlace: SkillSource | null;
  /** An installed skill opened as a copy, saved as a new one. */
  copyOf: SkillSource | null;
  /** Differs from what is on disk (always true for a new draft). */
  dirty: boolean;
  /** The chosen way to reach a model is there. */
  ready: boolean;
  engine: StudioEngine | null;
  onSettings(): void;
}) {
  const { t, i18n } = useTranslation();
  const [file, setFile] = useState('SKILL.md');
  const [check, setCheck] = useState<DraftCheck | null>(null);
  const [target, setTarget] = useState<StudioTarget>('claude');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editTriggers, setEditTriggers] = useState(false);
  // Improving with AI: the last score (with the prompts it was for), the proposal, and the call running.
  const [scored, setScored] = useState<{ score: TriggerScore; prompts: string } | null>(null);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [phase, setPhase] = useState<AiPhase | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [ask, setAsk] = useState('');
  const [askMore, setAskMore] = useState('');
  const usd = useMemo(() => new Intl.NumberFormat(i18n.language, { style: 'currency', currency: 'USD', maximumFractionDigits: 3 }), [i18n.language]);
  const num = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);

  // Checked as you type, a moment after you stop.
  useEffect(() => {
    let live = true;
    const id = setTimeout(() => {
      window.api
        .checkDraft(draft.skillMd, draft.files, inPlace?.key)
        .then((c) => live && setCheck(c))
        .catch((e: Error) => live && setError(cleanError(e.message)));
    }, 300);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [draft.skillMd, draft.files, saved, inPlace?.key]);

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
  const taken = !saved && !inPlace && !!check?.taken.includes(target);
  const others = (inPlace ?? copyOf)?.others ?? [];
  const editable = !saved;
  const name = check?.name || '…';
  const agents = target === 'both' ? (['claude-code', 'codex'] as const) : target === 'codex' ? (['codex'] as const) : (['claude-code'] as const);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const body = { skillMd: draft.skillMd, files: draft.files, triggers: { should: lines(draft.should), shouldNot: lines(draft.shouldNot) } };
      const r = inPlace ? await window.api.saveSkillEdit({ key: inPlace.key, ...body }) : await window.api.saveSkill({ ...body, target });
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
  const prompts = JSON.stringify([should, shouldNot]);
  const hasTests = should.length + shouldNot.length > 0;
  // The score holds while the description and the prompts are what was scored.
  const score = scored && scored.prompts === prompts && !!check && scored.score.description === check.description ? scored.score : null;
  const aiFail = (e: unknown) => {
    const m = cleanError((e as Error).message);
    if (m !== 'cancelled') setAiError(t(`studio.error.${m}`, { defaultValue: m }));
  };
  const sum = (a: Proposal['usage'], b: Proposal['usage']) => ({ inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens, usd: a.usd + b.usd });

  const runTest = async () => {
    setAiError(null);
    setPhase('testing');
    try {
      const s = await window.api.scoreTriggers({ skillMd: draft.skillMd, triggers: { should, shouldNot } });
      setScored({ score: s, prompts });
    } catch (e) {
      aiFail(e);
    } finally {
      setPhase(null);
    }
  };

  /** Asks for an improvement: of the editor's version, or of the proposal when asking for more. */
  const improve = async () => {
    const triggers = { should, shouldNot };
    const src = proposal ? { skillMd: proposal.imp.skillMd, files: proposal.imp.files } : { skillMd: draft.skillMd, files: draft.files };
    let usage = proposal?.usage ?? { inputTokens: 0, outputTokens: 0, usd: 0 };
    setAiError(null);
    try {
      let before = proposal ? proposal.before : score;
      if (!before && !proposal && hasTests) {
        setPhase('scoring');
        before = await window.api.scoreTriggers({ skillMd: draft.skillMd, triggers });
        setScored({ score: before, prompts });
        usage = sum(usage, before.usage);
      }
      const basis = proposal ? proposal.after : before;
      const failing = basis ? { should: should.filter((_, i) => !basis.should[i]), shouldNot: shouldNot.filter((_, i) => basis.shouldNot[i]) } : null;
      setPhase('writing');
      const imp = await window.api.improveSkill({ ...src, triggers, instruction: (proposal ? askMore : ask).trim(), failing, language: i18n.language });
      usage = sum(usage, imp.usage);
      let after = basis;
      if (hasTests && imp.skillMd !== src.skillMd) {
        setPhase('rescoring');
        after = await window.api.scoreTriggers({ skillMd: imp.skillMd, triggers });
        usage = sum(usage, after.usage);
      }
      setProposal({ imp, before, after, usage });
      setAskMore('');
    } catch (e) {
      aiFail(e);
    } finally {
      setPhase(null);
    }
  };

  const apply = () => {
    if (!proposal) return;
    onChange({ ...draft, skillMd: proposal.imp.skillMd, files: proposal.imp.files });
    if (proposal.after) setScored({ score: proposal.after, prompts });
    setProposal(null);
    setAsk('');
    setFile('SKILL.md');
  };

  const lineCount = (p: string) => (p === 'SKILL.md' ? draft.skillMd : (draft.files.find((f) => f.path === p)?.text ?? '')).split('\n').length;

  return (
    <>
      <header className="page-head studio-head">
        <div>
          <div className="studio-path">
            {(() => {
              const where = inPlace ? inPlace.path : check?.paths ? check.paths[target] : t('nav.studio');
              // Cut from the front when it does not fit: the skill's own folder, at the end, stays in view.
              return <span className="mono cut-start" title={where}><span dir="ltr">{where}</span></span>;
            })()}
            {!inPlace && agents.map((a) => (
              <img key={a} src={AGENT_ICON[a].src} alt={AGENT_ICON[a].label} className={AGENT_ICON[a].ink ? 'ink' : undefined} width={15} height={15} />
            ))}
          </div>
          <h1>
            {name}
            {check?.version && <span className="mono studio-version">v{check.version.replace(/^v/, '')}</span>}
          </h1>
        </div>
        <span className="meta studio-state">
          {saved ? t('studio.stateSaved') : inPlace ? (dirty ? t('studio.stateEdited') : t('studio.stateOpened')) : copyOf ? t('studio.stateCopy') : t('studio.stateDraft')}
        </span>
        {saved && inPlace ? (
          <>
            <button type="button" className="btn" onClick={() => onSaved(null)}>{t('studio.keepEditing')}</button>
            <button type="button" className="btn primary" onClick={() => onRestart(false)}>{t('studio.done')}</button>
          </>
        ) : saved ? (
          <button type="button" className="btn primary" onClick={() => onRestart(false)}>{t('studio.another')}</button>
        ) : inPlace ? (
          <>
            <button type="button" className="btn" disabled={saving} onClick={() => onRestart(false)}>{t('studio.close')}</button>
            <button type="button" className="btn primary" disabled={!check?.ok || !dirty || saving || !!proposal || !!phase} onClick={() => void save()}>{t('studio.saveChanges')}</button>
          </>
        ) : (
          <>
            <div className="studio-target" title={t('studio.target')}>
              <Select value={target} onChange={(v) => setTarget(v as StudioTarget)} options={TARGETS.map((x) => ({ value: x, label: `${t('studio.target')}: ${t(`studio.targets.${x}`)}` }))} />
            </div>
            <button type="button" className="btn" disabled={saving} onClick={() => onRestart(!copyOf)}>{copyOf ? t('studio.close') : t('studio.editRequest')}</button>
            <button type="button" className="btn primary" disabled={!check?.ok || taken || saving || !!proposal || !!phase} onClick={() => void save()}>{t('studio.save')}</button>
          </>
        )}
      </header>

      {saved && (
        <div className="studio-saved" role="status">
          <span className="ok-mark" aria-hidden><CheckIcon /></span>
          <span className="grow">
            <b>{t(inPlace ? 'studio.savedEdit' : 'studio.saved', { name: saved.name })}</b> {t(inPlace ? 'studio.savedEditHint' : 'studio.savedHint')}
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
          {!saved && (problems.length > 0 || taken || error || (copyOf && others.length > 0)) && (
            <div className="card studio-notes">
              {copyOf && others.length > 0 && <div className="f-line warn">{t('studio.copyLeaves', { count: others.length, list: others.slice(0, 3).join(', ') + (others.length > 3 ? ', …' : '') })}</div>}
              {problems.map((x, i) => (
                <button key={i} type="button" className={`f-line studio-problem ${x.level === 'error' ? 'high' : 'warn'}`} onClick={() => setFile(fileOf(x))}>
                  {problemText(t, x)}
                </button>
              ))}
              {taken && <div className="f-line high">{t('studio.taken', { name: check?.name })}</div>}
              {error && <div className="note high">{error}</div>}
            </div>
          )}
          {proposal ? (
            <ProposalDiff from={draft} to={proposal.imp} />
          ) : (
          <article className="card studio-file">
            <nav className="review-files studio-tree" aria-label={t('review.files')}>
              <div className="dir-head mono root" title={name}>
                <FolderIcon />
                <span>{name}/</span>
              </div>
              {tree(draft.files, others).map(([dir, paths]) => (
                <div key={dir || '.'} className="folder">
                  {dir && (
                    <div className="dir-head mono nested" title={dir}>
                      <FolderIcon />
                      <span>{dir}/</span>
                    </div>
                  )}
                  {paths.map((p) =>
                    others.includes(p) ? (
                      // Not a file the Studio edits: kept as it is when saved in place.
                      <div key={p} className={`mono other ${dir ? 'nested2' : 'nested'}`} title={inPlace ? t('studio.keptAsIs') : t('studio.notCopied')}>
                        <span className="name">
                          <FileIcon path={p} />
                          <span className="base">{p.slice(p.lastIndexOf('/') + 1)}</span>
                        </span>
                      </div>
                    ) : (
                    <button key={p} type="button" className={`mono ${dir ? 'nested2' : 'nested'}`} aria-current={file === p} title={p} onClick={() => setFile(p)}>
                      <span className="name">
                        <FileIcon path={p} />
                        <span className="base">{p.slice(p.lastIndexOf('/') + 1)}</span>
                      </span>
                      {perFile.get(p) ? <span className="count high">{perFile.get(p)}</span> : p !== TRIGGERS && <span className="count">{lineCount(p)}</span>}
                    </button>
                    ),
                  )}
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
          )}
        </section>

        <aside className="card studio-side" aria-label={t('studio.triggersTab')}>
          {proposal ? (
            <ProposalSide
              p={proposal}
              onApply={apply}
              onDiscard={() => setProposal(null)}
              more={
                <AiBox
                  compact
                  value={askMore}
                  onChange={setAskMore}
                  onSend={() => void improve()}
                  onCancel={() => void window.api.cancelDraft()}
                  phase={phase}
                  error={aiError}
                  ready={ready}
                  onSettings={onSettings}
                  engine={engine}
                  files={draft.files.length}
                  prompts={should.length + shouldNot.length}
                />
              }
            />
          ) : (
          <>
          {editable && (
            <AiBox
              value={ask}
              onChange={setAsk}
              onSend={() => void improve()}
              onCancel={() => void window.api.cancelDraft()}
              phase={phase === 'testing' ? null : phase}
              error={aiError}
              ready={ready && phase !== 'testing'}
              onSettings={onSettings}
              engine={engine}
              files={draft.files.length}
              prompts={should.length + shouldNot.length}
            />
          )}
          <div className={editable ? 'side-section tests' : 'tests'}>
          <div className="side-title">
            <h2>{t('studio.triggersTab')}</h2>
            <span className="mono meta">{TRIGGERS}</span>
          </div>
          <div className="score-tiles">
            <div className="tile">
              <span>{t('studio.should')}</span>
              {score ? <b>{correct(score).should}<small>/{should.length}</small></b> : <b>{should.length}</b>}
            </div>
            <div className="tile">
              <span>{t('studio.shouldNot')}</span>
              {score ? <b>{correct(score).shouldNot}<small>/{shouldNot.length}</small></b> : <b>{shouldNot.length}</b>}
            </div>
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
                <li key={`y${i}`}>
                  <span className="badge yes">{t('studio.badgeYes')}</span>
                  <span className="grow">{x}</span>
                  {score && <span className={`verdict ${score.should[i] ? 'pass' : 'fail'}`} title={t(score.should[i] ? 'studio.ai.pass' : 'studio.ai.failShould')}>{score.should[i] ? '✓' : '✕'}</span>}
                </li>
              ))}
              {shouldNot.map((x, i) => (
                <li key={`n${i}`}>
                  <span className="badge no">{t('studio.badgeNo')}</span>
                  <span className="grow">{x}</span>
                  {score && <span className={`verdict ${!score.shouldNot[i] ? 'pass' : 'fail'}`} title={t(!score.shouldNot[i] ? 'studio.ai.pass' : 'studio.ai.failShouldNot')}>{!score.shouldNot[i] ? '✓' : '✕'}</span>}
                </li>
              ))}
            </ul>
          )}
          {editable && (
            <div className="btn-row">
              <button type="button" className="btn small" disabled={!!phase} onClick={() => setEditTriggers(!editTriggers)}>{editTriggers ? t('studio.doneTriggers') : t('studio.editTriggers')}</button>
              {hasTests && !editTriggers && ready && (
                <button type="button" className="btn small" disabled={!!phase || !check} onClick={() => void runTest()}>
                  {phase === 'testing' ? <><Spinner /> {t('studio.ai.testing')}</> : score ? t('studio.ai.retest') : t('studio.ai.runTest')}
                </button>
              )}
            </div>
          )}
          <p className="meta small foot">{score ? t('studio.ai.scoreHint') : t('studio.triggersHint')}</p>
          </div>
          </>
          )}

          {!proposal && draft.suggestions.length > 0 && (
            <div className="side-section">
              <h3>{t('studio.suggestions')}</h3>
              {draft.suggestions.map((x, i) => (
                <p key={i} className="studio-suggest">{x}</p>
              ))}
            </div>
          )}
          {!proposal && draft.usage && (
          <p className="meta small foot">
            {t(draft.engine === 'claude' ? 'studio.usageClaude' : draft.engine === 'codex' ? 'studio.usageCodex' : 'studio.usage', {
              input: num.format(draft.usage.inputTokens),
              output: num.format(draft.usage.outputTokens),
              usd: usd.format(draft.usage.usd),
              model: draft.model,
            })}
          </p>
          )}
        </aside>
      </div>
    </>
  );
}
