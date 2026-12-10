import { AGENT_PROFILES } from './agents';
import { AGENTS, type Agent, type InstalledPackage } from './model';

/** Adds a link in an agent's skills folder so it sees a skill from `.agents/skills`. Claude Code's is `link_claude`. */
export type LinkAction = `link_${Exclude<Agent, 'claude-code'>}`;

/** What the user can do to an installed package from the Library. */
export type ActionKind = 'enable' | 'disable' | 'update' | 'uninstall' | 'link_claude' | LinkAction | 'delete' | 'remove_mcp';

export const LINK_ACTIONS = AGENTS.filter((a) => a !== 'claude-code').map((a) => `link_${a}` as LinkAction);
export const ACTION_KINDS: readonly ActionKind[] = ['enable', 'disable', 'update', 'uninstall', 'link_claude', ...LINK_ACTIONS, 'delete', 'remove_mcp'];

/** The agent a link action is for, or null for any other action (Claude Code's included). */
export function linkActionAgent(kind: string): Exclude<Agent, 'claude-code'> | null {
  return (LINK_ACTIONS as readonly string[]).includes(kind) ? (kind.slice('link_'.length) as Exclude<Agent, 'claude-code'>) : null;
}

const linkActions = (p: InstalledPackage): LinkAction[] => (p.linkable ?? []).filter((a) => a !== 'claude-code').map((a) => `link_${a}` as LinkAction);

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
    // Neither has an agent whose file has no `disabled` flag.
    const toggles = p.sourceKind === 'agent_config' ? AGENT_PROFILES[p.agents[0]!].mcp?.disabledFlag === true : p.sourceKind !== 'claude_config';
    return toggles ? [p.enabled === false ? 'enable' : 'disable', 'remove_mcp'] : ['remove_mcp'];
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
      out.push(...linkActions(p), 'update', 'uninstall');
      break;
    case 'local':
      // A skill in .agents/skills that Claude Code (or another agent with a folder of its own) cannot see yet.
      if (!p.agents.includes('claude-code') && /\.agents\/skills$/.test(p.sourceLocator)) out.push('link_claude');
      out.push(...linkActions(p), 'delete');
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
