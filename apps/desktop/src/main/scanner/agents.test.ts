import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentSkillDirs } from '@rigbox/shared';
import { installedAgents, scannedAgents } from './agents';
import { scan } from '.';
import { planRemoveBrokenLink } from '../manage/actions';

let home: string;
const mk = (rel: string) => fs.mkdirSync(path.join(home, rel), { recursive: true });
const skill = (rel: string, name: string) => {
  mk(rel);
  fs.writeFileSync(path.join(home, rel, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name} skill\n---\n`);
};
const run = () => scan({ home, deviceId: '00000000-0000-4000-8000-000000000000' });

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'skm-agents-'));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe('agent profiles', () => {
  it('detects an agent by its own folders, not by a folder another agent shares', () => {
    mk('.gemini'); // Gemini CLI's folder too
    expect(installedAgents(home)).toEqual([]);
    expect(scannedAgents(home)).toEqual(['claude-code', 'codex']);
    mk('.gemini/config');
    mk('.codex');
    expect(installedAgents(home)).toEqual(['codex', 'antigravity']);
    expect(run().roots).toMatchObject({ codex: path.join(home, '.codex'), antigravity: path.join(home, '.gemini') });
  });

  it('lists the folders agents read skills from, without the shared one', () => {
    expect(agentSkillDirs('user')).toEqual(['.claude/skills', '.codex/skills', '.gemini/config/skills']);
    expect(agentSkillDirs('project')).toEqual(['.claude/skills']);
  });

  it('counts a skill in every agent folder that links to it, once', () => {
    skill('.agents/skills/pdf', 'pdf');
    mk('.claude/skills');
    mk('.codex/skills');
    mk('.gemini/config/skills');
    fs.symlinkSync(path.join(home, '.agents/skills/pdf'), path.join(home, '.claude/skills/pdf'), 'junction');
    fs.symlinkSync(path.join(home, '.agents/skills/pdf'), path.join(home, '.codex/skills/pdf'), 'junction');
    const pkgs = run().packages.filter((p) => p.kind === 'skill');
    expect(pkgs.map((p) => [p.name, p.agents, p.linkable])).toEqual([['pdf', ['claude-code', 'codex'], ['antigravity']]]);
  });

  it('removes a broken link from any agent skills folder, and nowhere else', () => {
    mk('.codex/skills');
    mk('elsewhere');
    const gone = path.join(home, 'gone');
    mk('gone');
    for (const at of ['.codex/skills/old', 'elsewhere/old']) fs.symlinkSync(gone, path.join(home, at), 'junction');
    fs.rmSync(gone, { recursive: true });
    expect(run().findings.some((f) => f.kind === 'broken_link')).toBe(true);
    expect(planRemoveBrokenLink(path.join(home, '.codex/skills/old')).steps).toEqual([{ type: 'unlink', at: path.join(home, '.codex/skills/old') }]);
    expect(() => planRemoveBrokenLink(path.join(home, 'elsewhere/old'))).toThrow(/not a skills link/);
  });
});
