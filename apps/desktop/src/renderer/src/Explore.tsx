import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { compareVersions, type CatalogItem, type CatalogSource, type InstalledPackage, type McpCatalogItem, type ScanResult } from '@rigbox/shared';
import { SearchIcon } from './Icons';
import { InstallReview, usePreview } from './InstallReview';
import { installedMatch, McpDetail, McpInstall, McpList } from './McpExplore';

/** The marketplaces and skills.sh, then MCP servers from the official registry. */
type Tab = CatalogSource | 'mcp';
const TABS: Tab[] = ['claude', 'codex', 'antigravity', 'skills_sh', 'mcp'];
const SUGGESTIONS = ['pdf', 'react', 'testing', 'design', 'security', 'git'];

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function useCompact() {
  const { i18n } = useTranslation();
  return useMemo(() => new Intl.NumberFormat(i18n.language, { notation: 'compact', maximumFractionDigits: 1 }), [i18n.language]);
}

interface Props {
  library: ScanResult | null;
  onUndo(id: string): void;
  /** Shows an installed package in the Library, where it is updated and managed. */
  onOpenInLibrary(key: string): void;
}

export function Explore({ library, onUndo, onOpenInLibrary }: Props) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('claude');
  const [mcpSelected, setMcpSelected] = useState<McpCatalogItem | null>(null);
  const [mcpInstalling, setMcpInstalling] = useState<McpCatalogItem | null>(null);
  const [query, setQuery] = useState('');
  const [catalogs, setCatalogs] = useState<Partial<Record<'claude' | 'codex' | 'antigravity', CatalogItem[]>>>({});
  // Antigravity's Marketplace only on a machine where it is installed.
  const tabs = TABS.filter((s) => s !== 'antigravity' || library?.installedAgents?.includes('antigravity'));
  const [shItems, setShItems] = useState<CatalogItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [installing, setInstalling] = useState<CatalogItem | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const installed = useMemo(() => new Set(library?.packages.map((p) => p.key) ?? []), [library]);
  const installedPkg = (key: string) => library?.packages.find((p) => p.key === key);

  // Marketplace catalogs load once per tab (they are local files).
  useEffect(() => {
    if (tab === 'skills_sh' || tab === 'mcp' || catalogs[tab]) return;
    setLoading(true);
    setError(null);
    window.api
      .listCatalog(tab)
      .then((items) => setCatalogs((c) => ({ ...c, [tab]: items })))
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  }, [tab, catalogs]);

  // skills.sh is searched online, debounced.
  useEffect(() => {
    if (tab !== 'skills_sh') return;
    const q = query.trim();
    if (q.length < 2) {
      setShItems([]);
      return;
    }
    let live = true;
    setLoading(true);
    setError(null);
    const id = setTimeout(() => {
      window.api
        .searchSkillsSh(q)
        .then((items) => live && setShItems(items))
        .catch((e: Error) => live && setError(e.message))
        .finally(() => live && setLoading(false));
    }, 300);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [tab, query]);

  const items = useMemo(() => {
    if (tab === 'mcp') return [];
    if (tab === 'skills_sh') return shItems;
    const all = catalogs[tab] ?? [];
    const q = fold(query.trim());
    const hit = (i: CatalogItem) =>
      !q || [i.name, i.displayName, i.description, i.author ?? '', i.category ?? '', i.locator].some((f) => fold(f).includes(q));
    return all.filter(hit).sort((a, b) => (b.installs ?? -1) - (a.installs ?? -1) || a.name.localeCompare(b.name));
  }, [tab, shItems, catalogs, query]);

  useEffect(() => {
    // Braces matter: scrollTo() returns a Promise in recent Chromium, which React would treat as a cleanup.
    listRef.current?.scrollTo({ top: 0 });
  }, [tab, query]);

  const selected = items.find((i) => i.id === selectedId) ?? items[0] ?? null;
  const counts: Record<Tab, number | null> = {
    claude: catalogs.claude?.length ?? null,
    codex: catalogs.codex?.length ?? null,
    antigravity: catalogs.antigravity?.length ?? null,
    skills_sh: null,
    mcp: null,
  };

  return (
    <div className="page fill">
      <header className="page-head">
        <div>
          <h1>{t('explore.title')}</h1>
          <p className="lead">{t('explore.lead')}</p>
        </div>
        <label className="search">
          <SearchIcon />
          <span className="sr-only">{t('library.searchLabel')}</span>
          <input
            type="search"
            placeholder={tab === 'mcp' ? t('mcpx.search') : tab === 'skills_sh' ? t('explore.searchSh') : t('explore.search')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              // A GitHub link is read as a skills repo, which only the skills.sh tab installs from.
              if (tab !== 'skills_sh' && tab !== 'mcp' && /github\.com\//i.test(e.target.value)) {
                setTab('skills_sh');
                setSelectedId(null);
              }
            }}
          />
        </label>
      </header>

      <div className="segmented" role="tablist" aria-label={t('explore.title')}>
        {tabs.map((s) => (
          <button key={s} type="button" role="tab" data-tab={s} aria-selected={tab === s} onClick={() => { setTab(s); setSelectedId(null); }}>
            {t(`explore.tabs.${s}`)}
            {counts[s] !== null && <span className="count">{counts[s]}</span>}
          </button>
        ))}
      </div>

      <div className="lib">
        <section className="card table" aria-label={t(`explore.tabs.${tab}`)}>
          <div className="tbody" role="listbox" ref={listRef}>
            {tab === 'mcp' ? (
              <McpList query={query} onQuery={setQuery} packages={library?.packages ?? []} selected={mcpSelected} onSelect={setMcpSelected} />
            ) : (
            <>
            {error && <div className="note high loose">{t('explore.loadFailed', { message: error })}</div>}
            {tab === 'skills_sh' && query.trim().length < 2 ? (
              <div className="hint-box">
                <span>{t('explore.shHint')}</span>
                <div className="chips">
                  <span style={{ color: 'var(--muted)', fontSize: 13, alignSelf: 'center' }}>{t('explore.tryThese')}</span>
                  {SUGGESTIONS.map((s) => (
                    <button key={s} type="button" className="chip" onClick={() => setQuery(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              items.map((i) => (
                <ItemRow key={i.id} item={i} installed={installed.has(i.installedKey)} selected={selected?.id === i.id} onPick={() => setSelectedId(i.id)} />
              ))
            )}
            {loading && items.length === 0 && <div className="empty">{t('explore.searching')}</div>}
            {!loading && !error && items.length === 0 && (tab !== 'skills_sh' || query.trim().length >= 2) && (
              // A marketplace tab with nothing in it at all says why, rather than "nothing found".
              <div className="empty">{tab !== 'skills_sh' && !query.trim() ? t(`explore.noMarket.${tab}`) : t('explore.noResults')}</div>
            )}
            </>
            )}
          </div>
        </section>
        {tab === 'mcp' ? (
          <McpDetail item={mcpSelected} installed={mcpSelected ? installedMatch(mcpSelected, library?.packages ?? []) : undefined} onInstall={setMcpInstalling} onOpenInLibrary={onOpenInLibrary} />
        ) : (
          <Preview item={selected} pkg={selected ? installedPkg(selected.installedKey) : undefined} onInstall={setInstalling} onOpenInLibrary={onOpenInLibrary} />
        )}
      </div>

      {mcpInstalling && <McpInstall item={mcpInstalling} projects={library?.projects ?? []} installedAgents={library?.installedAgents} onClose={() => setMcpInstalling(null)} onUndo={onUndo} />}
      {installing && <InstallReview item={installing} projects={library?.projects ?? []} installedAgents={library?.installedAgents} onClose={() => setInstalling(null)} onUndo={onUndo} />}
    </div>
  );
}

function ItemRow({ item, installed, selected, onPick }: { item: CatalogItem; installed: boolean; selected: boolean; onPick(): void }) {
  const { t } = useTranslation();
  const compact = useCompact();
  const meta = [item.source === 'skills_sh' ? item.locator : item.author ? t('explore.by', { author: item.author }) : item.locator, item.category].filter(Boolean).join(' · ');
  return (
    <button type="button" role="option" aria-selected={selected} className="ex-row" onClick={onPick}>
      <span className="body">
        <span className="title">
          {item.displayName}
          {installed && <span className="pill installed">{t('explore.installed')}</span>}
        </span>
        {item.description && <span className="desc">{item.description}</span>}
        <span className="facts">{meta}</span>
      </span>
      {item.installs !== null && <span className="installs">{t('explore.installs', { n: compact.format(item.installs) })}</span>}
    </button>
  );
}

function Preview({
  item,
  pkg,
  onInstall,
  onOpenInLibrary,
}: {
  item: CatalogItem | null;
  /** The installed copy, when there is one. */
  pkg: InstalledPackage | undefined;
  onInstall(i: CatalogItem): void;
  onOpenInLibrary(key: string): void;
}) {
  const { t } = useTranslation();
  const compact = useCompact();
  const { preview, error } = usePreview(item?.id ?? null);
  if (!item) return <aside className="card detail detail-empty">{t('explore.pick')}</aside>;

  const description = preview?.description || item.description;
  const skills = item.source === 'skills_sh' ? [] : preview?.skills.length ? preview.skills : (item.components?.skills ?? []).map((name) => ({ name, description: '' }));
  const comp = item.components;
  const other = comp
    ? [
        comp.commands ? t('explore.comp.commands', { count: comp.commands }) : null,
        comp.agents ? t('explore.comp.agents', { count: comp.agents }) : null,
        comp.hooks ? t('explore.comp.hooks', { count: comp.hooks }) : null,
        comp.mcpServers.length ? t('explore.comp.mcp', { names: comp.mcpServers.join(', ') }) : null,
      ].filter(Boolean)
    : [];
  const execCount = preview?.files.filter((f) => f.executable).length ?? 0;
  const toReview = preview?.hits.filter((h) => h.severity !== 'info').length ?? 0;
  const riskNote = !preview
    ? ''
    : toReview > 0
      ? t('review.toReview', { count: toReview })
      : [t('review.fileCount', { count: preview.files.length }), execCount ? t('explore.execCount', { count: execCount }) : t('explore.noScripts')].join(', ');
  const newer = !!(pkg?.version && item.version && (compareVersions(item.version, pkg.version) ?? 0) > 0);
  const market = item.source === 'skills_sh' ? `skills.sh · ${item.locator}` : `${t('kind.plugin')} · ${item.locator}`;
  const facts = [
    item.installs !== null ? t('explore.installs', { n: compact.format(item.installs) }) : null,
    item.tokensAlwaysOn !== null ? t('explore.tokens', { n: compact.format(item.tokensAlwaysOn) }) : null,
    item.version ? `v${item.version}` : null,
  ].filter(Boolean).join(' · ');

  return (
    <aside className="card detail split" aria-label={item.displayName}>
      <div className="detail-body">
        <div>
          <div className="kind">{market}</div>
          <h2>{item.displayName}</h2>
          {facts && <div className="src">{facts}</div>}
        </div>
        {description ? <p>{description}</p> : !preview && !error && <div className="skeleton" style={{ width: '80%' }} />}

        {preview && preview.note !== 'remote_source' && preview.note !== 'remote_archive' && (
          <div className="risk-line">
            <span className={`risk small ${preview.risk}`}>{t(`review.risk.${preview.risk}`)}</span>
            <span>{riskNote}</span>
          </div>
        )}
        {error && <div className="note warn">{t('explore.previewFailed', { message: error })}</div>}
        {preview?.note && <div className="note info">{t(`explore.note.${preview.note}`)}</div>}
        {!preview && !error && !item.components && <div className="meta">{t('explore.loadingPreview')}</div>}

        {(skills.length > 0 || other.length > 0) && (
          <div className="skill-list">
            <h3>{t('explore.inside')}</h3>
            {skills.map((s) => (
              <div key={s.name}>
                <b>{s.name}</b>
                {s.description && <span>{s.description}</span>}
              </div>
            ))}
            {other.length > 0 && <div><b>{other.join(' · ')}</b></div>}
          </div>
        )}

        {preview && item.source === 'skills_sh' && (
          <div className="section">
            <h3>{t('explore.audits')}</h3>
            {preview.audits.length === 0 && <span className="meta">{t('explore.noAudits')}</span>}
            {preview.audits.map((a) => {
              const tone = a.status === 'pass' ? 'pass' : a.status === 'fail' ? 'fail' : 'warn';
              return (
                <div key={a.provider} className="audit" title={a.summary}>
                  <span className={`pill ${tone}`}>{a.risk ?? a.status}</span>
                  <span>{a.provider}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
      <div className="detail-foot">
        {pkg ? (
          <>
            {/* Installed: which version, whether this one is newer, and the way to the Library, where it is updated. */}
            {pkg.version && (
              <p className="meta small foot-note">
                {newer ? t('explore.installedOld', { current: pkg.version, latest: item.version }) : t('explore.installedVersion', { current: pkg.version })}
              </p>
            )}
            <button type="button" className={`btn wide${newer ? ' primary' : ''}`} onClick={() => onOpenInLibrary(pkg.key)}>
              {newer ? t('explore.updateInLibrary') : t('explore.openInLibrary')}
            </button>
          </>
        ) : (
          <button type="button" className="btn primary wide" onClick={() => onInstall(item)}>
            {t('explore.install')}
          </button>
        )}
      </div>
    </aside>
  );
}
