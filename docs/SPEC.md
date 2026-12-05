# Rigbox — Spec v0.7

A desktop app that manages, in one place, the skills and plugins of Claude Code and other CLI agents (through the skills.sh standard), with an AI assistant to create and improve your own skills, and to publish them.

Status: draft · 2026-12-04

> **Current scope: personal use, one person, running entirely on the machine.** Only M1–M5 are built (section 11).
> The server, multi-machine sync and teams (sections 8, 9, M6–M10) are **a design for the future, not built yet**. They are in the spec only so that v1 does not make choices that are hard to change later. What v1 must follow for that reason is gathered in section 8.7.
>
> **Decisions settled for phase 1:**
> - Agents: **Claude Code and Codex**. Other agents are added later through adapters (4.1), without changing the data model.
> - AI: uses **the user's own Claude API key**.
> - Public publishing: to the **user's personal GitHub account**.
> - Interface: **Vietnamese and English**, switchable in Settings.

---

## 1. Goals

1. **See everything**: one screen lists every skill and plugin on the machine, whether it came from a Claude marketplace, skills.sh, a Git repo or was written by hand.
2. **Know where it came from**: each item knows its source, its version or commit, whether it is on or off, and which agents use it.
3. **Spot the mess**: duplicates, broken symlinks, outdated copies, weak descriptions that keep an agent from triggering a skill correctly.
4. **Install, remove and update safely**: always preview scripts, hooks and MCP servers before installing.
5. **Create and improve skills with AI**: write a new skill from a description, improve your own skills (description, structure, instructions), and measure before and after with trigger tests instead of trusting a feeling.
6. **Publish**: package your own skills and plugins as a skills.sh repo, a Claude marketplace, or upload them to a private server for a team.
7. *(Future)* **Sync and share**: the same set of skills on every machine of one person, and reviewed sharing for a whole team, through a private server (sections 8, 9).

### Out of scope (v1)

- Anything that needs a server: accounts, sync, teams, artifacts (sections 8, 9). v1 has no network code except: calling the Claude API, calling the CLIs that install packages, and reading source catalogs.
- Publishing to a team server (6.5).
- Managing claude.ai skills and plugins (web and chat apps): they live on the server side. The app only **shows a read-only view** of the copy synced to the machine (section 2.4) and can **export a .zip** for manual upload.
- Self-hosting a private marketplace or registry.
- Editing skill content like an IDE (it only opens an external editor).

---

## 2. What is on the machine (observed)

This is the basis for the Scanner. Paths use `~` = `%USERPROFILE%`.

### 2.1 Claude Code plugins — `~/.claude/plugins/`

| File / folder | Content |
|---|---|
| `installed_plugins.json` | `{ version: 2, plugins: { "<name>@<marketplace>": [ { scope, installPath, version, installedAt, lastUpdated } ] } }`. A plugin can have several records (different scopes). |
| `known_marketplaces.json` | `{ "<marketplace>": { source: { source: "github", repo }, installLocation, lastUpdated } }` |
| `marketplaces/<name>/` | Clone of the marketplace repo, with `.claude-plugin/marketplace.json` (`name`, `owner`, `plugins[]: { name, source, description }`). |
| `cache/<marketplace>/<plugin>/<version>/` | The actual install. Has `.claude-plugin/plugin.json` (`name`, `version`, `description`, `author`), the folders `skills/`, `agents/`, `commands/`, `hooks/`, a `.mcp.json` file and so on; an `.in_use` file marks it as in use. |

On/off state lives in `~/.claude/settings.json` → `enabledPlugins: { "<name>@<marketplace>": bool }`, plus `extraKnownMarketplaces`. A project can override it in `<project>/.claude/settings.json` and `settings.local.json`.

### 2.2 skills.sh skills — `~/.agents/`

- `~/.agents/skills/<name>/SKILL.md` is the **canonical copy**.
- `~/.claude/skills/<name>` (and the matching folder of other agents) is a **symlink** to the canonical copy.
- `~/.agents/.skill-lock.json`: `{ skills: { "<name>": { source, sourceType, sourceUrl, skillPath, commit, skillFolderHash, pluginName?, installedAt, updatedAt } }, lastSelectedAgents: [...] }`.

→ The lock file gives the exact source and commit, so "check for updates" = compare `commit` with the repo's HEAD.

### 2.3 Hand-made and project skills

- `~/.claude/skills/<name>/SKILL.md` as a real folder (not a symlink) → a skill written or installed by hand.
- `<project>/.claude/skills/`, `<project>/.agents/skills/` and so on → project-level skills.

### 2.4 Skills synced from claude.ai — `~/.claude/skills/synced/<uuid>/`

Each subfolder is a skill with a `SKILL.md`. Managed by the system, **read-only**: never edited or deleted.

### 2.5 Codex — `~/.codex/`

Observed with codex-cli 0.160.0:

| File / folder | Content |
|---|---|
| `config.toml` | **TOML**, not JSON. Marketplaces: `[marketplaces.<name>]` with `source_type`, `source`. Plugins: `[plugins."<name>@<marketplace>"]` with `enabled = true/false`. The same file also holds other Codex settings (appearance, MCP servers, project list). |
| `plugins/cache/<marketplace>/<plugin>/<version>/` | The actual install. The manifest is `.codex-plugin/plugin.json` (`name`, `version`, `hooks`…), with `skills/`, `scripts/`. |
| `skills/.system/` | Skills bundled with Codex (for example `skill-creator`, `imagegen`). **Read-only**. |

