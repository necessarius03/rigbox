import fs from 'node:fs';
import path from 'node:path';
import { app, type BrowserWindow } from 'electron';
import type { ImproveRequest, ScoreRequest, SkillDraft, SkillImprovement, TriggerScore } from '@rigbox/shared';
import { composeSkillMd } from './studio/create';
import { splitSkillMd, withDescription } from './studio/improve';

/** What the Studio shows in capture mode instead of calling Claude (no key, no cost). */
export const CAPTURE_DRAFT: SkillDraft = {
  skillMd: composeSkillMd(
    'changelog-entry',
    'Add an entry to CHANGELOG.md for the change on the current branch, in Keep a Changelog style. Use when the user asks to update the changelog, add release notes for a change, or log what a PR does.',
    [
      '# Changelog entry',
      '',
      '1. Read `CHANGELOG.md`. If it does not exist, ask before creating one.',
      '2. Find what changed: `git log --oneline main..HEAD` and the diff of the branch.',
      '3. Pick the section under `## [Unreleased]`: Added, Changed, Fixed, Removed or Security.',
      '4. Write one line per user-visible change, in the past tense, starting with the area it touches.',
      '5. Show the lines you added and ask before writing them.',
      '',
      'Follow the wording rules in `references/style.md` when the project has none of its own.',
      '',
      '## Example',
      '',
      '```markdown',
      '### Fixed',
      '- Explore: a pasted GitHub link lists the skills in that repo.',
      '```',
    ].join('\n'),
  ),
  files: [{ path: 'references/style.md', text: '# Changelog style\n\n- One change per line.\n- Say what the user sees, not how it was done.\n- Link the PR at the end when there is one.\n' }],
  triggers: {
    should: ['update the changelog for this branch', 'add a changelog entry for the fix', 'log this PR in CHANGELOG.md', 'what should the release notes say for this change? add it'],
    shouldNot: ['write the release notes for v2.0 from all merged PRs', 'fix the failing test', 'bump the version to 1.4.0', 'summarise yesterday’s commits for standup'],
  },
  suggestions: ['Confirm whether entries should link the PR or the issue.'],
  model: 'claude-sonnet-5-5',
  engine: 'claude',
  usage: { inputTokens: 1840, outputTokens: 1210, usd: 0.0158 },
};

const SCOPE = ' Not for writing release notes for a whole version.';
const free = { inputTokens: 0, outputTokens: 0, usd: 0 };

/** Capture: an improvement that narrows the description and adds a check, without a model. */
export function captureImprove(req: ImproveRequest): SkillImprovement {
  const { description, body } = splitSkillMd(req.skillMd);
  const nextDescription = description.includes(SCOPE.trim()) ? description : description.trimEnd() + SCOPE;
  return {
    skillMd: withDescription(req.skillMd, nextDescription, `${body.trim()}

## Check

Read the entry back against the diff before you finish.`),
    files: req.files,
    changes: [
      { part: 'description', reason: req.language.startsWith('vi') ? 'Mô tả cũ bắt nhầm câu hỏi về release notes cho cả phiên bản; thêm phần loại trừ.' : 'The old description picked prompts about whole-release notes; it now says so.' },
      { part: 'instructions', reason: req.language.startsWith('vi') ? 'Thêm bước tự kiểm tra lại mục changelog so với diff.' : 'Adds a check of the entry against the diff.' },
    ],
    summary: req.language.startsWith('vi') ? 'Thu hẹp mô tả và thêm một bước kiểm tra.' : 'Narrows the description and adds a check.',
    model: 'sonnet',
    engine: 'claude',
    usage: free,
  };
}

/** Capture: the old description misses one prompt and picks one it should not; the narrowed one gets all right. */
export function captureScore(req: ScoreRequest): TriggerScore {
  const { description } = splitSkillMd(req.skillMd);
  const good = description.includes(SCOPE.trim());
  return {
    description,
    should: req.triggers.should.map((_, i) => good || i !== 1),
    shouldNot: req.triggers.shouldNot.map((_, i) => !good && i === 0),
    model: 'sonnet',
    engine: 'claude',
    usage: free,
  };
}

/**
 * Dev-only: SKM_CAPTURE=<folder> opens the app, saves screenshots of the main screens
 * in light and dark, then quits. Used to check the UI without a person at the screen.
 */
