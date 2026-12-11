import type { TFunction } from 'i18next';
import { AGENT_LABEL, AGENTS, linkActionAgent, type Agent, type Finding, type InstalledPackage } from '@rigbox/shared';
import claudeIcon from './assets/claude.svg';
import codexIcon from './assets/codex.svg';
import antigravityIcon from './assets/antigravity.svg';
import cursorIcon from './assets/cursor.svg';
import githubCopilotIcon from './assets/github-copilot.svg';
import opencodeIcon from './assets/opencode.svg';
import clineIcon from './assets/cline.svg';
import gooseIcon from './assets/goose.svg';
import windsurfIcon from './assets/windsurf.svg';
import ampIcon from './assets/amp.svg';
import geminiCliIcon from './assets/gemini-cli.svg';
import junieIcon from './assets/junie.svg';
import kiroIcon from './assets/kiro.svg';

/** Each agent's own logo (LobeHub's icon set, MIT, for the agents beyond the first three). `ink`: one colour, drawn black, turned light in the dark theme. */
const OWN_ICON: Record<Agent, { src: string; ink: boolean }> = {
  'claude-code': { src: claudeIcon, ink: false },
  codex: { src: codexIcon, ink: true },
  antigravity: { src: antigravityIcon, ink: false },
  cursor: { src: cursorIcon, ink: true },
  'github-copilot': { src: githubCopilotIcon, ink: true },
  'gemini-cli': { src: geminiCliIcon, ink: false },
  junie: { src: junieIcon, ink: false },
  kiro: { src: kiroIcon, ink: false },
  opencode: { src: opencodeIcon, ink: true },
  cline: { src: clineIcon, ink: true },
  amp: { src: ampIcon, ink: false },
  goose: { src: gooseIcon, ink: true },
  windsurf: { src: windsurfIcon, ink: true },
};

export const AGENT_ICON = Object.fromEntries(
  AGENTS.map((a) => [a, { ...OWN_ICON[a], label: AGENT_LABEL[a] }]),
) as Record<Agent, { src: string; ink: boolean; label: string }>;

/** An action's button label, or with `done` its toast. Link actions share one text, named for the agent. */
export function actionText(t: TFunction, kind: string, name?: string, done = false): string {
  const agent = linkActionAgent(kind);
  if (agent) return t(done ? 'action.done.link_agent' : 'action.link_agent', { agent: AGENT_LABEL[agent], name });
  return t(done ? `action.done.${kind}` : `action.${kind}`, { name });
}

export function sourceLabel(t: TFunction, p: InstalledPackage): string {
  return t(`source.${p.sourceKind}`, { loc: p.sourceLocator, agent: p.agents[0] ? AGENT_LABEL[p.agents[0]] : '' });
}

export type StatusKind = 'on' | 'off' | 'always' | 'readOnly' | 'pending';
export function statusOf(p: InstalledPackage): StatusKind {
  // An MCP server is read-only here, but whether the agent runs it is worth showing.
  // null: a project's .mcp.json server that Claude Code has not asked about yet.
  if (p.kind === 'mcp') return p.enabled === null ? 'pending' : p.enabled ? 'on' : 'off';
  if (p.readOnly) return 'readOnly';
  if (p.enabled === null) return 'always';
  return p.enabled ? 'on' : 'off';
}

export function findingText(t: TFunction, f: Finding): string {
  switch (f.kind) {
    case 'duplicate':
      return t('finding.duplicate', {
        skill: f.params.skill,
        count: f.targets.length,
        origin: f.params.origin ? t('finding.duplicateOrigin', { origin: f.params.origin }) : '',
      });
    case 'outdated':
      // skills.sh has no version numbers: only "changed since your copy".
      return t(f.params.latest ? 'finding.outdated' : 'finding.outdated_github', f.params);
    case 'orphan_plugin':
      return t(`finding.orphan_plugin_${f.params.reason}`, f.params);
    default:
      return t(`finding.${f.kind}`, f.params);
  }
}

const SEVERITY_RANK = { high: 0, warn: 1, info: 2 } as const;
export const bySeverity = (a: Finding, b: Finding) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];

/** Worst finding severity per package key. */
export function worstByPackage(findings: Finding[]): Map<string, Finding['severity']> {
  const m = new Map<string, Finding['severity']>();
  for (const f of findings) {
    for (const k of f.targets) {
      const cur = m.get(k);
      if (!cur || SEVERITY_RANK[f.severity] < SEVERITY_RANK[cur]) m.set(k, f.severity);
    }
  }
  return m;
}

/** A finding in a few words, for places with little room (the detail facts, the bell). */
export function findingShort(t: TFunction, f: Finding): string {
  if (f.kind === 'outdated') return f.params.latest ? t('findingShort.outdated', f.params) : t('findingShort.outdated_github', f.params);
  if (f.kind === 'duplicate') return t('findingShort.duplicate', { count: f.targets.length });
  if (f.kind === 'orphan_plugin') return t(`findingShort.orphan_plugin_${f.params.reason}`);
  if (f.kind === 'weak_description' && f.params.inPlugin) return t('findingShort.weak_description_skill', f.params);
  return t(`findingShort.${f.kind}`, f.params);
}

/** How an MCP server is started or reached, on one line. */
export function mcpLine(p: InstalledPackage): string {
  if (!p.mcp) return '';
  if (p.mcp.url) return p.mcp.url;
  return [p.mcp.command ?? '', ...p.mcp.args.map((a) => (/[\s"]/.test(a) ? JSON.stringify(a) : a))].join(' ').trim();
}