CLI: `codex plugin add | list | remove | marketplace`. **There is no command to turn a plugin on or off.**

**Confirmed in M1**: Codex reads `~/.agents/skills/` directly (the skills.sh canonical copies; the Codex binary contains the string `.agents/skills`), with no symlink needed. The Scanner treats every skill there as visible to Codex; Claude Code sees it only when there is a link in `~/.claude/skills/`. Hand-made skills for Codex alone live in `~/.codex/skills/<name>`, bundled skills in `~/.codex/skills/.system/` (read-only).

Codex and Claude Code both have "plugins", but **in different formats** (`.codex-plugin/` and `.claude-plugin/`). One plugin cannot serve both; a skill (`SKILL.md`) can.

### 2.6 A duplicate seen in practice

`taste-skill` was installed **twice**: once as the plugin `taste-skill@taste-skill`, once through skills.sh as `design-taste-frontend`. As a result Claude Code sees two nearly identical skills (`design-taste-frontend` and `taste-skill:design-taste-frontend`). This is the first test case for duplicate detection.

---

## 3. Concepts and data model

Designed from the start to run on several machines later (section 8), even though v1 has only one.

### 3.1 Four kinds of data

| Kind | Stored in | Synced between machines | If lost |
|---|---|---|---|
| **A. Index** (derived from the file system) | `%APPDATA%/Rigbox/index.db` | No | Delete it and rescan to get it back. |
| **B. State** (what the user wants) | `%APPDATA%/Rigbox/state/` (JSON) | **Yes** | The desired setup is lost and has to be declared again. |
| **C. Your own content** | Local folder, your own Git repo, or an artifact on the server (8.5) | Yes, through the server or Git | Like losing code. |
| **D. Per machine** | `%APPDATA%/Rigbox/device.json` + `safeStorage` | **Never** | Enter it again on that machine. |

Rule: **files on disk are the truth about what is there (A); State is the truth about what the user wants (B)**. The app compares the two to know what to do.

### 3.2 Identifiers

Never use auto-increment IDs or paths to identify anything that can be synced.

- **`package_key`**: `<kind>:<source_kind>:<locator>:<name>`, lower-cased. Examples:
  - `skill:github:leonxlnx/taste-skill:design-taste-frontend`
  - `plugin:claude_marketplace:anreo:aw`
  - `skill:local:~/.claude/skills:my-skill` (a hand-made skill with no repo: it cannot be synced until a repo is attached)
- **`project_key`**: the normalised URL of the `origin` git remote (no `.git`, `https` and `ssh` reduced to one form). A project with no remote uses `local:<uuid>` and is not synced. The mapping `project_key → path on this machine` is kind D.
- **`device_id`**: a UUID made on first run, with a name the user chooses (for example "Home PC", "Laptop").
- **`user_id`**: `Account.id`, issued by the server (UUID). Before signing in the app uses `local` and reassigns it on first sign-in.
- **`team_id`**: `Team.id`, issued by the server (UUID).
- **State record IDs**: UUIDv7 (time-ordered, made offline without collisions).
- Paths in State are always `~/…` or relative to the project, **never** `C:\Users\…`.

### 3.3 Index (kind A, SQLite)

```
Agent          name (PK: "claude-code", "codex"…), skills_dir_global,
               skills_dir_project_pattern, detected

Source         source_key (PK), kind (claude_marketplace | skills_sh | git | local | claude_ai_synced),
               locator, display_name, last_fetched_at

Package        package_key + scope + project_key (PK), kind (plugin | skill), name,
               source_key, version, commit, content_hash, install_path, canonical_path,
               enabled, installed_at, updated_at,
               latest_version?, latest_commit?      -- filled in by the update check

Component      package_key, kind (skill | agent | command | hook | mcp_server | lsp),
               name, rel_path, description, frontmatter_json

SkillLink      component ref, agent, link_path, target_path,
               status (ok | broken | not_symlink)

Finding        fingerprint (PK: hash of kind + target + key details), target_key,
               kind (duplicate | broken_link | outdated | weak_description |
                     risky_script | risky_hook | network_call | mcp_command),
               severity (info | warn | high), detail_json, source (rule | ai), created_at


AiResult       id, package_key, kind (draft | optimize_pass | trigger_eval | security_review),
               input_hash, model, output_json, created_at    -- cache, avoids repeat calls
```

The Index has a `schema_version` table. When the schema changes, numbered migrations run (`migrations/0001_init.sql`, `0002_…`). Since the Index is only a cache, if a migration fails it **may be deleted and rebuilt by rescanning**.

### 3.4 State (kind B, JSON)

Stored as **one file per record** (`state/packages/<hash(package_key)>.json`, `state/devices/<device_id>.json`…). Reasons: each record is written atomically (write a temp file, then rename), it is easy to read when debugging, and it maps 1:1 to a `Record` on the server (9.6).

