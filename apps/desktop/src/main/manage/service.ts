import fs from 'node:fs';
import path from 'node:path';
import {
  dismissalSchema,
  STATE_SCHEMA_VERSION,
  uuidv7,
  type ActionRequest,
  type ActionResult,
  type Dismissal,
  type HistoryEntry,
  type ScanResult,
} from '@rigbox/shared';
import type { StateStore } from '../state/store';
import { describeStep, planAction, planRemoveBrokenLink, runPlan, type Plan, type Step } from './actions';

interface StoredEntry {
  entry: HistoryEntry;
  undo: Step[] | null;
}

const HISTORY_LIMIT = 100;

export interface ManagerDeps {
  home: string;
  dataDir: string;
  deviceId: string;
  state: StateStore;
  /** Latest scan. */
  current(): ScanResult;
  /** Rescans and tells the window. */
  rescan(): ScanResult;
}

/** Runs one change at a time, records it, and can reverse it. */
export class Manager {
  private busy = false;
  private historyFile: string;

  constructor(private deps: ManagerDeps) {
    this.historyFile = path.join(deps.dataDir, 'history.json');
  }

  private get env() {
    return { codexDir: path.join(this.deps.home, '.codex'), backupDir: path.join(this.deps.dataDir, 'backups') };
  }

  private readHistory(): StoredEntry[] {
    try {
      const v = JSON.parse(fs.readFileSync(this.historyFile, 'utf8'));
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  private writeHistory(list: StoredEntry[]): void {
    fs.mkdirSync(path.dirname(this.historyFile), { recursive: true });
    fs.writeFileSync(`${this.historyFile}.tmp`, JSON.stringify(list.slice(0, HISTORY_LIMIT), null, 2));
    fs.renameSync(`${this.historyFile}.tmp`, this.historyFile);
  }

  history(): HistoryEntry[] {
    return this.readHistory().map((h) => h.entry);
  }

  /** The exact steps an action would run, for the confirmation dialog. */
  preview(req: ActionRequest): string[] {
    return this.plan(req).steps.map(describeStep);
  }

  private plan(req: ActionRequest): Plan {
    const scan = this.deps.current();
    if (req.kind === 'remove_broken_link') {
      const f = scan.findings.find((x) => x.fingerprint === req.fingerprint && x.kind === 'broken_link');
      if (!f?.params.path) throw new Error('unknown finding');
      return planRemoveBrokenLink(f.params.path);
    }
    const pkg = scan.packages.find((p) => p.key === req.key);
    if (!pkg) throw new Error('unknown package; rescan');
    return planAction(pkg, req.kind, { home: this.deps.home, codexDir: this.env.codexDir, trashDir: path.join(this.deps.dataDir, 'trash') });
  }

  private async exclusive<T>(fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('another change is running');
    this.busy = true;
    try {
      return await fn();
    } finally {
      this.busy = false;
    }
  }

  private record(plan: Plan, ok: boolean, output: string, undo: Step[] | null): HistoryEntry {
    const entry: HistoryEntry = {
      id: uuidv7(),
      at: new Date().toISOString(),
      kind: plan.kind,
      name: plan.name,
      ok,
      command: plan.steps.map(describeStep).join('\n') || null,
      output,
      undoable: ok && !!undo,
    };
    this.writeHistory([{ entry, undo: ok ? undo : null }, ...this.readHistory()]);
    return entry;
  }

  /** Something done elsewhere (a publish) that belongs in History. Not undoable. */
  note(kind: HistoryEntry['kind'], name: string, ok: boolean, command: string, output: string): void {
    const entry: HistoryEntry = { id: uuidv7(), at: new Date().toISOString(), kind, name, ok, command, output, undoable: false };
    this.writeHistory([{ entry, undo: null }, ...this.readHistory()]);
  }

  run(req: ActionRequest): Promise<ActionResult> {
    return this.exclusive(async () => {
      const plan = this.plan(req);
      const r = await runPlan(plan, this.env);
      const entry = this.record(plan, r.ok, r.output, plan.undo);
      this.deps.rescan();
      return { ok: r.ok, entry };
    });
  }

  /** Runs a plan built elsewhere (an install from Explore), recorded like any other change. */
  runPlan(plan: Plan): Promise<ActionResult> {
    return this.exclusive(async () => {
      const r = await runPlan(plan, this.env);
      const entry = this.record(plan, r.ok, r.output, plan.undo);
      this.deps.rescan();
      return { ok: r.ok, entry };
    });
  }

  undo(id: string): Promise<ActionResult> {
    return this.exclusive(async () => {
      const list = this.readHistory();
      const item = list.find((h) => h.entry.id === id);
      if (!item?.undo || !item.entry.undoable) throw new Error('nothing to undo');
      const plan: Plan = { kind: 'undo', name: item.entry.name, steps: item.undo, undo: null };
      const r = await runPlan(plan, this.env);
      if (r.ok) {
        item.entry.undoable = false;
        item.undo = null;
        this.writeHistory(list);
      }
      const entry = this.record(plan, r.ok, r.output, null);
      this.deps.rescan();
      return { ok: r.ok, entry };
    });
  }

  // Dismissed findings live in State: they are a decision, and will sync later.
  dismissed(): Set<string> {
    const latest = new Map<string, Dismissal>();
    for (const d of this.deps.state.list('dismissals', dismissalSchema)) {
      const cur = latest.get(d.findingFingerprint);
      if (!cur || cur.updatedAt < d.updatedAt) latest.set(d.findingFingerprint, d);
    }
    return new Set([...latest.values()].filter((d) => d.status === 'present').map((d) => d.findingFingerprint));
  }

  dismiss(fingerprint: string): void {
    this.putDismissal(fingerprint, 'present');
  }

  private putDismissal(fingerprint: string, status: Dismissal['status']): void {
    const record: Dismissal = {
      schemaVersion: STATE_SCHEMA_VERSION,
      id: uuidv7(),
      findingFingerprint: fingerprint,
      reason: '',
      status,
      updatedAt: new Date().toISOString(),
      updatedBy: { device: this.deps.deviceId, user: 'local' },
    };
    this.deps.state.put('dismissals', record);
  }

  /** Shows every dismissed finding again (tombstones, never deletes). */
  restoreDismissed(): void {
    for (const fp of this.dismissed()) this.putDismissal(fp, 'absent');
  }
}
