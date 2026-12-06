import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { diffLines, hunks, type DraftFile, type SkillImprovement, type StudioEngine, type TriggerScore } from '@rigbox/shared';
import { FileIcon } from './InstallReview';
import { SparkleIcon } from './Icons';
import { Spinner } from './Loading';

// Improving a skill with AI (§6.4.2), in the Studio's editor: what you ask, the proposed change as a
// diff, and the test prompts scored before and after. Nothing is written until you apply it and save.

export type AiPhase = 'scoring' | 'writing' | 'rescoring' | 'testing';

export interface Proposal {
  imp: SkillImprovement;
  /** The editor's version, scored; null without test prompts. */
  before: TriggerScore | null;
  /** The proposed version, scored. */
  after: TriggerScore | null;
  /** Every call that went into it. */
  usage: SkillImprovement['usage'];
}

export interface SkillText {
  skillMd: string;
  files: DraftFile[];
}

const CHIPS = ['triggers', 'shorter', 'examples'] as const;

/** How many prompts the score gets right, in each list. */
export function correct(s: TriggerScore) {
  return { should: s.should.filter(Boolean).length, shouldNot: s.shouldNot.filter((x) => !x).length };
}

/** The box where you ask the AI to change the skill, and its progress while it works. */
export function AiBox({
  value,
  onChange,
  onSend,
  onCancel,
  phase,
  error,
  ready,
  onSettings,
  engine,
  files,
  prompts,
  compact,
}: {
  value: string;
  onChange(v: string): void;
  onSend(): void;
  onCancel(): void;
  phase: AiPhase | null;
  error: string | null;
  ready: boolean;
  onSettings(): void;
  engine: StudioEngine | null;
  files: number;
  prompts: number;
  /** Asking for more on a proposal: no title, no presets. */
  compact?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className={`ai-box${compact ? ' compact' : ''}`}>
      {!compact && (
        <div className="side-title">
          <h2 className="ai-title"><SparkleIcon />{t('studio.ai.title')}</h2>
        </div>
      )}
      <textarea
        className="ai-input"
        rows={3}
        value={value}
        disabled={!!phase}
        placeholder={compact ? t('studio.ai.morePlaceholder') : t('studio.ai.placeholder')}
        aria-label={t('studio.ai.title')}
        onChange={(e) => onChange(e.target.value)}
      />
      {!compact && (
        <div className="ai-chips">
          {CHIPS.map((c) => (
            <button key={c} type="button" className="chip" disabled={!!phase} onClick={() => onChange(t(`studio.ai.chipText.${c}`))}>
              {t(`studio.ai.chip.${c}`)}
            </button>
          ))}
        </div>
      )}
      {phase ? (
        <div className="ai-busy" role="status">
          <Spinner />
          <span className="grow">{t(`studio.ai.phase.${phase}`)}</span>
          <button type="button" className="btn small" onClick={onCancel}>{t('studio.ai.cancel')}</button>
        </div>
      ) : ready ? (
        <button type="button" className="btn primary wide" disabled={compact && !value.trim()} onClick={onSend}>{compact ? t('studio.ai.sendMore') : t('studio.ai.send')}</button>
      ) : (
        <div className="ai-busy">
          <span className="grow meta small">{t('studio.ai.notReady')}</span>
          <button type="button" className="btn small" onClick={onSettings}>{t('studio.chooseEngine')}</button>
        </div>
      )}
      {!compact && engine && <p className="meta small ai-via">{t('studio.ai.via', { engine: t(`settings.engines.${engine}`), files: files + 1, count: prompts })}</p>}
      {error && <div className="note high">{error}</div>}
    </div>
  );
}