```jsonc
// state/packages/<hash>.json — DesiredPackage
{
  "schemaVersion": 1,
  "id": "0193…",                       // UUIDv7
  "packageKey": "skill:github:leonxlnx/taste-skill:design-taste-frontend",
  "layer": "user",                     // "team:<team_id>" | "user" | "device" — see section 9
  "policy": null,                      // team layer only: "required" | "recommended" | "blocked"
  "source": { "kind": "github", "locator": "Leonxlnx/taste-skill", "path": "skills/taste-skill" },
  "pin": { "commit": "f6b7657…" },     // or { "version": "1.2.0" } or null = always latest
  "status": "present",                 // "absent" = tombstone: remove on every machine
  "scope": "user",                     // or { "project": "<project_key>" }
  "agents": ["claude-code", "codex"],
  "enabled": true,
  "devices": { "mode": "all" },        // or { "mode": "only" | "except", "ids": [...] }
  "approvedHashes": ["90f92ba7…"],     // content_hash values that passed Install preview
  "note": "",
  "updatedAt": "2026-12-04T15:00:00Z",
  "updatedBy": { "device": "<device_id>", "user": "<user_id>" }
}
```

Other State records:
- **Device**: `id`, `name`, `os`, `lastSeenAt`, `appVersion`.
- **Dismissal**: `findingFingerprint`, `reason`, `updatedAt`, `updatedBy` (a warning dismissed on one machine does not come back on another).
- **SharedSettings**: default AI model, list of agents to manage, update-check frequency.

State migration: every file has a `schemaVersion`. The app has functions `migrate_v1_to_v2`… that run on read. **If a file has a newer `schemaVersion` than this app understands** (another machine upgraded the app), the app treats that record as read-only and asks the user to update the app; it never overwrites it.

### 3.5 Managed and observed

- **Observed**: a package in the Index but not in State (installed outside the app). The app shows it normally, with an "Add to profile" button.
- **Managed**: in State. The app compares and proposes installs, removals and updates to match.

This way users can keep installing with `npx skills` or `claude plugin` as before; the app does not require everything to go through it.

---

## 4. Architecture

```
┌────────────── Renderer (React + TS, sandboxed) ──────────┐
│ Library · Discover · Projects · Studio · Publish          │
└──────────────▲──────────────────────────────┬────────────┘
               │ preload: contextBridge, typed IPC         │
┌──────────────┴───────── Main process (Node + TS) ─▼──────┐
│ Scanner ─► Index (SQLite + FTS5) ◄─ Watcher (chokidar)    │
│ Adapters: ClaudePlugins · SkillsSh · Git · Local · Synced │
│ Installer (transaction + backup) · SecurityScanner        │
│ AI client (Claude API) · Publisher (git + gh)             │
│ StateStore (local cache + outbox) · SyncClient            │
└──────────────────────────────┬────────────────────────────┘
                               │ HTTPS (REST + SSE), from M6
┌──────────────────────────────▼────────────────────────────┐
│ Private server (sections 8, 9): Auth · Records ·           │
│ Proposals · Artifacts · Audit · Compliance                 │
└───────────────────────────────────────────────────────────┘
```

All logic runs in the **main process**. The renderer has no Node access: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, and it can only call the fixed list of functions the preload exposes through `contextBridge`. Every IPC argument is validated (zod) in main before it touches the file system. Reason: the app reads and shows content from outside packages (README, SKILL.md), so the renderer must be treated as possibly carrying injected content.

### 4.1 Adapters

Each source is an adapter with the same interface, so a format change is fixed in one place:

```ts
interface SourceAdapter {
  readonly kind: SourceKind;
  scanInstalled(ctx: ScanCtx): Promise<Package[]>;
  listAvailable(src: Source): Promise<RemotePackage[]>;                 // catalog
  fetch(pkg: RemotePackage, into: string): Promise<FetchedPackage>;    // download to staging, not installed yet
  install(fetched: FetchedPackage, opts: InstallOpts): Promise<Package>;
  uninstall(pkg: Package): Promise<void>;
  checkUpdate(pkg: Package): Promise<UpdateInfo | null>;
}
```

External CLIs are called with `execFile`/`spawn` and an argument array, **never** `exec` or `shell: true` with a joined string, because package names and URLs come from outside sources.

| Adapter | Reads | Writes |
|---|---|---|
| ClaudePlugins | 2.1 | Calls `claude plugin install / uninstall / enable / disable / update` and `claude plugin marketplace …` (confirmed to exist). Never writes the JSON files itself. |
| CodexPlugins | 2.5 | `codex plugin add / remove` and `codex plugin marketplace …`. There is no CLI command to turn plugins on or off: change exactly one `enabled` key in `config.toml` with a TOML library that **keeps formatting and comments**, back up first, and leave the rest of the file alone. |
| CodexSystem | 2.5 `skills/.system` | Never writes. |
| SkillsSh | 2.2 | Calls `npx skills add/remove/update`. Never edits `.skill-lock.json` itself. |
| Git | any repo with `SKILL.md` or `.claude-plugin/` | Clones into staging, then hands off to SkillsSh or ClaudePlugins to install. |
| Local | 2.3 | Creates and deletes folders and symlinks. |
| ClaudeAiSynced | 2.4 | Never writes. "Export .zip" only. |

**Principle**: when there is an official CLI, call it; never reimplement install logic. The app is a management layer on top, not a third package manager.

### 4.2 Scanner and Watcher

- Full scan when the app opens and on Refresh; the Watcher (`chokidar`) watches the folders in section 2 (including `~/.claude/`, `~/.codex/`, `~/.agents/`), debounces 500 ms, then rescans what changed.
- On Windows a link can be a real symlink or a junction: use `fs.lstat` + `fs.readlink` and handle both; a broken link → `SkillLink.status = broken`.
- `SKILL.md` frontmatter is parsed with `yaml`; a parse error never breaks the whole scan, it only creates a Finding.

