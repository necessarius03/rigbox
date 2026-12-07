import { DatabaseSync } from 'node:sqlite';
import type { Finding, InstalledPackage, ScanResult } from '@rigbox/shared';

// The Index (§3.3): a cache of what is installed on this machine. It can always be deleted and
// rebuilt by a scan, so it never holds anything the user decided (that is State).

const MIGRATIONS: string[] = [
  // 1
  `CREATE TABLE packages (
     key TEXT PRIMARY KEY,
     kind TEXT NOT NULL CHECK (kind IN ('plugin','skill')),
     name TEXT NOT NULL,
     source_kind TEXT NOT NULL,
     source_locator TEXT NOT NULL,
     origin_repo TEXT,
     version TEXT,
     commit_sha TEXT,
     description TEXT NOT NULL,
     install_path TEXT NOT NULL,
     agents TEXT NOT NULL,       -- JSON array
     enabled INTEGER,            -- NULL: no on/off notion
     read_only INTEGER NOT NULL,
     skills TEXT NOT NULL        -- JSON array of SkillComponent
   ) STRICT;
   CREATE TABLE findings (
     fingerprint TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     severity TEXT NOT NULL,
     targets TEXT NOT NULL,
     params TEXT NOT NULL,
     ord INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE scan_meta (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     scanned_at TEXT NOT NULL,
     device_id TEXT NOT NULL,
     roots TEXT NOT NULL
   ) STRICT;
   CREATE VIRTUAL TABLE skills_fts USING fts5(package_key UNINDEXED, name, description, tokenize = 'unicode61 remove_diacritics 2');`,
  // 2: install scope and project folders
  `ALTER TABLE packages ADD COLUMN scope TEXT NOT NULL DEFAULT 'user' CHECK (scope IN ('user','project','local'));
   ALTER TABLE packages ADD COLUMN project TEXT;  -- JSON ProjectRef or NULL
   ALTER TABLE scan_meta ADD COLUMN projects TEXT NOT NULL DEFAULT '[]';`,
  // 3: how to check each package for updates
  // Dropping scan_meta makes load() return nothing, so the first start after this rescans and fills it.
  `ALTER TABLE packages ADD COLUMN update_source TEXT;  -- JSON UpdateSource or NULL
   DELETE FROM scan_meta;`,
  // 4: MCP servers. SQLite cannot change a CHECK, so the table is made again; the index is a cache,
  // and emptying scan_meta makes the next start rescan.
  `DROP TABLE packages;
   CREATE TABLE packages (
     key TEXT PRIMARY KEY,
     kind TEXT NOT NULL CHECK (kind IN ('plugin','skill','mcp')),
     name TEXT NOT NULL,
     source_kind TEXT NOT NULL,
     source_locator TEXT NOT NULL,
     origin_repo TEXT,
     version TEXT,
     commit_sha TEXT,
     description TEXT NOT NULL,
     install_path TEXT NOT NULL,
     agents TEXT NOT NULL,
     enabled INTEGER,
     read_only INTEGER NOT NULL,
     skills TEXT NOT NULL,
     scope TEXT NOT NULL DEFAULT 'user' CHECK (scope IN ('user','project','local')),
     project TEXT,
     update_source TEXT,
     mcp TEXT                    -- JSON McpServerInfo or NULL
   ) STRICT;
   DELETE FROM findings; DELETE FROM skills_fts; DELETE FROM scan_meta;`,
];

