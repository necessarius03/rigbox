import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ScanResult } from '@rigbox/shared';
import type { AppUpdateState } from '../../preload/api';
import { bySeverity, findingText } from './format';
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
  const name = (k?: string) => library?.packages.find((p) => p.key === k)?.name ?? '';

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
            <button
              type="button"
              className="n-item"
              onClick={() => void (app.status === 'ready' ? window.api.installAppUpdate() : window.api.openReleases())}
            >
              {t(`notify.app_${app.status}`, { version: app.latest ?? '' })}
            </button>
          )}
          {updates.map((f) => (
            <button key={f.fingerprint} type="button" className="n-item" onClick={() => go({ key: f.targets[0] })}>
              {t('notify.update', { name: f.params.name ?? name(f.targets[0]) })}
            </button>
          ))}
          {others.map((f) => (
            <button key={f.fingerprint} type="button" className="n-item" onClick={() => go(f.targets[0] ? { key: f.targets[0] } : { filter: 'attention' })}>
              {findingText(t, f)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