export async function runCapture(win: BrowserWindow, outDir: string, scenario?: string): Promise<void> {
  fs.mkdirSync(outDir, { recursive: true });
  // Two capture windows can run at once (Nearby devices); the one behind must keep its timers running.
  win.webContents.setBackgroundThrottling(false);
  const log = path.join(outDir, 'console.log');
  win.webContents.on('console-message', (e) => fs.appendFileSync(log, `[${e.level}] ${e.message}
`));
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const js = (code: string) => win.webContents.executeJavaScript(code);
  const shot = async (name: string) => {
    await wait(700);
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(outDir, `${name}.png`), img.toPNG());
  };
  const click = (selector: string, index = 0) => js(`document.querySelectorAll(${JSON.stringify(selector)})[${index}]?.click()`);

  await js(`window.addEventListener('error', (e) => console.error('STACK ' + (e.error && e.error.stack)))`);
  // SKM_SIZE=960x600: a smaller window, to check narrow layouts (SKM_LANG, the language, is set in index.ts).
  const size = /^(\d+)x(\d+)$/.exec(process.env.SKM_SIZE ?? '');
  if (size) win.setSize(Number(size[1]), Number(size[2]));
  if (scenario === 'manage') return manageScenario(win, outDir, shot, js, click, wait);
  if (scenario === 'review') return reviewScenario(outDir, shot, js, click, wait);
  if (scenario === 'readme') return readmeScenario(win, shot, js, click, wait);
  if (scenario === 'dropdowns') return dropdownScenario(win, shot, js, click, wait);
  if (scenario === 'updates') return updatesScenario(win, shot, js, click, wait);
  if (scenario === 'publish') return publishScenario(shot, js, click, wait);
  if (scenario === 'studio') return studioScenario(shot, js, click, wait);
  if (scenario === 'studio-edit') return studioEditScenario(shot, js, click, wait);
  if (scenario === 'focus') return focusScenario(win, outDir, shot, js, wait);
  if (scenario === 'library') return libraryScenario(shot, js, click, wait);
  if (scenario === 'antigravity') return antigravityScenario(shot, js, click, wait);
  if (scenario === 'agents') return agentsScenario(shot, js, click, wait);
  if (scenario === 'explore') return exploreScenario(shot, js, click, wait);
  if (scenario === 'settings') return settingsScenario(win, shot, js, click, wait);
  if (scenario === 'demo') return demoScenario(win, outDir, js, wait);
  if (scenario === 'nearby') return nearbyScenario(shot, js, click, wait);
  // Closing the window while a scan runs: the app must quit without an error in the main process.
  if (scenario === 'close-scanning') {
    await wait(1500);
    await click('.rail-item', 4); // Devices
    await wait(500);
    await js(`document.querySelector('.scan-btn')?.click()`);
    await wait(2500);
    win.close();
    return;
  }
  // Leaves the window to the person: a hand-driven run against the fixture home.
  if (scenario === 'idle') return;
  await wait(1500);
  await shot('library-light');
  // The window itself must never scroll: only lists and panels inside it.
  const metrics = await js(`(() => { const m = document.querySelector('.main'); return {
    doc: [document.documentElement.scrollHeight, window.innerHeight],
    main: [m.scrollHeight, m.clientHeight],
    tbody: [document.querySelector('.tbody').scrollHeight, document.querySelector('.tbody').clientHeight] }; })()`);
  fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify(metrics));
  await js(`document.querySelector('.tbody').scrollTop = 99999`);
  await shot('library-scrolled');
  await click('.rail-item', 1); // explore
  await wait(800);
  await shot('explore-claude');
  await click('.segmented button', 1); // codex
  await wait(600);
  await shot('explore-codex');
  await click('[data-tab="skills_sh"]'); // skills.sh
  await shot('explore-sh-empty');
  await click('.chip', 0);
  await wait(2500);
  await shot('explore-sh-results');
  await click('.detail .btn.primary'); // open the review only; never install
  await wait(2000);
  await shot('explore-install-review');
  await click('.review-foot .btn:not(.primary)');
  await click('.segmented button', 0);
  await click('[data-tab="attention"]'); // "needs a look"
  await shot('library-attention');
  await click('.rail-item', 0); // library
  await click('[data-tab="attention"]'); // "needs a look"
  await js(`[...document.querySelectorAll('.row')].find((r) => r.textContent?.includes('aa-tiny'))?.click()`);
  await shot('library-attention-detail');
  await click('.segmented button', 0);
  await click('.rail-settings'); // settings
  await shot('settings-light');
  await js(`window.api.setSettings({ theme: 'dark' })`);
  await js(`document.querySelectorAll('.settings-modal .segmented')[1].querySelectorAll('button')[1].click()`);
  await shot('settings-dark');
  await click('.settings-modal .segmented button', 0); // English
  await js(`document.querySelector('.settings-pane header .icon-btn')?.click()`); // close the settings modal
  await click('.rail-item', 1);
  await shot('explore-dark-en');
  await click('.rail-item', 0);
  await shot('library-dark-en');
  app.quit();
}

type Js = (code: string) => Promise<unknown>;