### 4.3 Detection rules (no AI)

| Rule | How it is detected |
|---|---|
| Same name | Same skill `name` after removing the plugin prefix. |
| Same content | Same `skillFolderHash`/folder hash, or same source repo (`sourceUrl` ≈ marketplace `repo`), as in example 2.6. |
| Broken link | A symlink pointing to a path that does not exist. |
| Orphan plugin | In `installed_plugins.json` but `installPath` is missing, or the other way round. |
| Outdated | `commit`/`version` differs from the source's latest. |
| Weak description | Empty, under 40 characters, missing "when to use", or over 1024 characters. |

---

## 5. Screens

1. **Library** (main screen): a table of every Package/Component. Filter by source, kind, agent, scope, state (on, off, has warnings). Columns: name, source (badge), version/commit, agents using it, warnings. Actions: turn on/off, update, remove, open folder, open in editor.
2. **Package detail**: frontmatter, README, file tree, child Components, Findings, install/update history, an "AI review" button.
3. **Discover**: search the sources (known marketplaces, skills.sh, a pasted repo URL). Results show "installed / has a duplicate".
4. **Install preview** (modal, required before every install or update): list of files, scripts, hooks, MCP servers, network commands; AI risk summary; choose scope and agents; Install button.
5. **Projects**: the projects added; for each, its project-level skills and overriding settings.
6. **Studio** (6.4): create a new skill, run improvement passes, view a per-hunk diff with reasons, trigger-test scores before and after, version history. A "Fork to my skills" button on Package detail.
7. **Publish**: choose one of your own skills or plugins → check → preview the generated repo → push.
8. **Sync plan** (from M6): the install/remove/update plan produced after a sync (8.6), reviewed item by item or as a group.
9. **Team** (from M8): members and roles, the team layer (required / recommended / blocked), **Proposals** to create and review changes, audit log, compliance report if enabled.
10. **Account and Devices**: sign in to the server, list of machines, revoke a lost machine.
11. **Settings** (in the style of macOS System Settings): language (vi/en) and appearance (light by default, dark, follow system) live here, with no buttons for them on other screens; API key (encrypted with Electron `safeStorage`, which is DPAPI on Windows), model, agents to manage, project folders, watcher on/off.

---

## 6. Main flows

### 6.1 Install

1. Choose a package in Discover or paste a URL.
2. `adapter.fetch` → download to a temporary staging folder, **without touching** any agent folder.
3. The SecurityScanner runs static rules (section 7) + an optional AI review → Install preview screen.
4. The user confirms → `adapter.install`.
5. Rescan and run the duplicate rules; if the install just created a duplicate, say so right away.

Every write: backs up the JSON files it changes into `%APPDATA%/Rigbox/backups/<timestamp>/`, writes a log entry, and offers Undo for the last action.

### 6.2 Update

`check_update` runs in the background (every 24 h by default, or by hand). Updates also go through Install preview, with a **diff** between the old and new versions that highlights changes to scripts and hooks.

### 6.3 Merging duplicates

For a group of duplicates: show a comparison (source, version, content differences) and suggest which one to keep. Applying = removing or turning off the others through their adapters.

### 6.4 Skill Studio: create and improve skills with AI

The AI here is **a skill-writing assistant**; it does not analyse a codebase. Its input is the skill you are writing.

**What it may edit**: only skills you own (source `local`). To improve a skill from an outside source, click **"Fork to my skills"**: the app copies it into your skills folder, renames it if the name is taken, and records `forkedFrom` (source + original commit) so it can still be compared with the original when that updates.

#### 6.4.1 Create a new skill

1. You enter: what the skill is for, a few example prompts you would type to the agent, and (optionally) documents or sample files.
2. The AI produces a draft that follows the standard: `SKILL.md` (frontmatter `name`, `description` + the instructions), and suggests splitting out `references/`, `scripts/`, `assets/` if needed.
3. The app shows the draft in an editor and validates the frontmatter; you edit it and save it to `~/.claude/skills/<name>/` (or `~/.agents/skills/` + a symlink when managing several agents).
4. A trigger-test set (6.4.3) is generated with it from the start.

#### 6.4.2 Improve an existing skill

Split into **independent passes**; you choose which to run:

| Pass | What the AI looks at | What it suggests |
|---|---|---|
| **Description / triggering** | The `description` against the skill's content **and against the descriptions of the other installed skills** (from the Index) | Say clearly what it does and when to use it, add phrases users actually type, remove overlap with other skills so the agent does not pick the wrong one. |
| **Structure** | Length of `SKILL.md` (for Claude Code, the real token count from `claude plugin details`), how files are split | Keep `SKILL.md` short, move detail into `references/` so the agent reads it only when needed. |
| **Instructions** | The body of `SKILL.md` | Vague, contradictory or repeated passages; instructions that cannot be checked; missing concrete examples; step order. |
| **Bundled scripts** | Files in `scripts/` | Obvious bugs, missing dependencies, risks (reusing the SecurityScanner). |

Each pass produces a **per-hunk diff**, each hunk with a reason. You accept or drop each hunk. The app **never overwrites** a skill on its own.

Sent to the model: the content of the skill being edited, and **only the `name` + `description`** of the other installed skills. No project code, no files outside the skill folder.

#### 6.4.3 Verification: don't trust "the AI says it's better"

Every improvement is measured before and after:

