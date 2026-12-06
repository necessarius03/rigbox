<p align="center">
  <img src="apps/desktop/build/icons/128.png" width="96" height="96" alt="">
</p>

<h1 align="center">Rigbox</h1>

<p align="center">One place to see, install and manage the skills and plugins of Claude Code and Codex.</p>

<p align="center">
  <a href="https://github.com/necessarius03/rigbox/releases/latest"><img src="https://img.shields.io/github/v/release/necessarius03/rigbox?label=release" alt="Latest release"></a>
  <a href="https://github.com/necessarius03/rigbox/releases"><img src="https://img.shields.io/github/downloads/necessarius03/rigbox/total" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/necessarius03/rigbox" alt="MIT license"></a>
</p>

<!-- The links below name the files of one release: the release bump updates them. -->
<p align="center">
  <b>Download 0.1.6:</b>
  <a href="https://github.com/necessarius03/rigbox/releases/download/v0.1.6/Rigbox-0.1.6-win-x64.exe">Windows</a> ·
  <a href="https://github.com/necessarius03/rigbox/releases/download/v0.1.6/Rigbox-0.1.6-mac-arm64.dmg">macOS (Apple silicon)</a> ·
  <a href="https://github.com/necessarius03/rigbox/releases/download/v0.1.6/Rigbox-0.1.6-mac-x64.dmg">macOS (Intel)</a> ·
  <a href="https://github.com/necessarius03/rigbox/releases/download/v0.1.6/Rigbox-0.1.6-linux-x86_64.AppImage">Linux (AppImage)</a> ·
  <a href="https://github.com/necessarius03/rigbox/releases/download/v0.1.6/Rigbox-0.1.6-linux-amd64.deb">Linux (.deb)</a>
</p>

<p align="center"><sub>Free and open source (MIT). The installers are not code-signed yet: see <a href="#install">Install</a> for the one-time warning on first open.</sub></p>

<p align="center">
  <img src="docs/demo.gif" alt="Rigbox in use: the Library, the review before installing a plugin, a skill written in Skill Studio, and the checks before publishing" width="960">
</p>

Rigbox is a desktop app for the skills, plugins and MCP servers that Claude Code and Codex load. It finds everything already on your machine, shows where each one came from, warns about duplicates and broken links, and lets you review a package's files before you install or update it. It can also write a new skill with the agent you already have, and publish your skills to GitHub.

The interface is in English and Vietnamese, with light and dark themes.

> Status: early (0.1.x). Developed and tested on Windows. The macOS and Linux builds are made by CI but have had little testing.

## What it does

**Library.** Everything installed for Claude Code and Codex, in one list:

- Claude Code marketplace plugins, Codex plugins, skills installed with [skills.sh](https://skills.sh), skills you wrote yourself, and skills synced from claude.ai (read-only).
- Skills and plugins installed inside project folders, with their scope.
- Findings: duplicate copies, skills an agent cannot see, broken links, unreadable files.
- Turn plugins on and off, update, uninstall, link a skill for Claude Code, move a hand-made skill to the trash. Every change can be undone, and the history is kept.

![The Library: every skill and plugin for Claude Code and Codex, with a detail panel](docs/screenshots/library.png)

![A skill that Claude Code cannot see, with a one-click fix, in the dark theme](docs/screenshots/library-dark.png)

**Explore.** Plugins from the marketplaces you have added to Claude Code and Codex, and a search of skills.sh. If you already know the repository, paste `owner/repo` or its GitHub link into the skills.sh search to list the skills in it, including ones the search does not surface or skills.sh has not seen yet.

![Explore: a marketplace's plugins with a preview of the one selected](docs/screenshots/explore.png)

**Review before installing.** Before anything is installed you see:

- every file in the package, with line numbers;
- a static scan for risky patterns (piping a download into a shell, reading secrets, recursive deletes, hooks that run on their own, instructions aimed at the agent), with each finding linked to its line;
- the security audits skills.sh publishes, when there are any;
- the exact command that will run, and the scope (your user, or one project).

![The review before installing: files, the lines the scan flagged, and the command that will run](docs/screenshots/install-review.png)

The static scan only matches text patterns. It runs nothing, and a clean result does not mean a package is safe. Read what you install.

**Know when there is a newer version.** Once a day (or when you press Check now in Settings) Rigbox compares what you installed with the source: a plugin's version or commit against its marketplace, and a skills.sh skill's folder against the same folder on GitHub. Packages with something newer get an Update tag and their own tab in the Library, and Update all walks through them one by one.

**Review before updating.** A package that was clean when you installed it can add a script or a hook later. Before an update runs you see which files it adds, changes or removes, each as a diff, and what the static scan finds that the installed version did not have. Then the agent's own update command runs.

**Publish your own skills.** The Publish page lists the skills you wrote. Each is checked first: a kebab-case name that matches its folder, a description, no secret files or keys, a reasonable size. To put one on GitHub, sign in once with the Rigbox GitHub App (you type a short code on github.com, and pick the repositories it may write to). Rigbox then shows every file the commit will add, change or remove (the skill under `skills/<name>`, a README, and a Claude Code marketplace if you want one), tries the result with `npx skills add --list` and `claude plugin validate`, and makes one commit through the GitHub API. Afterwards anyone can install it with `npx skills add <you>/<repo>`. Publishing again to the same repository replaces only that skill's folder, and each publish is kept in History. A skill can also be saved as a .zip to upload to claude.ai, with no sign-in.

![Publish: a skill you wrote, its check, and where it can go](docs/screenshots/publish.png)

**Notifications.** The bell in the title row gathers what needs you: Rigbox updates and package updates first, then findings such as a skill an agent cannot see. Click one to jump to it.

![The bell: an update and a finding, each a click away](docs/screenshots/notifications.png)

**Menu and shortcuts.** The menu button in the title row holds the commands: F5 rescans, Ctrl+O adds a project folder, Ctrl+1 / 2 / 3 open Library, Explore and Publish, and Ctrl+, opens Settings (Cmd on macOS). Ctrl+K searches the Library.

**Skill Studio.** Write a new skill with an agent you already have. Pick how in Settings > Skill Studio: Claude Code (`claude -p`, the default) or Codex (`codex exec`), each on your own sign-in so there is no API key to set up and it counts against your Claude or ChatGPT plan, or your own Claude API key. The CLI runs in an empty temporary folder with none of your settings, hooks or MCP servers and no saved session: Claude Code with no tools at all, Codex in its read-only sandbox, so either can only write text. Say what the skill is for and what you would type to the agent when you want it. Claude writes `SKILL.md` (and `references/` files when the detail is long) plus a set of test prompts that should and should not trigger it. You edit the draft, Rigbox checks the name, description and that no key slipped in, and saves it for Claude Code, Codex, or both. The save is in History and can be undone. A skill you already have opens in the Studio from the Library: one you made (Edit in Studio) is saved over its own folder, with the old version kept whole in Rigbox's trash for undo, and any files the Studio does not edit (scripts, assets) left as they are; one installed from elsewhere (Copy to Studio) opens as a copy to save as a new skill, since an update would overwrite edits to the original. Sent to the model: only what you typed and the name and description of the skills you already have, so the new one does not overlap them.

A skill you make gets a version in its frontmatter (`metadata.version`, 1.0.0 when first saved), and each save of an edit counts it up by one patch, unless you set the version yourself. The Library and the Studio show it.

![Skill Studio: a new skill's SKILL.md in the editor, its files, and the test prompts beside it](docs/screenshots/studio.png)

**Improve with AI.** In the Studio's editor, say what should change (or pick a preset, such as making the description fit the test prompts). The model proposes a revision with a reason for each change, shown as a diff, and the test prompts are scored before and after: the model is asked, for each prompt, which installed skill an agent would pick, judging only from names and descriptions. Nothing changes until you apply the proposal, and nothing is written until you save, so the usual undo still works. Sent to the model: the skill's `SKILL.md`, its `references/` files, its test prompts, what you asked, and (for the score) the name and description of the skills you already have.

![Improve with AI: the proposed change as a diff, the test prompts scored before and after, and a reason for each change](docs/screenshots/studio-improve.png)

The score is the model's judgement of which skill an agent would pick, not a run of the agent itself, so read it as a guide.

## Install

Download the installer for your system from the links at the top of this page or from [Releases](https://github.com/necessarius03/rigbox/releases). The builds are not code-signed yet (Windows builds are to be signed through SignPath: see the [Code signing policy](CODE_SIGNING_POLICY.md)), so the system warns the first time you open Rigbox. The steps below get past that once; after that it opens like any other app.

### Windows

Windows 10 or 11, 64-bit.

1. Download `Rigbox-<version>-win-x64.exe` and run it. It installs for your user by default, which needs no administrator rights, and lets you pick the folder.
2. If SmartScreen says it protected your PC, click **More info**, then **Run anyway**.

Rigbox updates itself: a new release downloads in the background and installs when you restart the app.

### macOS

macOS 12 Monterey or later.

1. Pick the file for your Mac. Open the Apple menu > **About This Mac**: if it shows **Chip: Apple M1** (M2, M3...), download `Rigbox-<version>-mac-arm64.dmg`; if it shows **Processor: ... Intel**, download `Rigbox-<version>-mac-x64.dmg`.
2. Open the `.dmg` and drag **Rigbox** onto **Applications**. Eject the disk image.
3. Open Rigbox from Applications. Since the app is not notarized by Apple yet, macOS stops it the first time. What to do depends on the message:
   - **"Apple could not verify Rigbox is free of malware"** (macOS 15 Sequoia and later): click **Done**. Open **System Settings > Privacy & Security**, scroll down to **Security**, click **Open Anyway** next to the line about Rigbox, and confirm with your password. Then open Rigbox again and click **Open Anyway**.
   - **"Rigbox can't be opened because it is from an unidentified developer"** (macOS 14 and earlier): Control-click (or right-click) Rigbox in Applications, choose **Open**, then **Open** again.
   - **"Rigbox is damaged and can't be opened"**: the file is fine; macOS says this about apps it has not verified. Open Terminal and run the line below, then open Rigbox again:

     ```sh
     xattr -dr com.apple.quarantine /Applications/Rigbox.app
     ```

Rigbox does not update itself on macOS yet: Settings > General says when a new release is out and links to it. Download the new `.dmg` and drag Rigbox onto Applications again, replacing the old one. Your settings stay.

The macOS builds are made by CI and have had little testing on a real Mac. If something does not work, please [open an issue](https://github.com/necessarius03/rigbox/issues).

### Linux

64-bit (x86_64).

- **AppImage** (any distribution): download `Rigbox-<version>-linux-x86_64.AppImage`, make it executable with `chmod +x Rigbox-*.AppImage`, and run it. It updates itself like the Windows build.
- **.deb** (Debian, Ubuntu): `sudo apt install ./Rigbox-<version>-linux-amd64.deb`. Settings says when a new release is out.

### Check your download

Get Rigbox only from this repository's [Releases](https://github.com/necessarius03/rigbox/releases) page. A copy from anywhere else may have been changed. Each release since 0.0.6 lists the SHA-256 of every installer in `SHA256SUMS.txt`, and GitHub records which workflow run built it:

```sh
# Windows (PowerShell): compare with the line for this file in SHA256SUMS.txt
Get-FileHash .\Rigbox-<version>-win-x64.exe -Algorithm SHA256
# macOS / Linux
shasum -a 256 Rigbox-<version>-*.dmg   # or sha256sum on Linux
# Any system with the GitHub CLI: proves the file was built by this repository's release workflow
gh attestation verify Rigbox-<version>-win-x64.exe --repo necessarius03/rigbox
```

The packaged app also refuses to start if its code was edited after the build: the executable holds a hash of `app.asar` and checks it on every launch (Windows and macOS), and it cannot be used as a plain Node.js runtime or opened for a debugger. Until the builds are code-signed, someone could still replace the executable itself, which is why the checks above matter.

Rigbox checks for a new release once a day. Turn that off in Settings > General if you prefer.

Each push to `main` and each pull request also builds installers, kept for 7 days under the **Artifacts** of that run in the Actions tab.

## Run from source

You need Node.js 22.13 or later (for the built-in `node:sqlite`), and Claude Code and/or Codex installed if you want to manage them.

```sh
npm install
npm run dev
```

Other scripts:

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests (Vitest) |
| `npm run typecheck` | TypeScript checks for every package |
| `npm run build` | Production build into `apps/desktop/out` |
| `npm run dist -w @rigbox/desktop` | Build an installer for the current system into `apps/desktop/dist` |
| `npm run icons -w @rigbox/desktop` | Regenerate the app icons from `apps/desktop/build/icon.svg` |

To regenerate the screenshots in `docs/screenshots`, build a demo home and run the capture scenario from `apps/desktop`:

```sh
node scripts/demo-home.cjs <demo-folder>
npx electron-vite build --mode development
SKM_CAPTURE=<output-folder> SKM_HOME=<demo-folder> SKM_SCENARIO=readme npx electron .
```

The demo at the top is the `demo` scenario turned into a GIF, framed as a Windows 11 window (needs Python with Pillow; `SKM_DEMO_LOOK=mac` and `mac` as the last argument give the macOS look instead):

```sh
SKM_CAPTURE=<output-folder> SKM_HOME=<demo-folder> SKM_SCENARIO=demo npx electron .
python scripts/demo-gif.py <output-folder> ../../docs/demo.gif 1100 win
```

## What it touches on your machine

- **Reads** `~/.claude`, `~/.codex`, `~/.agents/skills` and the project folders you add, to build the list.
- **Writes** only through the official CLIs (`claude plugin …`, `codex plugin …`, `npx skills …`), plus Codex's `config.toml` to turn plugins on and off (backed up before each change) and links in `~/.claude/skills`. A skill you save in the Studio is a new folder in `~/.claude/skills`, `~/.codex/skills` or `~/.agents/skills`. A skill you delete goes to Rigbox's own trash, so it can be put back.
- **Keeps its own data** in `%APPDATA%\Rigbox` (Windows): settings, history, a device id, backups and the trash for undo, and a search index that can be rebuilt at any time.
- **Network:** it searches and downloads previews from skills.sh, and the CLIs it runs reach their own servers. Update checks ask GitHub for the latest Rigbox release and for the file tree of each repo a skills.sh skill came from (only repo names leave your machine; turn it off in Settings), and Check now also runs `claude plugin marketplace update`. Publishing signs in to GitHub as the Rigbox GitHub App, which can only read and write the contents of the repositories you pick for it. The sign-in is Rigbox's own (a code you type on github.com), kept encrypted with the OS's key store, and removed by Sign out; you can revoke it on GitHub at any time. A publish sends only the checked files of the skill you chose, after you review them. The Skill Studio reaches the model through your installed Claude Code or Codex (on your own login, which Rigbox never reads), or, if you choose API key, calls the Claude API (`api.anthropic.com`) with your own key, which is kept encrypted with the OS's key store and removed by Remove key; each such call is billed to your Anthropic account. Rigbox sends no telemetry.

## Project layout

```
apps/desktop      Electron app: main process (scanner, actions, install, updates, publish, GitHub sign-in), preload, React renderer
packages/shared   Types and helpers shared by main and renderer
docs/SPEC.md      Product spec
```

The renderer never builds commands or paths. It sends typed requests over IPC, main validates them with zod and builds every plan itself, and CLI arguments are checked before anything runs.

## Contributing

Issues and pull requests are welcome. Please run `npm test` and `npm run typecheck` before opening a pull request. For security problems, see [SECURITY.md](SECURITY.md).

## Trademarks

Rigbox is an independent project. It is not affiliated with, endorsed by or sponsored by Anthropic, OpenAI, GitHub or Vercel. Claude and Claude Code are trademarks of Anthropic. Codex is a trademark of OpenAI. GitHub is a trademark of GitHub, Inc. Their logos are used only to show which agent or service an item belongs to.

## License

[MIT](LICENSE). Third-party assets keep their own licenses: Inter and JetBrains Mono (SIL Open Font License 1.1), the agent and service logos from [gilbarbara/logos](https://github.com/gilbarbara/logos) (CC0 1.0), and the file-type icons from [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) (MIT).
