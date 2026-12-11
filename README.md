<p align="center">
  <img src="apps/desktop/build/icons/128.png" width="96" height="96" alt="">
</p>

<h1 align="center">Rigbox</h1>

<p align="center">One place to see, install and manage the skills, plugins and MCP servers of Claude Code, Codex, Antigravity and ten other coding agents.</p>

<p align="center">
  <a href="https://github.com/necessarius03/rigbox/releases/latest"><img src="https://img.shields.io/github/v/release/necessarius03/rigbox?label=release" alt="Latest release"></a>
  <a href="https://github.com/necessarius03/rigbox/releases"><img src="https://img.shields.io/github/downloads/necessarius03/rigbox/total" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/necessarius03/rigbox" alt="MIT license"></a>
</p>

<!-- The links below name the files of one release: the release bump updates them. -->
<p align="center">
  <b>Download 0.1.11:</b>
  <a href="https://github.com/necessarius03/rigbox/releases/download/v0.1.11/Rigbox-0.1.11-win-x64.exe">Windows</a> ·
  <a href="https://github.com/necessarius03/rigbox/releases/download/v0.1.11/Rigbox-0.1.11-mac-arm64.dmg">macOS (Apple silicon)</a> ·
  <a href="https://github.com/necessarius03/rigbox/releases/download/v0.1.11/Rigbox-0.1.11-mac-x64.dmg">macOS (Intel)</a> ·
  <a href="https://github.com/necessarius03/rigbox/releases/download/v0.1.11/Rigbox-0.1.11-linux-x86_64.AppImage">Linux (AppImage)</a> ·
  <a href="https://github.com/necessarius03/rigbox/releases/download/v0.1.11/Rigbox-0.1.11-linux-amd64.deb">Linux (.deb)</a>
</p>

<p align="center"><sub>Free and open source (MIT). The installers are not code-signed yet: see <a href="#install">Install</a> for the one-time warning on first open.</sub></p>

<p align="center">
  <img src="docs/demo.gif" alt="Rigbox in use: the Library, the review before installing a plugin, a skill written in Skill Studio, and the checks before publishing" width="960">
</p>

Rigbox is a desktop app for the skills, plugins and MCP servers that your coding agents load: Claude Code, Codex and Antigravity, plus Cursor, GitHub Copilot, Gemini CLI, Junie, Kiro, OpenCode, Cline, Amp, Goose and Windsurf. It finds everything already on your machine, shows where each one came from, warns about duplicates and broken links, and lets you review a package's files before you install or update it. It can also install MCP servers from the official MCP Registry, write a new skill with the agent you already have, and publish your skills to GitHub.

The interface is in English and Vietnamese, with light and dark themes.

> Status: early (0.1.x). Developed and tested on Windows. The macOS and Linux builds are made by CI but have had little testing.

## What it does

- **Library:** every skill, plugin and MCP server of the agents on your machine in one list, project folders included, with which agents see each one. It points out duplicates, skills an agent cannot see and broken links, links a skill for an agent that needs it, and lets you turn plugins and MCP servers on and off, update and uninstall. Every change can be undone.
- **Agents:** Claude Code, Codex and Antigravity in full (their plugins and marketplaces too). For Cursor, GitHub Copilot, Gemini CLI, Junie, Kiro, OpenCode, Cline, Amp, Goose and Windsurf: their skills and their MCP servers (VS Code's own `mcp.json` is not read yet).
- **Explore:** the plugins in your marketplaces, a search of [skills.sh](https://skills.sh), and MCP servers from the official [MCP Registry](https://registry.modelcontextprotocol.io). Paste `owner/repo` to list the skills in any GitHub repository.
- **Review before installing or updating:** every file, a static scan for risky patterns linked to the line, the skills.sh audits, and the exact command that will run. An update shows the diff of what changed.
- **Skill Studio:** write a new skill with the Claude Code or Codex you already have (or your own API key), with test prompts. Improve it with AI and see the prompts scored before and after.
- **Publish:** check a skill you wrote and put it on GitHub in one reviewed commit, so anyone can `npx skills add` it, or export a .zip for claude.ai.
- **Updates:** a daily check for newer versions, and a bell for what needs you.

![The Library: every skill and plugin for Claude Code and Codex, with a detail panel](docs/screenshots/library.png)

![The review before installing: files, the lines the scan flagged, and the command that will run](docs/screenshots/install-review.png)

![Skill Studio: a new skill's SKILL.md in the editor, its files, and the test prompts beside it](docs/screenshots/studio.png)

The static scan only matches text patterns. It runs nothing, and a clean result does not mean a package is safe. Read what you install.

More on each part, with screenshots: [the guide](docs/guide.md).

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

Get Rigbox only from this repository's [Releases](https://github.com/necessarius03/rigbox/releases) page. Each release lists the SHA-256 of every installer, and GitHub records which workflow built it: see [how to check](docs/verify.md).

Rigbox checks for a new release once a day. Turn that off in Settings > General if you prefer.

## Run from source

You need Node.js 22.13 or later (for the built-in `node:sqlite`), and the agents you want to manage installed.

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

Screenshots, the demo GIF and CI builds: [development notes](docs/development.md).

## What it touches on your machine

- **Reads** `~/.claude`, `~/.claude.json` (MCP servers only), `~/.codex`, `~/.gemini` (Antigravity's config, its built-in skills and its cached Marketplace catalogs, and Gemini CLI's `settings.json`), `~/.agents/skills`, the skill folders and MCP config files of the other agents on your machine (for example `~/.cursor`, `~/.copilot`, `~/.junie`, `~/.kiro`, `~/.config/opencode`, `~/.config/goose`) and the project folders you add.
- **Writes** through the official CLIs (`claude plugin`, `claude mcp`, `codex plugin`, `agy plugin`, `npx skills`), plus Codex's `config.toml` and the other agents' MCP config files (Antigravity's `mcp_config.json`, Cursor's and Kiro's `mcp.json`, Gemini CLI's `settings.json`, Goose's `config.yaml`…), each backed up first and edited in place so comments and other settings stay, and links in the agents' skill folders (`~/.claude/skills`, `~/.gemini/config/skills`, `~/.kiro/skills`). An MCP server whose values cannot be passed on a command line safely (a header, an address with `&`) is written into `~/.claude.json` or `.mcp.json` directly, after a backup. A deleted skill, or a copy of a removed MCP server, goes to Rigbox's own trash.
- **Network:** skills.sh, the MCP Registry (only the search text), GitHub (update checks, and publishing to the repositories you pick), and the model through your own Claude Code, Codex or API key. No telemetry.

The details, including where its data lives and how the GitHub sign-in and API key are stored: [privacy](docs/privacy.md).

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

Rigbox is an independent project. It is not affiliated with, endorsed by or sponsored by Anthropic, OpenAI, Google, GitHub or Vercel. Claude and Claude Code are trademarks of Anthropic. Codex is a trademark of OpenAI. Antigravity and Gemini are trademarks of Google. Other agent names are trademarks of their owners and are used only to name the agent. GitHub is a trademark of GitHub, Inc. Their logos are used only to show which agent or service an item belongs to.

## License

[MIT](LICENSE). Third-party assets keep their own licenses: Inter and JetBrains Mono (SIL Open Font License 1.1), the agent and service logos from [gilbarbara/logos](https://github.com/gilbarbara/logos) (CC0 1.0), the logos of the other agents from [LobeHub Icons](https://github.com/lobehub/lobe-icons) (MIT), and the file-type icons from [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme) (MIT).
