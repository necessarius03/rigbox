import type { InstalledPackage } from './model';

/** What the user can do to an installed package from the Library. */
export type ActionKind = 'enable' | 'disable' | 'update' | 'uninstall' | 'link_claude' | 'link_antigravity' | 'delete' | 'remove_mcp';

/** Actions that remove something: always confirmed first. */
export const DESTRUCTIVE: ReadonlySet<ActionKind> = new Set(['uninstall', 'delete', 'remove_mcp']);

/** An MCP server name the CLIs can be given as a plain argument. */
export const MCP_NAME = /^[A-Za-z0-9_.@:-]+$/;

/**
 * Pure, and used by both sides: the renderer to show buttons, main to refuse anything else.
 * Order is the order of the buttons.
 */
export function actionsFor(p: InstalledPackage): ActionKind[] {
  if (p.readOnly) return [];
  if (p.kind === 'mcp') {
    if (!MCP_NAME.test(p.name)) return [];
    // Claude Code has no command to turn a server off (that is /mcp inside a session): only removal.
    return p.sourceKind === 'claude_config' ? ['remove_mcp'] : [p.enabled === false ? 'enable' : 'disable', 'remove_mcp'];
  }
  const out: ActionKind[] = [];
  switch (p.sourceKind) {
    case 'claude_marketplace':
      out.push(p.enabled ? 'disable' : 'enable', 'update', 'uninstall');
      break;
    case 'codex_marketplace':
    case 'antigravity_plugin':
      out.push(p.enabled ? 'disable' : 'enable', 'uninstall');
      break;
    case 'skills_sh':
      if (!p.agents.includes('claude-code')) out.push('link_claude');
      if (p.linkable?.includes('antigravity')) out.push('link_antigravity');
      out.push('update', 'uninstall');
      break;
    case 'local':
      // A skill in .agents/skills that Claude Code (or Antigravity, at home) cannot see yet.
      if (!p.agents.includes('claude-code') && /\.agents\/skills$/.test(p.sourceLocator)) out.push('link_claude');
      if (p.linkable?.includes('antigravity')) out.push('link_antigravity');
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
