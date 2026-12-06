import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DraftCheck, DraftFile, HistoryEntry, SkillDraft, StudioTarget } from '@rigbox/shared';
import { ClaudeKeyForm, useClaudeKey, useStudioEngine } from './ClaudeKey';
import { cleanError } from './InstallReview';
import { Loading } from './Loading';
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

export function Studio({ onUndo }: { onUndo(id: string): void }) {
  const { t } = useTranslation();
  const { key, setKey } = useClaudeKey();
  const engine = useStudioEngine();
  const cli = engine?.engine === 'cli';
  // Ready when the chosen way to reach Claude is there: Claude Code installed, or a key saved.
  const ready = !!engine && (cli ? engine.cli : !!key?.set);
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
    <div className="page fill">
      <header className="page-head">
        <div>
          <h1>{t('nav.studio')}</h1>
          <p className="lead">{t('studio.lead')}</p>
        </div>
      </header>

      {engine && cli && !engine.cli && (
        <section className="card studio-form">
          <p>{t('studio.noCli')}</p>
          <div className="btn-row">
            <button type="button" className="btn small" onClick={() => void window.api.setStudioEngine('api')}>{t('studio.useApi')}</button>
          </div>
        </section>
      )}

      {engine && !cli && key && !key.set && (
        <section className="card studio-form">
          <p>{t('studio.needKey')}</p>
          <ClaudeKeyForm onSaved={setKey} />
          {engine.cli && (
            <div className="btn-row">
              <button type="button" className="btn small" onClick={() => void window.api.setStudioEngine('cli')}>{t('studio.useCli')}</button>
            </div>
          )}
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
          <span className="meta small">{cli ? t('studio.sendsCli') : t('studio.sends', { model })}</span>
          {error && <div className="note high">{error}</div>}
          <div className="btn-row studio-actions">
            {drafting ? (
              <>
                <Loading inline text={t('studio.writing')} />
                <button type="button" className="btn small" onClick={() => void window.api.cancelDraft()}>{t('install.cancel')}</button>
              </>
            ) : (
              <button type="button" className="btn primary" disabled={req.purpose.trim().length < 10} onClick={() => void write()}>
                {t('studio.write')}
              </button>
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
  onSaved(e: HistoryEntry): void;
  onUndo(id: string): void;
  onRestart(keepRequest: boolean): void;
}) {
  const { t, i18n } = useTranslation();
  const [tab, setTab] = useState('SKILL.md');
  const [check, setCheck] = useState<DraftCheck | null>(null);
  const [target, setTarget] = useState<StudioTarget>('claude');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  const file = draft.files.find((f) => f.path === tab);
  const errors = check?.problems.filter((p) => p.level === 'error') ?? [];
  const warnings = check?.problems.filter((p) => p.level === 'warn') ?? [];
  const taken = !!check?.taken.includes(target);
  const editable = !saved;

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

  return (
    <div className="lib">
      <section className="card studio-editor" aria-label={t('nav.studio')}>
        <div className="segmented studio-tabs" role="tablist">
          {['SKILL.md', ...draft.files.map((f) => f.path), 'triggers'].map((x) => (
            <button key={x} type="button" role="tab" aria-selected={tab === x} onClick={() => setTab(x)}>
              {x === 'triggers' ? t('studio.triggersTab') : x}
            </button>
          ))}
        </div>
        {tab === 'SKILL.md' && (
          <textarea className="code-edit mono" aria-label="SKILL.md" spellCheck={false} readOnly={!editable} value={draft.skillMd} onChange={(e) => onChange({ ...draft, skillMd: e.target.value })} />
        )}
        {file && (
          <textarea
            className="code-edit mono"
            aria-label={file.path}
            spellCheck={false}
            readOnly={!editable}
            value={file.text}
            onChange={(e) => onChange({ ...draft, files: draft.files.map((f) => (f.path === file.path ? { ...f, text: e.target.value } : f)) })}
          />
        )}
        {tab === 'triggers' && (
          <div className="trigger-edit">
            <span className="meta small">{t('studio.triggersHint')}</span>
            <label className="field">
              <span>{t('studio.should')}</span>
              <textarea rows={10} readOnly={!editable} value={draft.should} onChange={(e) => onChange({ ...draft, should: e.target.value })} />
            </label>
            <label className="field">
              <span>{t('studio.shouldNot')}</span>
              <textarea rows={10} readOnly={!editable} value={draft.shouldNot} onChange={(e) => onChange({ ...draft, shouldNot: e.target.value })} />
            </label>
          </div>
        )}
      </section>

      <aside className="card detail split" aria-label={check?.name ?? ''}>
        <div className="detail-body">
          <div>
            <div className="kind">{t('kind.skill')}</div>
            <h2>{check?.name || '…'}</h2>
          </div>
          {check?.description && <p>{check.description}</p>}

          <div className="section">
            <h3>{t('studio.check')}</h3>
            {!check && <Loading inline text={t('publish.checking')} />}
            {check && <span className="meta">{check.ok ? t('studio.ready') : t('studio.blocked', { count: errors.length })}</span>}
            {[...errors, ...warnings].map((x, i) => (
              <div key={i} className={`f-line ${x.level === 'error' ? 'high' : 'warn'}`}>{problemText(t, x)}</div>
            ))}
          </div>

          {!saved && (
            <div className="section">
              <h3>{t('studio.target')}</h3>
              <div className="field-inline scope">
                <Select
                  value={target}
                  onChange={(v) => setTarget(v as StudioTarget)}
                  options={TARGETS.map((x) => ({ value: x, label: t(`studio.targets.${x}`) }))}
                />
              </div>
              {check?.paths && <span className="meta small mono path-line">{check.paths[target]}</span>}
              {taken && <div className="f-line high">{t('studio.taken', { name: check?.name })}</div>}
            </div>
          )}

          {draft.suggestions.length > 0 && (
            <div className="section">
              <h3>{t('studio.suggestions')}</h3>
              {draft.suggestions.map((s, i) => (
                <span key={i} className="meta">{s}</span>
              ))}
            </div>
          )}

          <span className="meta small">
            {t(draft.engine === 'cli' ? 'studio.usageCli' : 'studio.usage', {
              input: num.format(draft.usage.inputTokens),
              output: num.format(draft.usage.outputTokens),
              usd: usd.format(draft.usage.usd),
              model: draft.model,
            })}
          </span>

          {saved && (
            <div className="note">
              <b>{t('studio.saved', { name: saved.name })}</b> {t('studio.savedHint')}
              <div className="note-actions text">
                {saved.undoable && <button type="button" onClick={() => onUndo(saved.id)}>{t('action.undo')}</button>}
              </div>
            </div>
          )}
          {error && <div className="note high">{error}</div>}
        </div>
        <div className="detail-foot btn-row">
          {saved ? (
            <button type="button" className="btn primary wide" onClick={() => onRestart(false)}>{t('studio.another')}</button>
          ) : (
            <>
              <button type="button" className="btn primary wide" disabled={!check?.ok || taken || saving} onClick={() => void save()}>
                {t('studio.save')}
              </button>
              <button type="button" className="btn quiet wide" disabled={saving} onClick={() => onRestart(true)}>{t('studio.editRequest')}</button>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