- **Trigger test** (cheap, runs by default):
  - The AI generates a set of sample prompts: about 10 that **should** trigger the skill and 10 that **should not**, including some close to other installed skills.
  - Simulate skill selection: give the model the `name` + `description` list of every installed skill plus one sample prompt, and ask which skill it would use.
  - Measure the rate of correct picks, wrong picks of another skill, and misses. Show the before and after scores next to the diff.
  - The test set is stored next to the skill (`evals/triggers.json`); you can edit and add prompts, and it reruns on every change.
  - Note: this is a **simulation**, not exactly how the real Claude Code picks skills. Treat it as a relative signal between two versions.
- **Output test** (more expensive, optional): run a few sample tasks with and without the skill, and have the model grade them against criteria you write. Claude Code ships `claude plugin eval` (runs an `evals/` case set against a plugin or skill, with a no-plugin baseline, and grades the results). The app should **generate cases in that format and call this command** instead of writing its own eval runner, so the measurement happens on the real agent. This command runs the plugin on the machine with the user's permissions, so it is only for your own skills. Codex has no equivalent yet: for Codex there is only the simulated trigger test.

#### 6.4.4 Version history

- Each time a change is applied, the app saves a snapshot to `%APPDATA%/Rigbox/history/<package_key>/<timestamp>/`, with the trigger-test score at that moment.
- A **Compare** button between any two versions, and **Restore**.
- If the skill folder is a Git repo, the app suggests a commit after each apply instead of committing itself.

#### 6.4.5 Model and cost

The model is configurable: by default the latest Sonnet for creating and improving, Haiku for trigger tests (many small calls). Show a token estimate before each pass. Use prompt caching for the repeated parts (the skill content, the description list).

AI is also used elsewhere: **security review** in Install preview (6.1), summarising the risks of scripts, hooks and MCP servers in plain language.

### 6.5 Publish

**To skills.sh** (a single skill):
1. Validate: `SKILL.md` has a `name` (kebab-case, matching the folder name) and a `description`; no secret files (`.env`, keys…); a reasonable size.
2. Generate the repo `skills/<name>/SKILL.md` + a README with the command `npx skills add <owner>/<repo>`.
3. Create the repo on the **user's personal GitHub account** with `gh repo create` (or push to an existing repo), commit, push. Always ask for confirmation before pushing.

**To a Claude marketplace** (a plugin):
1. Generate or check `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`.
2. Validate the marketplace name: block names reserved by Anthropic (a configurable list, for example `claude-plugins-official`, `agent-skills`).
3. Run `claude plugin validate`, then push as above.

**To a team server** (from M9): validate as above → package as `.tar.gz` → upload as an artifact (8.5) → automatically create a Proposal to add it to the team layer. No public repo needed.

**To claude.ai**: export a `.zip` in the upload format only.

---

## 7. Security

This is the most important part, because skills can carry scripts and plugins can carry hooks and MCP servers that run commands on the machine.

- **Never run code** from a package while scanning, previewing or publishing. Only read files.
- Static rules flag: executable files (`.sh .ps1 .bat .cmd .py .js` …), `hooks/hooks.json` and the commands in it, `.mcp.json` (command + args), the strings `curl`, `wget`, `Invoke-WebRequest`, `iwr`, `rm -rf`, `Remove-Item -Recurse`, long base64, unfamiliar URLs, access to `~/.ssh`, `.env`, credentials.
- The AI review is only **a second opinion**: it does not replace the static rules, and it is never enough on its own to allow an install. Package content sent to the model is marked as untrusted data.
- The API key is encrypted with `safeStorage`, never written in plain text to a config file or log, and never sent to the renderer.
- The renderer is sandboxed (section 4); README/SKILL.md are shown through a sanitising markdown renderer that blocks scripts and `file://` links.
- Write directly into `~/.claude` only when there is no CLI, and always back up first.

---

## 8. Server and sync

Sync between one person's machines **and** sharing with a team both go through **one private server** (self-hosted). GitHub is not used to store profiles. GitHub, skills.sh and marketplaces stay **package sources** only.

The desktop app still works fully when signed out or offline: everything in M1–M5 is local, and the server only adds sync and teams.

### 8.1 What goes to the server

| Goes to the server | Never goes to the server |
|---|---|
| State (kind B): records in the `user` and `team` layers | Index (kind A) |
| Device list (name, OS, app version) | Claude API key, personal tokens |
| Artifacts of your own or mirrored skills and plugins (8.5) | Paths on the machine, local project names and paths |
| Team proposals, reviews and audit log | Project code |
| Compliance reports, **only when the user turns them on** (9.4) | The `device` layer (stays on the machine) |

### 8.2 Client-side StateStore

All State reads and writes go through one interface, so the desktop app does not depend on how the server works:

```ts
interface StateStore {
  list<T extends StateRecord>(layer: Layer, kind: RecordKind): Promise<T[]>;
  put(record: StateRecord): Promise<void>;        // sets updatedAt, updatedBy
  remove(layer: Layer, kind: RecordKind, id: string): Promise<void>; // tombstone
  sync(): Promise<SyncResult>;
  onRemoteChange(cb: (changed: StateRecord[]) => void): Unsubscribe;
}
```

| Implementation | When | How it works |
|---|---|---|
| `LocalFileStateStore` | v1, and when signed out | Writes JSON into `state/` (3.4). |
| `ServerStateStore` | From M6 | Wraps `LocalFileStateStore` as an offline cache + a queue of unsent changes (outbox). When online it pushes the outbox, pulls new changes and listens for realtime events. |