export class IndexDb {
  private db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    const row = this.db.prepare('PRAGMA user_version').get() as { user_version: number };
    for (let v = row.user_version; v < MIGRATIONS.length; v++) {
      this.db.exec('BEGIN');
      try {
        this.db.exec(MIGRATIONS[v]!);
        this.db.exec(`PRAGMA user_version = ${v + 1}`);
        this.db.exec('COMMIT');
      } catch (e) {
        this.db.exec('ROLLBACK');
        throw e;
      }
    }
  }

  get schemaVersion(): number {
    return (this.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  }

  /** Replaces the whole index with one scan, in one transaction. */
  save(r: ScanResult): void {
    const insPkg = this.db.prepare(
      `INSERT INTO packages (key, kind, name, source_kind, source_locator, origin_repo, version, commit_sha, description,
         install_path, agents, enabled, read_only, skills, scope, project, update_source, mcp) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );
    const insFts = this.db.prepare('INSERT INTO skills_fts (package_key, name, description) VALUES (?,?,?)');
    const insFinding = this.db.prepare('INSERT INTO findings VALUES (?,?,?,?,?,?)');
    this.db.exec('BEGIN');
    try {
      this.db.exec('DELETE FROM packages; DELETE FROM findings; DELETE FROM skills_fts; DELETE FROM scan_meta;');
      for (const p of r.packages) {
        insPkg.run(
          p.key, p.kind, p.name, p.sourceKind, p.sourceLocator, p.originRepo, p.version, p.commit, p.description,
          p.installPath, JSON.stringify(p.agents), p.enabled === null ? null : Number(p.enabled), Number(p.readOnly),
          JSON.stringify(p.skills), p.scope, p.project ? JSON.stringify(p.project) : null,
          p.update ? JSON.stringify(p.update) : null,
          p.mcp ? JSON.stringify(p.mcp) : null,
        );
        insFts.run(p.key, p.name, p.description);
        for (const s of p.skills) insFts.run(p.key, s.name, s.description);
      }
      r.findings.forEach((f, i) => insFinding.run(f.fingerprint, f.kind, f.severity, JSON.stringify(f.targets), JSON.stringify(f.params), i));
      this.db
        .prepare('INSERT INTO scan_meta (id, scanned_at, device_id, roots, projects) VALUES (1,?,?,?,?)')
        .run(r.scannedAt, r.deviceId, JSON.stringify(r.roots), JSON.stringify(r.projects));
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  load(): ScanResult | null {
    const meta = this.db.prepare('SELECT * FROM scan_meta WHERE id = 1').get() as
      | { scanned_at: string; device_id: string; roots: string; projects: string }
      | undefined;
    if (!meta) return null;
    const packages = (this.db.prepare('SELECT * FROM packages ORDER BY key').all() as Record<string, unknown>[]).map(
      (r): InstalledPackage => ({
        key: r.key as string,
        kind: r.kind as InstalledPackage['kind'],
        name: r.name as string,
        sourceKind: r.source_kind as InstalledPackage['sourceKind'],
        sourceLocator: r.source_locator as string,
        originRepo: (r.origin_repo as string | null) ?? null,
        version: (r.version as string | null) ?? null,
        commit: (r.commit_sha as string | null) ?? null,
        description: r.description as string,
        installPath: r.install_path as string,
        agents: JSON.parse(r.agents as string),
        enabled: r.enabled === null ? null : r.enabled === 1,
        readOnly: r.read_only === 1,
        skills: JSON.parse(r.skills as string),
        scope: r.scope as InstalledPackage['scope'],
        project: r.project ? JSON.parse(r.project as string) : null,
        ...(r.update_source ? { update: JSON.parse(r.update_source as string) } : {}),
        ...(r.mcp ? { mcp: JSON.parse(r.mcp as string) } : {}),
      }),
    );
    const findings = (this.db.prepare('SELECT * FROM findings ORDER BY ord').all() as Record<string, string>[]).map(
      (r): Finding => ({
        fingerprint: r.fingerprint!,
        kind: r.kind as Finding['kind'],
        severity: r.severity as Finding['severity'],
        targets: JSON.parse(r.targets!),
        params: JSON.parse(r.params!),
      }),
    );
    return { scannedAt: meta.scanned_at, deviceId: meta.device_id, roots: JSON.parse(meta.roots), projects: JSON.parse(meta.projects), packages, findings };
  }

  /** Package keys matching a free-text query over names and descriptions, best first. */
  search(query: string): string[] {
    const terms = query
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)
      .map((t) => `"${t}"*`);
    if (terms.length === 0) return [];
    const rows = this.db
      .prepare('SELECT package_key, min(rank) AS r FROM skills_fts WHERE skills_fts MATCH ? GROUP BY package_key ORDER BY r')
      .all(terms.join(' ')) as { package_key: string }[];
    return rows.map((r) => r.package_key);
  }

  close(): void {
    this.db.close();
  }
}
