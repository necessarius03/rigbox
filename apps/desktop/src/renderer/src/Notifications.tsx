import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ScanResult } from '@rigbox/shared';
import type { AppUpdateState } from '../../preload/api';
import { bySeverity, findingShort, findingText, sourceLabel } from './format';
import { BellIcon } from './Icons';

/** Where the Library should go when an entry is picked. */
export interface Focus {
  key?: string;
  filter?: 'updates' | 'attention';
  n: number;
}

interface Props {
  library: ScanResult | null;
  appUpdate: AppUpdateState | null;
  onFocus(f: Omit<Focus, 'n'>): void;
}

/** What the bell shows: a new Rigbox, package updates, then everything else worth a look. */
export function notifications(library: ScanResult | null, appUpdate: AppUpdateState | null) {
  const findings = [...(library?.findings ?? [])].sort(bySeverity);
  const app = appUpdate?.status === 'ready' || appUpdate?.status === 'available' ? appUpdate : null;
  const updates = findings.filter((f) => f.kind === 'outdated');
  const others = findings.filter((f) => f.kind !== 'outdated');
  return { app, updates, others, count: (app ? 1 : 0) + updates.length + others.length };
}

export function Bell({ library, appUpdate, onFocus }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const { app, updates, others, count } = notifications(library, appUpdate);
  const pkg = (k?: string) => library?.packages.find((p) => p.key === k);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const go = (f: Omit<Focus, 'n'>) => {
    setOpen(false);
    onFocus(f);
  };

  return (
    <div className="bell-wrap" ref={wrap}>
      <button
        type="button"
        className="tb-btn"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t('notify.title')}
        aria-label={count ? t('notify.label', { count }) : t('notify.title')}
        onClick={() => setOpen(!open)}
      >
        <BellIcon />
        {count > 0 && <span className="bell-count">{count > 99 ? '99+' : count}</span>}
      </button>
      {/* Just the messages, one line each; picking one opens what it is about. */}
      {open && (
        <div className="popover notify" role="dialog" aria-label={t('notify.title')}>
          {!app && updates.length === 0 && others.length === 0 && <p className="notify-empty">{t('notify.empty')}</p>}
          {app && (
            <Item
              name="Rigbox"
              label={t('notify.newVersion')}
              detail={`${app.current} → ${app.latest ?? ''} · ${app.status === 'ready' ? t('notify.clickRestart') : t('notify.clickDownload')}`}
              onClick={() => void (app.status === 'ready' ? window.api.installAppUpdate() : window.api.openReleases())}
            />
          )}
          {updates.map((f) => {
            const p = pkg(f.targets[0]);
            const versions = f.params.latest ? `${f.params.current ?? ''} → ${f.params.latest}` : t('notify.changedSince', { current: f.params.current ?? '' });
            return (
              <Item
                key={f.fingerprint}
                name={f.params.name ?? p?.name ?? ''}
                label={t('notify.newVersion')}
                detail={[versions, p ? sourceLabel(t, p) : null].filter(Boolean).join(' · ')}
                onClick={() => go({ key: f.targets[0] })}
              />
            );
          })}
          {others.map((f) => {
            const p = pkg(f.targets[0]);
            return (
              <Item
                key={f.fingerprint}
                name={p?.name ?? f.params.name ?? f.params.skill ?? f.params.id ?? ''}
                label={t(`findingLabel.${f.kind}`)}
                detail={p ? findingShort(t, f) : findingText(t, f)}
                title={findingText(t, f)}
                warn={f.severity !== 'info'}
                onClick={() => go(f.targets[0] ? { key: f.targets[0] } : { filter: 'attention' })}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

/** One message: what it is about and what kind of news, then the facts on a second line. */
function Item({ name, label, detail, title, warn, onClick }: { name: string; label: string; detail: string; title?: string; warn?: boolean; onClick(): void }) {
  return (
    <button type="button" className="n-item" title={title} onClick={onClick}>
      <span className="n-top">
        <strong>{name}</strong>
        <span className={warn ? 'n-label warn' : 'n-label'}>{label}</span>
      </span>
      <span className="n-detail">{detail}</span>
    </button>
  );
}
