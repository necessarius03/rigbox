import { shortHash, type Finding, type InstalledPackage } from '@rigbox/shared';
import type { Problem } from './fsutil';

export interface RuleInput {
  packages: InstalledPackage[];
  missingLinks: string[];
  brokenLinks: { name: string; path: string; project: string | null }[];
  enabledNotInstalled: string[];
  missingInstallPaths: string[];
  problems: Problem[];
}

export const WEAK_DESCRIPTION_CHARS = 40;

const finding = (kind: Finding['kind'], severity: Finding['severity'], targets: string[], params: Record<string, string>, id: string): Finding => ({
  fingerprint: `${kind}:${shortHash(id)}`,
  kind,
  severity,
  targets,
  params,
});

/** Pure: same input, same findings, same order. */
export function runRules(input: RuleInput): Finding[] {
  const out: Finding[] = [];
  const byKey = new Map(input.packages.map((p) => [p.key, p]));

  // Duplicates: the same skill name, or the same origin repo + skill, in two packages from different sources.
  // Read-only sources are included: a synced copy next to a local copy is still a duplicate.
  const groups = new Map<string, Set<string>>();
  for (const p of input.packages) {
    if (p.enabled === false) continue; // a turned-off copy is not loaded, so it cannot clash
    for (const s of p.skills) {
      const k = s.name.toLowerCase();
      if (!groups.has(k)) groups.set(k, new Set());
      groups.get(k)!.add(p.key);
    }
  }
  for (const [skill, keys] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    if (keys.size < 2) continue;
    const pkgs = [...keys].sort().map((k) => byKey.get(k)!);
    // Two agents' own copies (one for Claude Code only, one for Codex only) are not a conflict.
    // Copies in two different projects never load together; a user copy loads in every project.
    const together = (a: InstalledPackage, b: InstalledPackage) => !a.project || !b.project || a.project.key === b.project.key;
    const overlap = pkgs.some((a, i) => pkgs.some((b, j) => i < j && together(a, b) && a.agents.some((g) => b.agents.includes(g))));
    if (!overlap) continue;
    // Plugins of one marketplace that each bundle the same helper skill (Antigravity's science
    // plugins all ship `uv` and `credentials`) are how their author made them, and each plugin
    // loads its skills under its own name: nothing the user can or should fix.
    const oneMarket = pkgs.every((p) => p.kind === 'plugin' && p.sourceKind === pkgs[0]!.sourceKind && p.sourceLocator === pkgs[0]!.sourceLocator);
    if (oneMarket) continue;
    const repos = new Set(pkgs.map((p) => p.originRepo).filter(Boolean));
    const sameOrigin = repos.size === 1 && pkgs.every((p) => p.originRepo);
    out.push(
      finding('duplicate', sameOrigin ? 'high' : 'warn', pkgs.map((p) => p.key), { skill, origin: sameOrigin ? [...repos][0]! : '' }, `${skill}|${pkgs.map((p) => p.key).join('|')}`),
    );
  }

  for (const key of [...input.missingLinks].sort()) {
    out.push(finding('missing_link', 'info', [key], { name: byKey.get(key)?.name ?? key, agent: 'claude-code' }, key));
  }
  for (const l of [...input.brokenLinks].sort((a, b) => a.name.localeCompare(b.name))) {
    out.push(finding('broken_link', 'warn', [], { name: l.name, path: l.path, project: l.project ?? '' }, `${l.project ?? ''}|${l.name}`));
  }
  for (const id of [...input.enabledNotInstalled].sort()) {
    out.push(finding('orphan_plugin', 'warn', [], { id, reason: 'enabled_not_installed' }, id));
  }
  for (const key of [...input.missingInstallPaths].sort()) {
    out.push(finding('orphan_plugin', 'high', [key], { id: byKey.get(key)?.name ?? key, reason: 'install_path_missing' }, key));
  }

  for (const p of input.packages) {
    // Only what you made: a description from a marketplace, skills.sh or Codex is not yours to change,
    // and an update would put it back anyway.
    if (p.readOnly || p.sourceKind !== 'local') continue;
    for (const s of p.skills) {
      if (s.description.length < WEAK_DESCRIPTION_CHARS) {
        // In a plugin, the skill is named: the plugin's own description is a different text.
        const params: Record<string, string> = { skill: s.name, length: String(s.description.length) };
        if (p.kind === 'plugin') Object.assign(params, { inPlugin: 'true', description: s.description.slice(0, 200) });
        out.push(finding('weak_description', 'info', [p.key], params, `${p.key}|${s.name}`));
      }
    }
  }

  for (const pr of input.problems) {
    out.push(finding('parse_error', 'warn', [], { path: pr.path, message: pr.message }, pr.path));
  }
  return out;
}