/** Runs real actions against a fixture home (SKM_HOME): link, delete + undo, Codex toggle, projects. */
async function manageScenario(
  _win: BrowserWindow,
  outDir: string,
  shot: (n: string) => Promise<void>,
  js: Js,
  click: (sel: string, i?: number) => Promise<unknown>,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  const pick = (name: string) => js(`[...document.querySelectorAll('.row')].find((r) => r.querySelector('b')?.textContent?.startsWith(${JSON.stringify(name)}))?.click()`);
  await wait(1500);
  await shot('m1-library');
  // Project filter from the scope select.
  await js(`(() => { const s = document.querySelector('.filters select'); if (!s) return; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, s.options[2].value); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await shot('m2-project');
  await js(`(() => { const s = document.querySelector('.filters select'); if (!s) return; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'all'); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  // Fix a missing link from the finding.
  await pick('find-skills');
  await shot('m3-missing-link');
  await click('.detail .f-actions .strong');
  await wait(1500);
  await shot('m4-linked-toast');
  // Delete a hand-made skill: confirm dialog, then run.
  await pick('my-notes');
  await click('.detail [aria-haspopup="menu"]');
  await shot('m5a-menu');
  await click('.menu .danger');
  await shot('m5-confirm');
  await click('.dialog .btn.danger');
  await wait(1500);
  await shot('m6-deleted');
  // Undo from the toast.
  await js(`document.querySelector('.toast-btn')?.click()`);
  await wait(1500);
  await shot('m7-undone');
  // Codex plugin: turn off.
  await pick('browser');
  await click('.detail .switch');
  await wait(1500);
  await shot('m8-codex-off');
  // Settings: projects and history.
  await click('.rail-settings');
  await wait(800);
  await click('.settings-nav button', 3); // library and data: project folders, history
  await shot('m9-settings');
  fs.writeFileSync(path.join(outDir, 'done'), 'ok');
  app.quit();
}

/** The install review against a fixture marketplace, then a live skills.sh skill. Never installs. */
async function reviewScenario(
  outDir: string,
  shot: (n: string) => Promise<void>,
  js: Js,
  click: (sel: string, i?: number) => Promise<unknown>,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  await wait(1200);
  await click('.rail-item', 1); // explore, Claude tab
  await wait(1000);
  await shot('r1-explore');
  await js(`[...document.querySelectorAll('.ex-row')].find((r) => r.textContent.includes('pdf-tools'))?.click()`);
  await wait(800);
  await shot('r1b-preview');
  await click('.detail .btn.primary');
  await wait(1500);
  await shot('r2-review');
  await click('.hits button', 1); // jump to the second finding
  await shot('r3-hit');
  await click('.review-files button', 0);
  await shot('r4-skillmd');
  await click('.ack input');
  await js(`(() => { const s = document.querySelector('.review-side select'); if (!s) return; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, s.options[s.options.length - 1].value); s.dispatchEvent(new Event('change', { bubbles: true })); })()`); // project scope
  await wait(800);
  await shot('r5-ack-project');
  await click('.review-foot .btn:not(.primary)');
  await js(`[...document.querySelectorAll('.ex-row')].find((r) => r.textContent.includes('notes'))?.click()`);
  await click('.detail .btn.primary');
  await wait(1200);
  await shot('r5b-remote');
  await click('.review-foot .btn:not(.primary)');
  // A live skills.sh skill.
  await click('[data-tab="skills_sh"]');
  await js(`(() => { const i = document.querySelector('.search input'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, 'pdf'); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await wait(3000);
  await click('.detail .btn.primary');
  await wait(3000);
  await shot('r6-skills-sh');
  await js(`window.api.setSettings({ theme: 'dark' })`);
  await click('.review-foot .btn:not(.primary)');
  await click('.rail-settings');
  await js(`document.querySelectorAll('.settings-modal .segmented')[1].querySelectorAll('button')[1].click()`);
  await js(`document.querySelector('.settings-pane header .icon-btn')?.click()`); // close the settings modal
  await click('.rail-item', 1);
  await click('.segmented button', 0);
  await wait(800);
  await click('.detail .btn.primary');
  await wait(1500);
  await shot('r7-dark');
  await js(`document.querySelectorAll('.segmented')[0]?.click()`);
  fs.writeFileSync(path.join(outDir, 'done'), 'ok');
  app.quit();
}

/**
 * The screenshots in docs/screenshots, for the README. Run it in English against a demo home
 * (SKM_HOME) so no real paths or installs show up.
 */
async function readmeScenario(
  win: BrowserWindow,
  shot: (n: string) => Promise<void>,
  js: Js,
  click: (sel: string, i?: number) => Promise<unknown>,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  const pick = (sel: string, text: string) =>
    js(`[...document.querySelectorAll(${JSON.stringify(sel)})].find((r) => r.textContent.includes(${JSON.stringify(text)}))?.click()`);
  await js(`window.api.setSettings({ language: 'en', theme: 'light' })`);
  win.webContents.reload();
  await wait(2500);
  await pick('.row', 'commit-helper');
  await shot('library');
  await click('.rail-item', 1); // Explore, Claude Code tab
  await wait(1000);
  await pick('.ex-row', 'pdf-tools');
  await shot('explore');
  await click('.detail .btn.primary'); // open the review only; never install
  await wait(1500);
  await click('.hits button', 1); // a finding in setup.sh
  await wait(500);
  await shot('install-review');
  await click('.review-foot .btn:not(.primary)');
  await wait(500);
  await click('.rail-item', 3); // Publish: checks and the GitHub part; never publishes
  await wait(1500);
  await pick('.ex-row', 'release-notes');
  await wait(1500);
  await shot('publish');
  await click('.rail-item', 0);
  await wait(800);
  await click('.bell-wrap .tb-btn'); // notifications
  await wait(600);
  await shot('notifications');
  await click('.bell-wrap .tb-btn');
  await wait(800);
  // Skill Studio: a new skill written by the agent (a capture draft), then improved with AI.
  await click('.rail-item', 2);
  await wait(800);
  const type = (i: number, text: string) =>
    js(`(() => { const el = document.querySelectorAll('.studio-form textarea')[${i}];
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(text)});
      el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await type(0, 'Add an entry to CHANGELOG.md for what the current branch changes, in Keep a Changelog style.');
  await type(1, 'update the changelog\nadd a changelog entry for this fix');
  await click('.studio-form .btn.primary');
  await wait(3500);
  await shot('studio');
  await click('.ai-chips .chip', 0);
  await click('.ai-box .btn.primary');
  await wait(6000);
  await shot('studio-improve');
  // The dark theme below reloads the page, which drops the unsaved draft: nothing is saved.
  await js(`window.api.setSettings({ theme: 'dark' })`);
  win.webContents.reload();
  await wait(2500);
  await click('[data-tab="attention"]'); // Needs a look
  await pick('.row', 'xlsx');
  await shot('library-dark');
  app.quit();
}

/**
 * Updates: the Updates tab, a plugin's update note, and the Settings section. Needs the demo home
 * and a userData/updates.json holding a newer tree hash for anthropics/skills.
 */
async function updatesScenario(
  win: BrowserWindow,
  shot: (n: string) => Promise<void>,
  js: Js,
  click: (sel: string, i?: number) => Promise<unknown>,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  const pick = (sel: string, text: string) =>
    js(`[...document.querySelectorAll(${JSON.stringify(sel)})].find((r) => r.textContent.includes(${JSON.stringify(text)}))?.click()`);
  await js(`window.api.setSettings({ language: 'en', theme: 'light' })`);
  win.webContents.reload();
  await wait(2500);
  await pick('.segmented button', 'Updates');
  await pick('.row', 'commit-helper');
  await shot('u1-updates-plugin');
  await pick('.row', 'xlsx');
  await shot('u2-updates-skill');
  // The bell: everything new in one list; an entry opens its package in the Library.
  await click('.bell-wrap .tb-btn');
  await wait(900);
  await shot('u0-bell');
  await click('.notify .n-item', 2);
  await wait(400);
  await shot('u0-bell-picked');
  await pick('.segmented button', 'Updates');
  // The review before an update. Never press its Update button: it would run the real CLI.
  await pick('.row', 'commit-helper');
  await click('.detail [aria-haspopup="menu"]');
  await wait(200);
  await shot('u4b-more-menu');
  await click('.menu .has-news');
  await wait(1500);
  await shot('u5-review-plugin');
  await pick('.review-files button', 'SKILL.md');
  await wait(600);
  await shot('u6-review-diff');
  await click('.review-head .icon-btn');
  await wait(400);
  await pick('.filters .btn', 'Update all');
  await wait(800);
  await click('.review-foot .btn.quiet', 1); // Skip to the next
  await wait(250);
  await shot('u4-review-loading');
  await wait(6000);
  await shot('u7-review-skill');
  await click('.review-head .icon-btn');
  await wait(400);
  await click('.rail-item[title="Settings"]');
  await wait(800);
  await shot('u3-settings');
  await js(`window.api.setSettings({ language: 'vi', theme: 'dark' })`);
  win.webContents.reload();
  await wait(2500);
  await pick('.segmented button', 'Bản mới');
  await shot('u4-updates-dark-vi');
  app.quit();
}

/**
 * Every dropdown: the scope select (mouse and keyboard), the action menu, the select inside the
 * install review (Escape must close only the list), and dark mode. Needs a demo home whose two
 * projects are listed in userData/settings.json.
 */
async function dropdownScenario(
  win: BrowserWindow,
  shot: (n: string) => Promise<void>,
  js: Js,
  click: (sel: string, i?: number) => Promise<unknown>,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  const key = async (keyCode: string) => {
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    await wait(150);
  };
  const pick = (sel: string, text: string) =>
    js(`[...document.querySelectorAll(${JSON.stringify(sel)})].find((r) => r.textContent.includes(${JSON.stringify(text)}))?.click()`);
  const openSelect = (scope: string) => js(`(() => { const b = document.querySelector(${JSON.stringify(scope + ' .select')}); b?.focus(); b?.click(); })()`);
  await js(`window.api.setSettings({ language: 'en', theme: 'light' })`);
  win.webContents.reload();
  await wait(2500);
  await pick('.row', 'commit-helper');
  await openSelect('.filters');
  await shot('d1-scope-open');
  await key('Down');
  await key('Down');
  await shot('d2-scope-keys');
  await key('Return');
  await shot('d3-scope-chosen');
  await openSelect('.filters');
  await key('Home');
  await key('Return');
  await pick('.row', 'commit-helper');
  await js(`document.querySelector('.detail [aria-haspopup="menu"]')?.click()`);
  await wait(200);
  await key('Down');
  await shot('d4-menu-keys');
  await key('Escape');
  await click('.rail-item', 1);
  await wait(800);
  await pick('.ex-row', 'pdf-tools');
  await click('.detail .btn.primary'); // open the review only; never install
  await wait(1500);
  await openSelect('.field-inline.scope');
  await shot('d5-review-select');
  await key('Escape');
  await shot('d6-review-after-escape');
  await click('.review-foot .btn:not(.primary)');
  await js(`window.api.setSettings({ theme: 'dark' })`);
  win.webContents.reload();
  await wait(2500);
  await pick('.row', 'deploy');
  await openSelect('.filters');
  await key('Down');
  await shot('d7-dark');
  app.quit();
}

/** The Publish page: a clean skill, one with problems, and the review (never the push). */
async function publishScenario(
  shot: (n: string) => Promise<void>,
  js: Js,
  click: (sel: string, i?: number) => Promise<unknown>,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  await wait(1500);
  await click('.rail-item', 3);
  await wait(2500);
  await shot('p1-publish');
  const pick = (name: string) => js(`[...document.querySelectorAll('.ex-row')].find((r) => r.querySelector('.title')?.textContent?.startsWith(${JSON.stringify(name)}))?.click()`);
  await pick('MeetingNotes');
  await wait(1500);
  await shot('p2-problems');
  await pick('release-notes');
  await wait(1500);
  await shot('p3-signed-out');
  await click('.rail-settings');
  await wait(1200);
  await click('.settings-nav button', 1); // agents and accounts: GitHub
  await shot('p4-settings');
  await js(`document.querySelector('.settings-pane header .icon-btn')?.click()`); // close the settings modal
  await click('.rail-item', 3);
  await wait(1200);
  await js(`document.documentElement.className = 't-dark'`);
  await shot('p5-dark');
  if (process.env.SKM_GH_REPOS) {
    // Signed in (stub): open the review. It only previews; the publish button is never pressed.
    await js(`document.documentElement.className = 't-light'`);
    await pick('release-notes');
    await wait(1500);
    await js(`document.querySelector('.btn.primary.wide')?.click()`);
    await wait(2500);
    await shot('p6-review');
  }
  app.quit();
}

/** Edits a skill you made in place (run after the studio scenario, which saves changelog-entry into SKM_HOME). */
async function studioEditScenario(
  shot: (n: string) => Promise<void>,
  js: Js,
  click: (sel: string, i?: number) => Promise<unknown>,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  await wait(1500);
  await js(`[...document.querySelectorAll('.row')].find((r) => r.textContent.includes('changelog-entry'))?.click()`);
  await wait(400);
  await shot('edit-detail');
  await click('.detail-studio .btn');
  await wait(1200);
  await shot('edit-opened');
  // Improve with AI (stubbed in capture): a preset, the proposal with its diff and score, then apply.
  await click('.ai-chips .chip', 0);
  await wait(300);
  await shot('edit-ai-ask');
  await click('.ai-box .btn.primary');
  await wait(1500);
  await shot('edit-ai-working');
  await wait(3500);
  await shot('edit-ai-proposal');
  await click('.ai-actions .btn.primary');
  await wait(800);
  await shot('edit-ai-applied');
  await js(`(() => { const el = document.querySelector('.ce-input');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, el.value + '\\n## Check\\n\\nRun the tests before you write the entry.\\n');
    el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await wait(800);
  await shot('edit-dirty');
  await click('.studio-head .btn.primary');
  await wait(1500);
  await shot('edit-saved');
  await click('.studio-saved .btn');
  await wait(1500);
  await shot('edit-undone');
  await shot('edit-end');
}

async function studioScenario(
  shot: (n: string) => Promise<void>,
  js: Js,
  click: (sel: string, i?: number) => Promise<unknown>,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  await wait(1500);
  await click('.rail-item', 2);
  await wait(800);
  // React listens for input events; set the value the way typing would.
  const type = (i: number, text: string) =>
    js(`(() => { const el = document.querySelectorAll('.studio-form textarea')[${i}];
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(text)});
      el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await type(0, 'Add an entry to CHANGELOG.md for what the current branch changes, in Keep a Changelog style.');
  await type(1, 'update the changelog\nadd a changelog entry for this fix');
  await shot('studio-form');
  await click('.studio-form .btn.primary');
  await wait(300);
  await shot('studio-writing'); // the capture draft takes a moment, to show the wait
  // Leave for another page while it writes, and come back: the request and the wait are still there.
  await click('.rail-item', 0);
  await wait(300);
  await click('.rail-item', 2);
  await wait(200);
  await shot('studio-writing-back');
  await wait(2000);
  // And the draft survives a round trip too.
  await click('.rail-item', 1);
  await wait(300);
  await click('.rail-item', 2);
  await wait(300);
  await shot('studio-draft');
  // The textarea sits on the drawn lines: a selection must cover exactly the words under it.
  await js(`(() => { const el = document.querySelector('.ce-input'); const at = el.value.indexOf('description:'); el.focus(); el.setSelectionRange(at, at + 140); })()`);
  await shot('studio-select');
  await click('.studio-tree button', 1);
  await shot('studio-reference');
  await click('.studio-tree button', 2); // evals/triggers.json, as it will be written
  await shot('studio-triggers-json');
  await click('.studio-side .btn.small'); // edit the test prompts
  await shot('studio-triggers');
  await js(`document.documentElement.className = 't-dark'`);
  await click('.studio-tree button', 0);
  await shot('studio-draft-dark');
  // Save into the fixture home (SKM_HOME), then look at the saved state.
  await click('.studio-head .btn.primary');
  await wait(1200);
  await shot('studio-saved');
  await click('.rail-settings'); // settings: how the Studio reaches a model
  await wait(600);
  await click('.settings-nav button', 2);
  await wait(300);
  await shot('studio-settings-dark');
  for (const [i, name] of [[0, 'general'], [1, 'agents'], [3, 'data']] as const) {
    await click('.settings-nav button', i);
    await wait(400);
    await shot(`settings-${name}-dark`);
  }
  await wait(400);
  await shot('settings-end');
  app.quit();
}

/** Real mouse clicks (not element.click()), to see which focus rings a click leaves behind. */
async function focusScenario(win: BrowserWindow, outDir: string, shot: (n: string) => Promise<void>, js: Js, wait: (ms: number) => Promise<unknown>): Promise<void> {
  const report: string[] = [];
  const mouse = async (selector: string, name: string) => {
    const box = (await js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x + Math.min(r.width / 2, 40)), y: Math.round(r.y + r.height / 2) }; })()`)) as { x: number; y: number } | null;
    if (!box) return void report.push(`${name}: not found`);
    for (const type of ['mouseDown', 'mouseUp'] as const) win.webContents.sendInputEvent({ type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
    await wait(500);
    const seen = await js(`(() => { const el = document.activeElement; if (!el || el === document.body) return 'body'; const s = getComputedStyle(el);
      return el.tagName.toLowerCase() + '.' + [...el.classList].join('.') + ' outline=' + s.outlineStyle + ' ' + s.outlineWidth + ' shadow=' + s.boxShadow + ' focusVisible=' + el.matches(':focus-visible'); })()`);
    report.push(`${name}: ${String(seen)}`);
    await shot(`focus-${name}`);
  };
  await wait(1500);
  await mouse('.row', 'row');
  await mouse('.segmented button:nth-child(2)', 'tab');
  await mouse('.detail .btn', 'detail-btn');
  await mouse('.rail-item:nth-child(3)', 'rail');
  await mouse('.search input', 'search');
  // In the Studio: click into the editor, type, then click buttons around it.
  await js(`document.querySelectorAll('.rail-item')[0]?.click()`);
  await wait(600);
  await js(`[...document.querySelectorAll('.row')].find((r) => r.textContent?.includes('changelog-entry'))?.click()`);
  await wait(400);
  await js(`document.querySelector('.detail-studio .btn')?.click()`);
  await wait(1500);
  await mouse('.ce-input', 'editor');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'End' });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'End' });
  await wait(200);
  await mouse('.ai-input', 'ai-input');
  await mouse('.ai-chips .chip', 'chip-after-typing');
  await mouse('.studio-tree button.nested', 'tree-file');
  fs.writeFileSync(path.join(outDir, 'focus.txt'), report.join('\n') + '\n');
}

/** The Library on its own, for a UI review: each kind of row selected, the row menu, the bell, a search. */
/** Antigravity in the Library: its tab, a linked skills.sh skill, its plugin, its MCP server, and its row in Settings. */
async function antigravityScenario(shot: (n: string) => Promise<void>, js: Js, click: (sel: string, i?: number) => Promise<unknown>, wait: (ms: number) => Promise<unknown>): Promise<void> {
  const pick = (name: string) => js(`[...document.querySelectorAll('.row')].find((r) => r.querySelector('b')?.textContent?.trim() === ${JSON.stringify(name)} || r.textContent?.startsWith(${JSON.stringify(name)}))?.click()`);
  await wait(1500);
  await shot('agy-all');
  await click('[data-agent="antigravity"]');
  for (const name of ['pdf', 'chrome-devtools-plugin', 'agy-customizations', 'firebase']) {
    await pick(name);
    await wait(300);
    await shot(`agy-${name}`);
  }
  // Turning a server off edits the demo home's mcp_config.json; nothing here runs `agy`.
  await click('.detail [role="switch"]');
  await wait(1500);
  await shot('agy-firebase-off');
  await pick('chrome-devtools-plugin');
  await click('.detail .icon-btn');
  await shot('agy-plugin-menu');
  await js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await js(`document.querySelector('.segmented button')?.click()`);
  await pick('find-skills');
  await click('.detail .icon-btn');
  await shot('agy-link-menu');
  await js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  // Explore: Antigravity's Marketplace, a plugin with a downloaded copy, and its install review (never installed).
  await click('.rail-item', 1);
  await wait(800);
  await click('[data-tab="antigravity"]');
  await wait(800);
  await shot('agy-explore');
  await js(`[...document.querySelectorAll('.ex-row')].find((r) => r.textContent?.includes('Chemistry'))?.click()`);
  await wait(600);
  await shot('agy-explore-chemistry');
  await click('.detail .btn.primary');
  await wait(1200);
  await shot('agy-explore-review');
  await click('.review-foot .btn:not(.primary)');
  await js(`[...document.querySelectorAll('.ex-row')].find((r) => r.textContent?.includes('Stripe'))?.click()`);
  await wait(600);
  await shot('agy-explore-stripe');
  await click('.rail-settings');
  await wait(500);
  await js(`[...document.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith('Agent'))?.click()`);
  await wait(300);
  await shot('agy-settings');
  app.quit();
}

/** Other agents' MCP servers, from a demo home with .kiro/settings/mcp.json and .cursor/mcp.json added. Toggles edit the demo file only. */
async function agentsScenario(shot: (n: string) => Promise<void>, js: Js, click: (sel: string, i?: number) => Promise<unknown>, wait: (ms: number) => Promise<unknown>): Promise<void> {
  const pick = (name: string) => js(`[...document.querySelectorAll('.row')].find((r) => r.querySelector('b')?.textContent?.trim() === ${JSON.stringify(name)})?.click()`);
  await wait(1500);
  await click('[data-tab="mcp"]');
  await wait(300);
  await shot('ag-mcp');
  await pick('sqlite');
  await wait(300);
  await shot('ag-kiro-sqlite');
  await click('.detail [role="switch"]');
  await wait(1500);
  await shot('ag-kiro-sqlite-on');
  await pick('playwright');
  await click('.detail .icon-btn');
  await shot('ag-cursor-menu');
  await js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  app.quit();
}

async function libraryScenario(shot: (n: string) => Promise<void>, js: Js, click: (sel: string, i?: number) => Promise<unknown>, wait: (ms: number) => Promise<unknown>): Promise<void> {
  const pick = (name: string) => js(`[...document.querySelectorAll('.row')].find((r) => r.querySelector('b')?.textContent?.trim() === ${JSON.stringify(name)} || r.textContent?.startsWith(${JSON.stringify(name)}))?.click()`);
  await wait(1500);
  for (const name of ['commit-helper', 'browser', 'review-kit', 'aa-tiny', 'xlsx', 'find-skills']) {
    await pick(name);
    await wait(300);
    await shot(`lib-${name}`);
  }
  // MCP servers: their own tab, a remote one, one a project shares, and a Codex one.
  await js(`[...document.querySelectorAll('.segmented button')].find((b) => b.textContent?.includes('MCP'))?.click()`);
  for (const name of ['github', 'postgres', 'context7']) {
    await pick(name);
    await wait(300);
    await shot(`lib-mcp-${name}`);
  }
  await click('.detail .icon-btn');
  await shot('lib-mcp-menu');
  await js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await js(`document.querySelector('.segmented button')?.click()`);
  await pick('commit-helper');
  await click('.detail .icon-btn');
  await shot('lib-menu');
  await js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await click('.bell-wrap button');
  await shot('lib-bell');
  await js(`document.body.click()`);
  await js(`(() => { const el = document.querySelector('.search input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'zzz'); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await shot('lib-search-empty');
  await js(`(() => { const el = document.querySelector('.search input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'skills.sh'); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await shot('lib-search');
}

/** Explore on its own, for a UI review: both marketplace tabs, skills.sh (empty, a search, a pasted repo), a review. Never installs. */
async function exploreScenario(shot: (n: string) => Promise<void>, js: Js, click: (sel: string, i?: number) => Promise<unknown>, wait: (ms: number) => Promise<unknown>): Promise<void> {
  const pick = (text: string) => js(`[...document.querySelectorAll('.ex-row')].find((r) => r.textContent?.includes(${JSON.stringify(text)}))?.click()`);
  const search = (text: string) =>
    js(`(() => { const el = document.querySelector('.search input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(text)}); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await wait(1500);
  await click('.rail-item', 1);
  await wait(1200);
  await shot('ex-claude');
  await pick('commit-helper'); // installed, with a newer version in the marketplace
  await shot('ex-claude-installed');
  await click('.detail-foot .btn'); // to the Library, where it is updated
  await wait(800);
  await shot('ex-to-library');
  await click('.rail-item', 1);
  await wait(600);
  await pick('db-explorer');
  await shot('ex-claude-other');
  await search('zzz');
  await shot('ex-claude-none');
  await search('');
  await click('.segmented button', 1);
  await wait(800);
  await shot('ex-codex');
  await click('[data-tab="skills_sh"]');
  await wait(500);
  await shot('ex-sh-empty');
  await search('pdf');
  await wait(3500);
  await shot('ex-sh-results');
  await js(`document.querySelector('.ex-row')?.click()`);
  await wait(2500);
  await shot('ex-sh-detail');
  await search('anthropics/skills');
  await wait(5000);
  await shot('ex-sh-repo');
  await click('.segmented button', 0);
  await search('');
  await wait(500);
  await pick('pdf-tools');
  await click('.detail .btn.primary'); // the review only
  await wait(1500);
  await shot('ex-review');
  // MCP servers from the registry: the hint, a search, a detail, the install dialog (never installs).
  await js(`document.querySelector('.review-head .icon-btn')?.click()`);
  await wait(300);
  await click('[data-tab="mcp"]');
  await wait(300);
  await shot('ex-mcp-empty');
  await search('filesystem');
  await wait(4000);
  await shot('ex-mcp-results');
  await pick('Filesystem');
  await wait(300);
  await shot('ex-mcp-detail');
  await click('.detail .btn.primary');
  await wait(1500);
  await shot('ex-mcp-install');
  await js(`(() => { const el = document.querySelector('.mcp-form textarea'); if (!el) return; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'C:/work'); el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await wait(2500);
  await shot('ex-mcp-install-filled');
}

/**
 * Nearby devices: opens the Devices page, presses Scan, shoots what this device sees over 20 seconds,
 * then stops and shoots the result. Run two copies with their own SKM_CAPTURE (each its own device id) to see them meet.
 */
async function nearbyScenario(shot: (n: string) => Promise<void>, js: Js, click: (sel: string, i?: number) => Promise<unknown>, wait: (ms: number) => Promise<unknown>): Promise<void> {
  await wait(1500);
  await click('.rail-item', 4); // Devices, above Settings
  await wait(800);
  await shot('nearby-idle');
  await js(`document.querySelector('.scan-btn')?.click()`);
  await wait(1200);
  await shot('nearby-0');
  for (let i = 1; i <= 4; i++) {
    await wait(5000);
    await shot(`nearby-${i}`);
  }
  await js(`document.querySelector('.scan-btn')?.click()`); // Stop: the radar moves left, the device found on the right
  await wait(1200);
  await shot('nearby-done');
  app.quit();
}

/** Every Settings section, in light and dark; then the other small surfaces (bell, menus). */
async function settingsScenario(
  win: BrowserWindow,
  shot: (n: string) => Promise<void>,
  js: Js,
  click: (sel: string, i?: number) => Promise<unknown>,
  wait: (ms: number) => Promise<unknown>,
): Promise<void> {
  const sections = ['general', 'agents', 'studio', 'data'];
  for (const theme of ['light', 'dark']) {
    await js(`window.api.setSettings({ theme: '${theme}' })`);
    win.webContents.reload();
    await wait(2500);
    await click('.rail-settings');
    await wait(800);
    for (let i = 0; i < sections.length; i++) {
      await click('.settings-nav button', i);
      await wait(500);
      await shot(`set-${theme}-${sections[i]}`);
      await js(`document.querySelector('.pane-body')?.scrollTo(0, 99999)`);
      await shot(`set-${theme}-${sections[i]}-end`);
    }
    await js(`document.querySelector('.settings-pane header .icon-btn')?.click()`);
    await wait(300);
    await click('.bell-wrap .tb-btn');
    await wait(900);
    await shot(`bell-${theme}`);
    await click('.bell-wrap .tb-btn');
  }
  await js(`window.api.setSettings({ theme: 'light' })`);
}

/**
 * The README demo: frames of a short walk through the app with a drawn pointer, and frames.json
 * with how long each is shown. scripts/demo-gif.py turns them into docs/demo.gif.
 * Opens reviews only: never installs, updates or publishes.
 */
async function demoScenario(win: BrowserWindow, outDir: string, js: Js, wait: (ms: number) => Promise<unknown>): Promise<void> {
  const dir = path.join(outDir, 'frames');
  fs.mkdirSync(dir, { recursive: true });
  // Each frame keeps the caption of its step: scripts/demo-video.cjs writes it above the window.
  const frames: { file: string; ms: number; caption: string }[] = [];
  let caption = '';
  const say = (text: string) => {
    caption = text;
  };
  const paint = () => js('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  const frame = async (ms: number) => {
    await paint();
    const img = await win.webContents.capturePage();
    const file = `f${String(frames.length).padStart(4, '0')}.png`;
    fs.writeFileSync(path.join(dir, file), img.toPNG());
    frames.push({ file, ms, caption });
  };
  // How long each still is shown: SKM_DEMO_SLOW=1 for the quick README pace, slower by default for posts.
  const SLOW = Number(process.env.SKM_DEMO_SLOW ?? 1.6) || 1;
  const hold = async (ms: number) => {
    await wait(350);
    await frame(Math.round(ms * SLOW));
  };
  // The pointer: a plain arrow drawn over the page, which takes no clicks itself.
  const pointer = `(() => { let c = document.getElementById('demo-pointer'); if (c) return; c = document.createElement('div'); c.id = 'demo-pointer';
    c.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2l14 9-6.2 1.3L14 19l-2.6 1.2-3.2-6.7L3 17z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg><i></i>';
    c.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;pointer-events:none;width:22px;height:22px';
    const st = document.createElement('style'); st.textContent = '#demo-pointer i{position:absolute;left:-9px;top:-9px;width:22px;height:22px;border-radius:50%;background:rgba(37,99,235,.35);transform:scale(0);opacity:0}#demo-pointer.down i{transform:scale(1);opacity:1}';
    document.head.appendChild(st); document.body.appendChild(c); })()`;
  let at = { x: 680, y: 460 };
  const place = (x: number, y: number) => js(`(() => { const c = document.getElementById('demo-pointer'); c.style.transform = 'translate(${x}px, ${y}px)'; })()`);
  /** Moves the pointer to the element the expression finds, then clicks it. */
  const go = async (find: string, opts: { click?: boolean; after?: number } = {}) => {
    await js(pointer);
    const r = (await js(`(() => { const el = ${find}; if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const b = el.getBoundingClientRect(); return { x: b.left + Math.min(b.width / 2, 60), y: b.top + b.height / 2 }; })()`)) as { x: number; y: number } | null;
    if (!r) throw new Error(`demo: nothing found for ${find}`);
    const steps = Math.round(9 * SLOW);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      await place(at.x + (r.x - at.x) * e, at.y + (r.y - at.y) * e);
      await frame(40);
    }
    at = r;
    if (opts.click === false) return;
    await js(`document.getElementById('demo-pointer').classList.add('down')`);
    await frame(Math.round(160 * SLOW));
    await js(`(() => { const el = ${find}; el.click(); document.getElementById('demo-pointer').classList.remove('down'); })()`);
    await wait(opts.after ?? 500);
  };
  const byText = (sel: string, text: string) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((r) => r.textContent.includes(${JSON.stringify(text)}))`;
  const nth = (sel: string, i = 0) => `document.querySelectorAll(${JSON.stringify(sel)})[${i}]`;
  const type = async (i: number, text: string, sel = '.studio-form textarea') => {
    const words = text.split(' ');
    for (let n = 3; n < words.length + 3; n += 3) {
      const part = words.slice(0, n).join(' ');
      await js(`(() => { const el = document.querySelectorAll(${JSON.stringify(sel)})[${i}];
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, ${JSON.stringify(text)}.slice(0, ${part.length}));
        el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await frame(Math.round(70 * SLOW));
    }
  };

  await js(`window.api.setSettings({ language: 'en', theme: 'light' })`);
  win.webContents.reload();
  await wait(2500);
  // SKM_DEMO_ZOOM=1.3 with a matching SKM_SIZE: larger, still sharp UI for a video watched small.
  const zoom = Number(process.env.SKM_DEMO_ZOOM ?? 1) || 1;
  win.webContents.setZoomFactor(zoom);
  await wait(500);
  // The window's own buttons are drawn by the system, so a page capture has none: draw them as each
  // system does. SKM_DEMO_LOOK=mac shows the macOS layout with its traffic lights instead.
  if (process.env.SKM_DEMO_LOOK === 'mac') {
    await js(`(() => { document.body.classList.replace('p-win', 'p-mac'); const st = document.createElement('style'); st.textContent = '.rail-top .tb-btn{display:none}#demo-lights{position:fixed;left:16px;top:14px;z-index:99998;display:flex;gap:8px;pointer-events:none}#demo-lights i{width:12px;height:12px;border-radius:50%;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.18)}';
      document.head.appendChild(st); const l = document.createElement('div'); l.id = 'demo-lights';
      l.innerHTML = '<i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i>'; document.body.appendChild(l); })()`);
  } else {
    // Windows 11 caption buttons in the title bar overlay (3 x 46 px, 40 px high), under any scrim as the real ones are tinted.
    // The system draws them at their own size, whatever the page zoom.
    await js(`(() => { const st = document.createElement('style'); st.textContent = '#demo-caption{position:fixed;top:0;right:0;height:${40 / zoom}px;display:flex;z-index:16;pointer-events:none;color:#1d1d1f}#demo-caption i{width:${46 / zoom}px;display:grid;place-items:center;font:normal ${10 / zoom}px "Segoe Fluent Icons","Segoe MDL2 Assets";font-style:normal}';
      document.head.appendChild(st); const c = document.createElement('div'); c.id = 'demo-caption';
      c.innerHTML = '<i>&#xE921;</i><i>&#xE922;</i><i>&#xE8BB;</i>'; document.body.appendChild(c); })()`);
  }
  await js(pointer);
  await place(at.x, at.y);
  say('Skills, plugins and MCP servers, in one place');
  await hold(2200);
  // Library: a plugin with a newer version.
  await go(byText('.row', 'commit-helper'));
  await hold(2200);
  // A skill Claude Code cannot see.
  say('Spots skills an agent cannot see');
  await go(byText('.row', 'xlsx'));
  await hold(2200);
  // MCP servers from Claude Code and Codex config: one for the user, one a project shares.
  say('Every MCP server, from Claude Code and Codex');
  await go(byText('.segmented button', 'MCP'), { after: 600 });
  await go(byText('.row', 'github'));
  await hold(1800);
  await go(byText('.row', 'postgres'));
  await hold(2200);
  await go(nth('.segmented button', 0), { after: 400 });
  // Explore, and the review before installing (opened, never confirmed).
  say('Browse marketplaces and skills.sh');
  await go(nth('.rail-item', 1), { after: 1000 });
  await go(byText('.ex-row', 'pdf-tools'));
  await hold(1600);
  say('Review every file before you install');
  await go(nth('.detail .btn.primary'), { after: 1500 });
  await hold(1200);
  say('Risky lines are flagged, each linked to its line');
  await go(nth('.hits button', 1));
  await hold(3200);
  await go(nth('.review-foot .btn:not(.primary)'));
  // MCP servers from the official registry: a search, the install form (closed, never installed).
  say('Install MCP servers from the official registry');
  await go(nth('[data-tab="mcp"]', 0), { after: 500 });
  await go(byText('.chips .chip', 'filesystem'), { after: 4500 });
  await hold(1600);
  await go(byText('.ex-row', 'filesystem'), { after: 400 });
  await hold(1600);
  say('Fill in the settings, see the exact command first');
  await go(nth('.detail .btn.primary'), { after: 1500 });
  await hold(900);
  await go(nth('.mcp-form textarea'), { after: 200 });
  await type(0, 'C:/Users/sam/work', '.mcp-form textarea');
  await wait(2000);
  await hold(3400);
  await go(nth('.review-head .icon-btn'), { after: 400 });
  // Skill Studio: describe a skill, the agent writes it (a capture draft here).
  say('Write a new skill with the agent you already have');
  await go(nth('.rail-item', 2), { after: 800 });
  await go(nth('.studio-form textarea', 0), { after: 200 });
  await type(0, 'Add an entry to CHANGELOG.md for what the current branch changes, in Keep a Changelog style.');
  await go(nth('.studio-form textarea', 1), { after: 200 });
  await type(1, 'update the changelog for this branch');
  await go(nth('.studio-form .btn.primary'), { after: 400 });
  await hold(900);
  await wait(2500);
  await hold(3200);
  // Publish: the checks before a skill goes to GitHub (never published).
  say('Publish your skills to GitHub');
  await go(nth('.rail-item', 3), { after: 1500 });
  await go(byText('.ex-row', 'release-notes'), { after: 1500 });
  await hold(3000);
  // Back to the Library.
  await go(nth('.rail-item', 0), { after: 800 });
  await hold(1500);
  fs.writeFileSync(path.join(outDir, 'frames.json'), JSON.stringify(frames));
  app.quit();
}
