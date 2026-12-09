import { useEffect, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import type { DeviceView, NearbyState } from '../../preload/api';

const OS_LABEL: Record<NearbyState['devices'][number]['os'], string> = { win32: 'Windows', darwin: 'macOS', linux: 'Linux', other: '' };

/** A screen for a device: a plain outline, the same for every OS. */
const ScreenIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="12" rx="2" />
    <path d="M8 20h8M12 16v4" />
  </svg>
);

/** Room kept round the centre button (its radius, a device's dot and its name), in px. */
const CORE = 96;
/** Response times (ms) and how far out they sit past CORE, in cqmin of the field. The faint guide
 *  circles are drawn at these. */
const RINGS = [
  { ms: 5, r: 6 },
  { ms: 20, r: 16 },
  { ms: 50, r: 26 },
] as const;
const OUTER = 29;
const out = (r: number) => `calc(${CORE}px + ${r.toFixed(2)}cqmin)`;

/** How far from the centre a device sits: the faster it answers, the closer. Between the guides it
 *  moves on a log scale; a device that has not answered (still checking, or blocked) sits outside them. */
export function radarRadius(ms: number | null): number {
  if (ms === null) return OUTER;
  const pts: [number, number][] = [[1, 0], ...RINGS.map((x): [number, number] => [x.ms, x.r])];
  if (ms <= 1) return 0;
  for (let i = 1; i < pts.length; i++) {
    const [m0, r0] = pts[i - 1]!;
    const [m1, r1] = pts[i]!;
    if (ms <= m1) return r0 + ((Math.log(ms) - Math.log(m0)) / (Math.log(m1) - Math.log(m0))) * (r1 - r0);
  }
  return Math.min(OUTER, 26 + Math.log(ms / 50) * 2);
}

/** Where a device sits: spread evenly round the circle (the list is sorted by name, so each keeps its
 *  place), never straight below, where this device's name is. */
function radarSpot(d: NearbyState['devices'][number], n: number, count: number): CSSProperties {
  const deg = 135 + ((n + 0.5) * 270) / count; // from +x, clockwise (y points down)
  const a = (deg * Math.PI) / 180;
  const r = radarRadius(d.reachable ? d.ms : null);
  return {
    left: `calc(50% + ${Math.cos(a).toFixed(4)} * ${out(r)})`,
    top: `calc(50% + ${Math.sin(a).toFixed(4)} * ${out(r)})`,
  };
}

/** Other Rigbox devices on this network: a first test of sync over Wi-Fi. Nothing is synced yet.
 *  It looks only while the user scans (a minute at most) and stops when they leave the page. */
