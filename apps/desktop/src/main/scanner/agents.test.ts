import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { actionsFor, agentSkillDirs } from '@rigbox/shared';
import { agentInstalled, installedAgents, scannedAgents } from './agents';
import { scan } from '.';
import { planAction, planRemoveBrokenLink } from '../manage/actions';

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

  it('counts Gemini CLI only when its command is there too, not for a settings file left behind', () => {
    fs.mkdirSync(path.join(home, '.gemini'), { recursive: true });
    fs.writeFileSync(path.join(home, '.gemini', 'settings.json'), '{}');
    expect(agentInstalled(home, 'gemini-cli', () => false)).toBe(false);
    expect(agentInstalled(home, 'gemini-cli', (_h, bin) => bin === 'gemini')).toBe(true);
    // A test or capture home is not the user's: its folders decide.
    expect(agentInstalled(home, 'gemini-cli')).toBe(true);
  });

  it('lists the folders agents read skills from, without the shared one', () => {
    expect(agentSkillDirs('user').slice(0, 3)).toEqual(['.claude/skills', '.codex/skills', '.gemini/config/skills']);
    expect(agentSkillDirs('user')).toContain('.junie/skills');
    expect(agentSkillDirs('project')).toContain('.github/skills');
    for (const scope of ['user', 'project'] as const) expect(agentSkillDirs(scope)).not.toContain('.agents/skills');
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

  it('sees a shared skill in every installed agent that reads the shared folder', () => {
    skill('.agents/skills/pdf', 'pdf');
    mk('.junie/skills');
    mk('.copilot');
    mk('.kiro');
    mk('AppData/Roaming/Cursor');
    mk('.gemini'); // Antigravity's folder too, but not Gemini CLI's settings file
    fs.symlinkSync(path.join(home, '.agents/skills/pdf'), path.join(home, '.junie/skills/pdf'), 'junction');
    const pdf = run().packages.find((p) => p.name === 'pdf')!;
    const cursor = process.platform === 'win32' ? ['cursor'] : [];
    expect(pdf.agents).toEqual(['codex', ...cursor, 'github-copilot', 'junie']);
    // Kiro reads only its own folder (to be sure about older Kiro CLI): it gets a link.
    expect(pdf.linkable).toEqual(['kiro']);
    expect(actionsFor(pdf)).toContain('link_kiro');
  });

  it('counts a skill of Claude Code\'s folder for the agents that read it too', () => {
    skill('.claude/skills/notes', 'notes');
    mk('.config/opencode');
    const notes = run().packages.find((p) => p.name === 'notes')!;
    expect(notes.agents).toEqual(['claude-code', 'opencode']);
  });

  it('links a skill into an agent folder in the same scope as the skill', () => {
    skill('.agents/skills/pdf', 'pdf');
    mk('.kiro');
    const pdf = run().packages.find((p) => p.name === 'pdf')!;
    const plan = planAction(pdf, 'link_kiro', { home, trashDir: path.join(home, 'trash') } as never);
    expect(plan.steps).toEqual([{ type: 'link', at: path.join(home, '.kiro/skills/pdf'), target: pdf.installPath }]);
    expect(() => planAction(pdf, 'link_antigravity', { home, trashDir: path.join(home, 'trash') } as never)).toThrow(/no skills folder|not/);
  });
});