Offline-first: the app always reads from the local cache. Changes made offline wait in the outbox and are sent when the network is back.

### 8.3 Sync protocol

- The server gives every change an increasing **`revision`** per scope (`user:<id>` or `team:<id>`). The client remembers the last `revision` it saw.
- `GET /v1/scopes/:scope/changes?since=<revision>` returns the changed records (tombstones included).
- `PUT /v1/scopes/:scope/records/:id` with a `baseRevision`. If another machine changed the record after `baseRevision`, the server returns `409` with the current version.
- Realtime: one SSE connection `GET /v1/events` announces "scope X has a new revision". The client then calls `changes`. If the connection drops, it falls back to polling every few minutes.

### 8.4 Conflicts

- **`user` layer**: resolved automatically per record. On `409` the client compares `updatedAt`, the newer one wins, and it resends. The user is not asked, since all the machines belong to the same person.
- **`team` layer**: no conflicts of this kind, because clients **never write directly** to the team layer. Every change goes through a Proposal (9.2) and the server applies them in order.
- Removal is a tombstone (`status: "absent"`), kept for 90 days before cleanup.

### 8.5 Artifacts

The server can store package **content**, not only metadata:

- **A team's private skills and plugins**: no need to publish them on GitHub. Members publish from the app to the server (in addition to section 6.5).
- **Mirrors** of packages from outside sources once they are approved into the team layer: if the original repo is deleted or force-pushed, the team can still install the exact approved version.

An artifact is an **immutable** `.tar.gz` **identified by the SHA-256** of its content (`content_hash` in the Index). In State, a package's source can be `{ "kind": "server", "artifact": "sha256:…" }`. The client downloads to staging, checks the hash before doing anything else, then goes through Install preview like any other source.

### 8.6 Reconcile

After each sync, on each machine:

1. Merge the layers `team` → `user` → `device` (9.1), filtered by `devices` and by the `project_key` values present on the machine.
2. Compare with the Index → produce a **plan**: install, remove, update, turn on/off.
3. Show the plan for the user to review. **Never install automatically on sync**: a compromised server or a leaked account would otherwise become a way to install unknown code on every machine.
4. A package whose `content_hash` is in `approvedHashes` still goes through Install preview but is marked "already approved"; a new hash gets the full preview.

### 8.7 Designing for scale: what v1 does and does not do

Principle: v1 only does what is **cheap now but very expensive to fix later** (identifiers, data boundaries, formats). It does not build ahead anything that can be added later without touching existing code.

**Required from M1–M2** (fixing later would mean migrating real data or rewriting):

| Item | Why it is expensive later |
|---|---|
| Identifiers as in 3.2: `package_key`, `project_key`, `device_id`, UUIDv7 for State records | Changing IDs later = remapping all synced data. |
| Keep `index.db` (cache) and `state/` (intent) apart | Mixed together, there is no way to tell what needs syncing. |
| Every State write goes through the `StateStore` interface | Adding a server = adding one class, with no change to UI or logic. |
| State records have `layer`, `updatedAt`, `updatedBy`, `status` (tombstones instead of hard deletes) | Without these fields conflicts cannot be resolved across machines. |
| `schemaVersion` + migrations for the Index and State | Without them formats cannot be upgraded safely. |
| No absolute paths in State | Other machines could not use them. |
| Record schemas written in `zod` in `packages/shared` | The future server reuses exactly the same schemas, with no drift. |
| Business logic (layer merging, reconcile, security scan) as pure functions that never call Electron | Can run again on the server, and can be tested without opening the app. |
| User-dependent behaviour reads from one `CurrentUser` (always `local` in v1) | No hunting later for every place that assumes "there is only one person". |

**Not in v1** (adding them later does not affect existing code):
- Server code, accounts, sign-in, sync networking.
- The Team, Proposals, Sync plan and Account screens.
- Merging several configuration layers: v1 has only the `user` layer, but the `layer` field is already there.
- Artifacts, signatures, compliance reports.
- Multi-tenancy: only the rule in 9.6 needs remembering; there is nothing to do in the client yet.

---

## 9. Team sharing

The core difference from personal sync: **one person's change can install code on the whole team's machines**. So changes to the team layer must be reviewed, never "last write wins".

### 9.1 Three configuration layers

```
team:<team_id>   ← managed by team admins, changed through Proposals
      ▼ can be overridden (except "required" / "blocked")
user             ← per person, synced across their machines (section 8)
      ▼
device           ← one machine only (for example turning off a heavy skill on a laptop)
      ▼
= Effective profile of this machine → reconciled with the Index (8.6)
```

A person can belong to several teams; team layers merge in the order the user chooses. When teams' policies clash, `blocked` beats `required` beats `recommended`.

| `policy` | Meaning | The user can |
|---|---|---|
| `required` | Every member should have it | Postpone the install, but the app always shows "not compliant". Cannot remove it from the profile. |
| `recommended` | A suggestion | Install or skip freely. |
| `blocked` | Forbidden (for example a skill with a known risky hook) | Cannot install it through the app; if it was installed outside the app, a `high` warning is shown. |

### 9.2 Roles and the review flow

| Role | Permissions |
|---|---|
| `owner` | Everything, manages admins, deletes the team, configures SSO. |
| `admin` | Reviews Proposals, invites and removes members, sets the allowed-source policy. |
| `member` | Views the team layer, creates Proposals, publishes artifacts as "pending review". |

