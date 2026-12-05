import type { GeneratedFile } from '@rigbox/shared';

// The files a published repo gets besides the skill: a README that says how to install it, and,
// if asked, a Claude Code marketplace whose one plugin is the whole repo (every skill under skills/).

export interface RepoInfo {
  owner: string;
  repo: string;
  skill: string;
  description: string;
  marketplace: boolean;
}

/** A marketplace and plugin name: kebab-case, from the repo name. */
export function marketplaceName(repo: string): string {
  return repo.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'skills';
}

export const installCommand = (i: Pick<RepoInfo, 'owner' | 'repo' | 'skill'>) => `npx skills add ${i.owner}/${i.repo} --skill ${i.skill}`;

export function marketplaceCommands(i: Pick<RepoInfo, 'owner' | 'repo'>): [string, string] {
  const m = marketplaceName(i.repo);
  return [`claude plugin marketplace add ${i.owner}/${i.repo}`, `claude plugin install ${m}@${m}`];
}

export function readme(i: RepoInfo): string {
  const lines = [
    `# ${i.repo}`,
    '',
    i.description,
    '',
    '## Install',
    '',
    'With [skills.sh](https://skills.sh), for Claude Code, Codex and other agents:',
    '',
    '```sh',
    installCommand(i),
    '```',
  ];
  if (i.marketplace) {
    lines.push('', 'Or as a Claude Code plugin:', '', '```sh', ...marketplaceCommands(i), '```');
  }
  lines.push('', '## Skills', '', `- [\`${i.skill}\`](skills/${i.skill}/SKILL.md)`, '', '---', '', 'Published with [Rigbox](https://github.com/necessarius03/rigbox).', '');
  return lines.join('\n');
}

export function marketplaceJson(i: RepoInfo): string {
  const name = marketplaceName(i.repo);
  return `${JSON.stringify(
    {
      name,
      owner: { name: i.owner },
      description: `Skills by ${i.owner}.`,
      plugins: [{ name, source: './', description: i.description }],
    },
    null,
    2,
  )}\n`;
}

/** README and marketplace.json: written for a new repo, and only where missing in one that exists. */
export function generatedFiles(i: RepoInfo, exists: boolean): GeneratedFile[] {
  const out: GeneratedFile[] = [{ path: 'README.md', text: readme(i), ifMissing: exists }];
  if (i.marketplace) out.push({ path: '.claude-plugin/marketplace.json', text: marketplaceJson(i), ifMissing: exists });
  return out;
}