export function Devices() {
  const { t } = useTranslation();
  const [me, setMe] = useState<DeviceView | null>(null);
  const [state, setState] = useState<NearbyState | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    void window.api.getDevice().then(setMe);
    void window.api.getNearby().then(setState);
    const off = window.api.onNearby(setState);
    return () => {
      off();
      void window.api.stopNearby();
    };
  }, []);
  const live = !!state?.on;
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [live]);
  const left = live && state?.until ? Math.max(0, Math.ceil((state.until - now) / 1000)) : 0;
  const devices = state?.devices ?? [];
  const status = (d: NearbyState['devices'][number]) => (d.reachable === true ? 'on' : d.reachable === false ? 'fail' : 'pending');
  const toggle = () => {
    setNow(Date.now());
    void (live ? window.api.stopNearby() : window.api.scanNearby()).then(setState);
  };
  const note = state?.error
    ? t('nearby.error', { message: state.error })
    : live
      ? devices.length
        ? t('nearby.found', { count: devices.length })
        : t('nearby.searching')
      : devices.length
        ? t('nearby.found', { count: devices.length })
        : t('nearby.idle');
  // After a scan that found devices, the radar moves left and the device picked on it is shown on the right.
  const split = !live && devices.length > 0;
  const [picked, setPicked] = useState<string | null>(null);
  const current = devices.find((d) => d.id === picked) ?? devices[0] ?? null;
  const statusText = (d: NearbyState['devices'][number]) =>
    t(d.reachable === true ? 'nearby.reachable' : d.reachable === false ? 'nearby.blocked' : 'nearby.checking');
  return (
    <div className="page fill">
      <header className="page-head">
        <div>
          <h1>
            {t('nearby.title')}
            <span className="tag">{t('nearby.test')}</span>
          </h1>
          <p className="lead">{t('nearby.hint')}</p>
        </div>
      </header>

      <div className={`scan-wrap${split ? ' split' : ''}`}>
        <div className="scan">
          <div className={`scan-field${live ? ' live' : ''}`}>
            {RINGS.map((x) => (
              <i className="ring" key={x.ms} style={{ width: `calc(2 * ${out(x.r)})`, height: `calc(2 * ${out(x.r)})` }} />
            ))}
            <i className="wave" />
            <i className="wave" />
            <i className="wave" />
            {devices.map((d, n) => (
              <button
                type="button"
                className={`peer ${status(d)}`}
                key={d.id}
                style={radarSpot(d, n, devices.length)}
                aria-pressed={split ? current?.id === d.id : undefined}
                title={d.ms ? `${d.address} · ${d.ms} ms` : d.address}
                onClick={() => setPicked(d.id)}
              >
                <span className="dot"><ScreenIcon /></span>
                <b>{d.name}</b>
              </button>
            ))}
            <div className="scan-me">
              <button type="button" className={`scan-btn${split ? ' again' : ''}`} aria-pressed={live} onClick={toggle}>
                <span>{live ? t('nearby.stop') : split ? t('nearby.again') : t('nearby.scan')}</span>
                {live && <small>{`0:${String(left).padStart(2, '0')}`}</small>}
              </button>
              <b>{me?.name ?? t('nearby.thisDevice')}</b>
              <small>{t('nearby.thisDevice')}</small>
            </div>
          </div>

          <div className="scan-foot" aria-live="polite">
            {note && <p className={`scan-note${state?.error ? ' danger' : ''}`}>{note}</p>}
            {live && !state?.error && devices.length === 0 && <p className="scan-tip">{t('nearby.none')}</p>}
          </div>
        </div>

        {split && current && (
          <aside className="card detail scan-detail" aria-live="polite">
            <div className="scan-detail-head">
              <span className={`dev-ic big ${status(current)}`}><ScreenIcon /></span>
              <div>
                <h2>{current.name}</h2>
                <span className={`pill ${status(current)}`}>{statusText(current)}</span>
              </div>
            </div>
            {current.reachable === false && <p className="hint-text">{t('nearby.blockedHint')}</p>}
            <dl>
              <dt>{t('nearby.os')}</dt>
              <dd>{OS_LABEL[current.os] || '—'}</dd>
              <dt>{t('nearby.address')}</dt>
              <dd className="mono">{current.address}</dd>
              <dt>Rigbox</dt>
              <dd>{current.version}</dd>
              <dt>{t('nearby.latency')}</dt>
              <dd>{current.reachable && current.ms ? `${current.ms} ms` : '—'}</dd>
              <dt>{t('nearby.seen')}</dt>
              <dd>{new Date(current.lastSeen).toLocaleTimeString()}</dd>
            </dl>
            {devices.length > 1 && (
              <div className="scan-picks" role="listbox" aria-label={t('nearby.found', { count: devices.length })}>
                {devices.map((d) => (
                  <button type="button" role="option" aria-selected={d.id === current.id} key={d.id} className={`scan-pick ${status(d)}`} onClick={() => setPicked(d.id)}>
                    <i />
                    {d.name}
                  </button>
                ))}
              </div>
            )}
            <div className="scan-actions">
              <button type="button" className="btn small" disabled title={t('nearby.soon')}>
                {t('nearby.sync')}
                <span className="tag">{t('nearby.soon')}</span>
              </button>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
