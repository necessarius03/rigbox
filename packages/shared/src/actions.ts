import type { InstalledPackage } from './model';

/** What the user can do to an installed package from the Library. */
export type ActionKind = 'enable' | 'disable' | 'update' | 'uninstall' | 'link_claude' | 'delete';

/** Actions that remove something: always confirmed first. */
export const DESTRUCTIVE: ReadonlySet<ActionKind> = new Set(['uninstall', 'delete']);

/**
 * Pure, and used by both sides: the renderer to show buttons, main to refuse anything else.
 * Order is the order of the buttons.
 */
export function actionsFor(p: InstalledPackage): ActionKind[] {
  if (p.readOnly) return [];
  const out: ActionKind[] = [];
  switch (p.sourceKind) {
    case 'claude_marketplace':
      out.push(p.enabled ? 'disable' : 'enable', 'update', 'uninstall');
      break;
    case 'codex_marketplace':
      out.push(p.enabled ? 'disable' : 'enable', 'uninstall');
      break;
    case 'skills_sh':
      if (!p.agents.includes('claude-code')) out.push('link_claude');
      out.push('update', 'uninstall');
      break;
    case 'local':
      // A skill in .agents/skills that Claude Code cannot see yet.
      if (!p.agents.includes('claude-code') && /\.agents\/skills$/.test(p.sourceLocator)) out.push('link_claude');
      out.push('delete');
      break;
  }
  return out;
}

export interface HistoryEntry {
  id: string;
  at: string;
  kind: ActionKind | 'remove_broken_link' | 'undo' | 'install' | 'publish' | 'create' | 'edit';
  /** Package name, for display. */
  name: string;
  ok: boolean;
  command: string | null;
  output: string;
  /** Can be undone (and has not been yet). */
  undoable: boolean;
}

export type ActionRequest = { kind: ActionKind; key: string } | { kind: 'remove_broken_link'; fingerprint: string };

export interface ActionResult {
  ok: boolean;
  entry: HistoryEntry;
}
