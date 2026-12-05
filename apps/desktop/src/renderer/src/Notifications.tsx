import { useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { Finding, ScanResult } from '@rigbox/shared';
import type { AppUpdateState } from '../../preload/api';
import { bySeverity, findingText } from './format';
import { AlertIcon, ArrowUpIcon, BellIcon, InfoIcon } from './Icons';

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
  return { app, updates, others, count: (app ? 1 : 0) + updates.length + others.filter((f) => f.severity !== 'info').length };
}

export const SEVERITY_ICON: Record<Finding['severity'], () => ReactElement> = { high: AlertIcon, warn: AlertIcon, info: InfoIcon };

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
      {open && (
        <div className="popover notify" role="dialog" aria-label={t('notify.title')}>
          <header>
            <strong>{t('notify.title')}</strong>
          </header>
          <div className="notify-body scroll-y">
            {!app && updates.length === 0 && others.length === 0 && <p className="notify-empty">{t('notify.empty')}</p>}
            {app && (
              <section>
                <div className="n-item">
                  <span className="n-icon acc"><ArrowUpIcon /></span>
                  <div>
                    <p>{t(`settings.app.${app.status}`, { version: app.latest ?? '' })}</p>
                    <button
                      type="button"
                      className="n-link"
                      onClick={() => void (app.status === 'ready' ? window.api.installAppUpdate() : window.api.openReleases())}
                    >
                      {app.status === 'ready' ? t('settings.appRestart') : t('settings.appDownload')}
                    </button>
                  </div>
                </div>
              </section>
            )}
            {updates.length > 0 && (
              <section>
                <h3>
                  {t('notify.updates', { count: updates.length })}
                  <button type="button" className="n-link" onClick={() => go({ filter: 'updates' })}>{t('notify.reviewAll')}</button>
                </h3>
                {updates.map((f) => (
                  <button key={f.fingerprint} type="button" className="n-item" onClick={() => go({ key: f.targets[0] })}>
                    <span className="n-icon acc"><ArrowUpIcon /></span>
                    <div>
                      <p><strong>{f.params.name ?? name(f.targets[0])}</strong></p>
                      <p className="n-sub">{f.params.latest ? `${f.params.current ?? ''} → ${f.params.latest}` : t('notify.changed')}</p>
                    </div>
                  </button>
                ))}
              </section>
            )}
            {others.length > 0 && (
              <section>
                <h3>
                  {t('notify.attention', { count: others.length })}
                  <button type="button" className="n-link" onClick={() => go({ filter: 'attention' })}>{t('notify.seeAll')}</button>
                </h3>
                {others.map((f) => {
                  const Icon = SEVERITY_ICON[f.severity];
                  return (
                    <button key={f.fingerprint} type="button" className="n-item" onClick={() => go(f.targets[0] ? { key: f.targets[0] } : { filter: 'attention' })}>
                      <span className={`n-icon ${f.severity}`}><Icon /></span>
                      <div><p>{findingText(t, f)}</p></div>
                    </button>
                  );
                })}
              </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