/** The proposal in the side column: what changed and why, the score before and after, and what to do with it. */
export function ProposalSide({
  p,
  onApply,
  onDiscard,
  more,
}: {
  p: Proposal;
  onApply(): void;
  onDiscard(): void;
  /** The box to ask for more, shown under the buttons. */
  more: React.ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const usd = useMemo(() => new Intl.NumberFormat(i18n.language, { style: 'currency', currency: 'USD', maximumFractionDigits: 3 }), [i18n.language]);
  const num = useMemo(() => new Intl.NumberFormat(i18n.language), [i18n.language]);
  const nothing = p.imp.changes.length === 0 && !p.imp.summary;
  const b = p.before && correct(p.before);
  const a = p.after && correct(p.after);
  const row = (label: string, total: number, x: number | undefined, y: number | undefined) => (
    <div className="score-row">
      <span className="grow">{label}</span>
      <span className="mono">{x ?? '–'}/{total}</span>
      <span className="arrow" aria-hidden>→</span>
      <b className={`mono ${y === undefined || x === undefined ? '' : y > x ? 'up' : y < x ? 'down' : ''}`}>{y ?? '–'}/{total}</b>
    </div>
  );
  return (
    <>
      <div className="side-title">
        <h2 className="ai-title"><SparkleIcon />{t('studio.ai.proposal')}</h2>
      </div>
      {nothing ? <p className="meta">{t('studio.ai.noChange')}</p> : p.imp.summary && <p className="ai-summary">{p.imp.summary}</p>}
      {p.after && (
        <div className="score-compare">
          {row(t('studio.should'), p.after.should.length, b?.should, a?.should)}
          {row(t('studio.shouldNot'), p.after.shouldNot.length, b?.shouldNot, a?.shouldNot)}
        </div>
      )}
      {p.imp.changes.length > 0 && (
        <div className="side-section">
          <h3>{t('studio.ai.reasons')}</h3>
          <ul className="ai-reasons">
            {p.imp.changes.map((c, i) => (
              <li key={i}>
                <span className="mono part">{c.part === 'description' || c.part === 'instructions' ? t(`studio.ai.part.${c.part}`) : c.part}</span>
                <span>{c.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="ai-actions">
        <button type="button" className="btn primary wide" onClick={onApply}>{t('studio.ai.apply')}</button>
        <button type="button" className="btn wide" onClick={onDiscard}>{t('studio.ai.discard')}</button>
      </div>
      <p className="meta small foot">{t('studio.ai.applyHint')}</p>
      <div className="side-section">
        <h3>{t('studio.ai.more')}</h3>
        {more}
      </div>
      <p className="meta small foot">
        {t(p.imp.engine === 'claude' ? 'studio.usageClaude' : p.imp.engine === 'codex' ? 'studio.usageCodex' : 'studio.usage', {
          input: num.format(p.usage.inputTokens),
          output: num.format(p.usage.outputTokens),
          usd: usd.format(p.usage.usd),
          model: p.imp.model,
        })}
      </p>
    </>
  );
}

type Entry = { path: string; old: string | null; next: string | null; status: 'add' | 'change' | 'remove' };
const MARK = { add: '+', change: '•', remove: '−' } as const;
const MARK_CLASS = { add: 'added', change: 'changed', remove: 'removed' } as const;

const asMap = (s: SkillText) => new Map<string, string>([['SKILL.md', s.skillMd], ...s.files.map((f) => [f.path, f.text] as [string, string])]);

/** The proposed change as a diff, file by file, in the main column. */
export function ProposalDiff({ from, to }: { from: SkillText; to: SkillText }) {
  const { t } = useTranslation();
  const entries = useMemo((): Entry[] => {
    const a = asMap(from);
    const b = asMap(to);
    return [...new Set([...a.keys(), ...b.keys()])]
      .map((path) => ({ path, old: a.get(path) ?? null, next: b.get(path) ?? null }))
      .filter((e) => e.old !== e.next)
      .map((e) => ({ ...e, status: e.old === null ? 'add' : e.next === null ? 'remove' : 'change' }) as Entry);
  }, [from, to]);
  const [sel, setSel] = useState<string | null>(null);
  const cur = entries.find((e) => e.path === sel) ?? entries[0];
  const [open, setOpen] = useState<Set<string>>(new Set());
  const lines = useMemo(() => (cur ? diffLines(cur.old ?? '', cur.next ?? '') : []), [cur]);
  const rows = useMemo(() => (cur?.status === 'change' ? hunks(lines) : lines), [lines, cur?.status]);

  return (
    <article className="card studio-file">
      <nav className="review-files studio-tree" aria-label={t('studio.ai.changedFiles')}>
        <div className="dir-head root">{t('studio.ai.changedFiles')}</div>
        {entries.length === 0 && <p className="meta small pad-row">{t('studio.ai.noChange')}</p>}
        {entries.map((e) => (
          <button key={e.path} type="button" className="mono nested" aria-current={cur?.path === e.path} title={e.path} onClick={() => setSel(e.path)}>
            <span className="name">
              <FileIcon path={e.path} />
              <span className={`base${e.status === 'remove' ? ' struck' : ''}`}>{e.path}</span>
            </span>
            <span className={`fmark ${MARK_CLASS[e.status]}`}>{MARK[e.status]}</span>
          </button>
        ))}
      </nav>
      <div className="studio-code">
        {cur && (
          <>
            <div className="file-head">
              <FileIcon path={cur.path} />
              <span className="mono path">{cur.path}</span>
              <span className="meta grow-right">{t(`studio.ai.status.${cur.status}`)}</span>
            </div>
            <div className="code diff mono">
              {rows.map((r, i) => {
                if (r.op === 'gap') {
                  const k = `${cur.path}:${i}`;
                  if (!open.has(k))
                    return (
                      <button key={i} type="button" className="gap" onClick={() => setOpen(new Set(open).add(k))}>
                        {t('updateReview.gap', { count: r.count })}
                      </button>
                    );
                  return lines.slice(r.from, r.from + r.count).map((l, j) => <Row key={`${i}:${j}`} l={l} />);
                }
                return <Row key={i} l={r} />;
              })}
            </div>
          </>
        )}
      </div>
    </article>
  );
}

function Row({ l }: { l: ReturnType<typeof diffLines>[number] }) {
  return (
    <div className={`ln ${l.op === 'same' ? '' : l.op}`}>
      <span className="no">{l.oldNo ?? ''}</span>
      <span className="no">{l.newNo ?? ''}</span>
      <span className="sign">{l.op === 'add' ? '+' : l.op === 'del' ? '−' : ' '}</span>
      <span className="tx">{l.text || ' '}</span>
    </div>
  );
}