Flow for changing the team layer:

1. A member clicks "Propose to team" → the app creates a **Proposal**: add/change/remove a package, its policy, the pinned commit or artifact, with the SecurityScanner result and the AI review summary run on the proposer's machine.
2. The server **runs the SecurityScanner again** on the artifact (it does not trust the client's result) and attaches it to the Proposal.
3. An admin reviews it in the app (new screen: **Team → Proposals**): diff, script and hook files, scan results. Approve or reject, with a comment.
4. Approve → the server writes the record into the team layer, increments the `revision`, sends an event → machines receive it and show their plan.
5. The minimum number of reviewers is configurable (1 by default; no one may approve their own proposal).

Rules enforced in the team layer (the server checks them when a Proposal arrives, the client checks again on read):
- Every package must pin a commit, version or artifact hash. No "always latest".
- The source must be on the team's allowlist (a GitHub org/repo, a marketplace, or an artifact on the server).
- Only the server writes `approvedHashes`, after a Proposal is approved.

**Emergency block**: an admin can set `blocked` on a package immediately, without a Proposal (it is still audited). Clients receive it in realtime and warn even when the package is already installed.

### 9.3 Protection if the server itself is compromised

The server is a high-value target: whoever takes it over can push code to the whole team's machines. The layers of protection:

1. **The client always previews** before installing (8.6); there is no auto-install mode.
2. **Immutable hashes**: the client checks that the artifact's SHA-256 matches the approved record.
3. **Admin signatures** (M10): on approval, the admin's app signs the record with an Ed25519 key stored on the admin's machine (`safeStorage`). Clients only accept team-layer records with a valid signature from an admin in the team's key list. An attacker who takes the server without an admin key cannot create a valid record. The admin key list can only change with an `owner` signature.
4. Admins and owners must use 2FA.
5. The audit log is append-only; every action records who, when and from which IP.

### 9.4 Compliance reports (optional)

For an admin to know which machines have every `required` package, clients must report their state. So:
- Off by default at the team level; when a team turns it on, each member still sees exactly what is sent.
- Only sends: `device_id`, and for each package **in the team layer**: `package_key`, `content_hash`, state (installed / not installed / blocked but still present). No personal packages, paths or project names.

### 9.5 Using what Claude Code already has

Claude Code already shares **per project**: commit `.claude/settings.json` (`enabledPlugins`, `extraKnownMarketplaces`) and `.claude/skills/` into the project's repo. The app does not replace that:

- The team layer on the server is for things that are **per person** (used in every project). For things that are **per project**, the app suggests writing them into the project's `.claude/`, so people who do not use the app still get them.
- Claude Code has organisation-level managed settings. Check the current documentation before M8: if there is an organisation-level way to block or allow marketplaces, the app should read and respect it, and could export the team's `blocked`/allowlist policy to that format.

### 9.6 Server data model

**Multi-tenant ready from the first table**: every table has an `org_id`, and every query filters by `org_id` (with Postgres Row-Level Security turned on so it cannot be forgotten). When self-hosted for one person or one company there is exactly one `Organization`. Moving to a multi-organisation service later needs no data migration, only sign-up and billing.

```
Organization   id, name, plan, created_at
Account        id, org_id, email, display_name, auth_provider, created_at, mfa_enabled
Device         id (= device_id), account_id, name, os, app_version, last_seen_at, revoked
Team           id, name, settings_json (source allowlist, reviewer count, reporting on/off)
Membership     team_id, account_id, role (owner | admin | member), joined_at
AdminKey       team_id, account_id, public_key, added_by, signature_by_owner, revoked_at
Record         scope, id, kind, body_json (the 3.4 schema), revision, deleted,
               updated_at, updated_by_account, updated_by_device, signature?
Proposal       id, team_id, author_id, changes_json, status (open | approved | rejected | withdrawn),
               scan_result_json, ai_summary, created_at, decided_at
Review         proposal_id, reviewer_id, decision, comment, created_at
Artifact       sha256 (PK), size, storage_key, uploaded_by, team_id, created_at
AuditEvent     id, team_id?, actor_id, action, target, ip, created_at   -- append-only
ComplianceReport team_id, device_id, package_key, content_hash, status, reported_at
```

Authentication: email + password or magic link, and OAuth (Google, GitHub) for v1; enterprise SSO (OIDC/SAML) later. Each signed-in device gets its own refresh token and can be revoked individually (`Device.revoked`). Tokens are stored with `safeStorage`.

---

## 10. Stack

### 10.1 Desktop app

| Part | Choice | Reason |
|---|---|---|
| Shell | **Electron** + `electron-vite`, packaged with `electron-builder` | One language (TS) for the whole app, debugging with DevTools, the same Node ecosystem as skills.sh and Claude Code. The cost is an installer of ~100 MB+. |
| UI | React + TypeScript + Vite, plain CSS with CSS variables for light/dark themes (Apple style, following the mockup) | Few dependencies; a list of a few hundred rows needs no table library. |
| Language | `i18next` + `react-i18next`, files `locales/vi.json`, `locales/en.json`; defaults to the OS language | Every UI string goes through a translation key from M1, never hard-coded. AI-generated content follows the language the user chose. |
| DB | SQLite built into Node (`node:sqlite`, Electron 45 / Node 24) + FTS5 | Enough for a few thousand items, with full-text search built in. Not a native module, so no `@electron/rebuild`. |
| Watch | Non-recursive `fs.watch` on exactly the folders that decide what is installed | `~/.claude` and `~/.codex` hold session logs that change constantly; the app must not react to them. |
| YAML/TOML/JSON | `yaml` (frontmatter), `smol-toml` (reading `config.toml`), `zod` for validation | |
| Git | calls the `git` / `gh` CLIs | No embedded libgit2 in v1. |
| AI | `@anthropic-ai/sdk`, called only from the main process | The key never reaches the renderer. |
| Secrets | Electron `safeStorage` | Built in, no extra native module. |
| Tests | Vitest (main + adapters, with a fake `~/.claude` folder as fixture) | |

### 10.2 Repo layout (monorepo)

```
apps/desktop     Electron app                                       ← M1
packages/shared  zod schemas for State records, package_key helpers, ← M1
                 layer merging, conflict resolution (pure functions)
packages/scanner SecurityScanner (pure functions)                   ← M3
apps/server      Server                                             ← created only when M6 starts
```

Managed with npm workspaces. Why a monorepo: the client and server use **the same** schemas and the same SecurityScanner, so a record format change is made in one place and the two can never drift apart.

### 10.3 Server

| Part | Choice | Reason |
|---|---|---|
| Runtime | Node + TypeScript, `Fastify` | Same language as the client, reuses `packages/shared`. |
| DB | **PostgreSQL** | Records, per-scope revisions, permissions, audit. Not SQLite on the server, since many people write at once. |
| Migrations | `drizzle-orm` + `drizzle-kit` (numbered SQL migrations that can be reviewed) | |
| Artifact storage | S3-compatible object storage (MinIO when self-hosted) | Artifacts are immutable, identified by SHA-256. |
| Auth | A standard OIDC library for OAuth/SSO; passwords hashed with argon2; TOTP for 2FA | No home-made crypto. |
| Realtime | SSE | Simpler than WebSocket, enough for "there are new changes". |
| Deployment | Docker Compose (server + Postgres + MinIO) | Can be self-hosted on one VPS. |

---

## 11. Roadmap

**Phase 1 – personal, local (in progress): M1–M5.** Phase 2 – server and teams (future): M6–M10, started only when really needed.

| Milestone | Content | Done when |
|---|---|---|
| **M1 – Read-only Library** | Scanner for Claude Code + Codex (sections 2.1–2.5), vi/en interface, Index (with migrations), `device_id`, identifiers as in 3.2, Library + Detail screens, rules from 4.3. | Opening the app shows every plugin and skill on this machine correctly, reports the `taste-skill` duplicate, and shows Codex plugins with their on/off state. Deleting `index.db` and reopening gives the same result. |
| **M2 – Manage** | Turn on/off, remove, update through the CLIs; backup + undo; watcher. `LocalFileStateStore`, the "Add to profile" button, Dismissals written to State. | Remove a duplicate from the app, and Claude Code no longer sees it. |
| **M3 – Safe install** | Discover, fetch into staging, SecurityScanner, Install preview. | Install a skill from any repo URL, with its scripts previewed first. |
| **M4 – Skill Studio** | Create new skills, 4 improvement passes, per-hunk diff, trigger tests + `evals/triggers.json`, fork, version history, security review in Install preview. | Improve a hand-made skill so its trigger-test score goes up without more confusion with other skills; restoring the old version works. |
| **M5 – Publish** | Validate, generate the repo, push to GitHub, export a claude.ai .zip. | A hand-made skill can be installed with `npx skills add` from another machine. |
| *Phase 2* | | |
| **M6 – Server + personal sync** | Server: Account, Device, Record, `changes` + SSE, Docker Compose. Client: sign-in, `ServerStateStore` (cache + outbox), Sync plan, device revocation. | Add a skill on machine A, and machine B shows a plan to install exactly that skill within seconds; remove it on B and A receives the tombstone; everything still works with the network unplugged. |
| **M7 – Configuration layers** | Merge the 3 layers team/user/device (9.1), show where each item comes from ("required by team", "added by you"). | A package `blocked` in the team layer cannot be installed, and a missing `required` one shows "not compliant". |
| **M8 – Team** | Team, Membership, roles, Proposal + Review, server reruns the SecurityScanner, source allowlist, emergency block, audit log, 2FA for admins, writing per-project `.claude/` (9.5). | A member proposes a skill, an admin approves it in the app, and other members' machines show a plan to install exactly the pinned commit. Approving your own proposal is refused. |
| **M9 – Artifacts** | Artifact storage on the server, publishing a team's private skills, mirroring approved packages. | A skill that was never on GitHub installs on another member's machine, with a matching hash. |
| **M10 – Signatures + compliance** | Admin Ed25519 keys, clients accept only validly signed team records (9.3); opt-in compliance reports (9.4); enterprise SSO. | Editing a team record directly in the server's DB makes every client reject it. |

---

## 12. Open questions

Phase 1 is settled (see the top of the spec). Still to confirm during M1:

1. ~~Where Codex reads user skills from~~: confirmed, see 2.5.
2. Which TOML library keeps formatting and comments when editing Codex's `config.toml`.

**Saved for phase 2:**

3. Are all the machines Windows, or are there macOS/Linux machines too?
4. One server per company (self-hosted), or many organisations as a service? The 9.6 data model already supports both.
5. Where is the server hosted, and must data stay in the country or on an internal network?
6. Sign-in: separate accounts, Google/GitHub, or company SSO?
7. Do admins need compliance reports (9.4)?
