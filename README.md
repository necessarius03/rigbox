<p align="center">
  <img src="apps/desktop/build/icons/128.png" width="96" height="96" alt="">
</p>

<h1 align="center">Rigbox</h1>

<p align="center">One place to see, install and manage the skills and plugins of your coding agents.</p>

Rigbox is a desktop app for the skills, plugins and MCP servers that Claude Code and Codex load. It finds everything already on your machine, shows where each one came from, warns about duplicates and broken links, and lets you review a package's files before you install it.

The interface is in English and Vietnamese, with light and dark themes.

![The Library: every skill and plugin for Claude Code and Codex, with a detail panel](docs/screenshots/library.png)

> Status: early. Developed and tested on Windows. macOS and Linux builds are not tested yet, and there are no installers yet: run it from source.

## What it does

**Library.** Everything installed for Claude Code and Codex, in one list:

- Claude Code marketplace plugins, Codex plugins, skills installed with [skills.sh](https://skills.sh), skills you wrote yourself, and skills synced from claude.ai (read-only).
- Skills and plugins installed inside project folders, with their scope.
- Findings: duplicate copies, skills an agent cannot see, broken links, unreadable files.
- Turn plugins on and off, update, uninstall, link a skill for Claude Code, move a hand-made skill to the trash. Every change can be undone, and the history is kept.

![A skill that Claude Code cannot see, with a one-click fix, in the dark theme](docs/screenshots/library-dark.png)

**Explore.** Plugins from the marketplaces you have added to Claude Code and Codex, and a search of skills.sh.

![Explore: a marketplace's plugins with a preview of the one selected](docs/screenshots/explore.png)

**Review before installing.** Before anything is installed you see:

- every file in the package, with line numbers;
- a static scan for risky patterns (piping a download into a shell, reading secrets, recursive deletes, hooks that run on their own, instructions aimed at the agent), with each finding linked to its line;
- the security audits skills.sh publishes, when there are any;
- the exact command that will run, and the scope (your user, or one project).

![The review before installing: files, the lines the scan flagged, and the command that will run](docs/screenshots/install-review.png)

The static scan only matches text patterns. It runs nothing, and a clean result does not mean a package is safe. Read what you install.

Planned: a Skill Studio to write and improve skills with Claude, and publishing your own skills to GitHub.

## Run it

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
| `npm run icons -w @rigbox/desktop` | Regenerate the app icons from `apps/desktop/build/icon.svg` |

To regenerate the screenshots in `docs/screenshots`, build a demo home and run the capture scenario from `apps/desktop`:

```sh
node scripts/demo-home.cjs <demo-folder>
npx electron-vite build --mode development
SKM_CAPTURE=<output-folder> SKM_HOME=<demo-folder> SKM_SCENARIO=readme npx electron .
```

## What it touches on your machine

- **Reads** `~/.claude`, `~/.codex`, `~/.agents/skills` and the project folders you add, to build the list.
- **Writes** only through the official CLIs (`claude plugin …`, `codex plugin …`, `npx skills …`), plus Codex's `config.toml` to turn plugins on and off (backed up before each change) and links in `~/.claude/skills`. A skill you delete goes to Rigbox's own trash, so it can be put back.
- **Keeps its own data** in `%APPDATA%\Rigbox` (Windows): settings, history, a device id, backups and the trash for undo, and a search index that can be rebuilt at any time.
- **Network:** it searches and downloads previews from skills.sh, and the CLIs it runs reach their own servers. Rigbox sends no telemetry.

## Project layout

```
apps/desktop      Electron app: main process (scanner, actions, install), preload, React renderer
packages/shared   Types and helpers shared by main and renderer
docs/SPEC.md      Product spec
```

The renderer never builds commands or paths. It sends typed requests over IPC, main validates them with zod and builds every plan itself, and CLI arguments are checked before anything runs.

## Contributing

Issues and pull requests are welcome. Please run `npm test` and `npm run typecheck` before opening a pull request. For security problems, see [SECURITY.md](SECURITY.md).

## Trademarks

Rigbox is an independent project. It is not affiliated with, endorsed by or sponsored by Anthropic, OpenAI, GitHub or Vercel. Claude and Claude Code are trademarks of Anthropic. Codex is a trademark of OpenAI. GitHub is a trademark of GitHub, Inc. Their logos are used only to show which agent or service an item belongs to.

## License

[MIT](LICENSE). Third-party assets keep their own licenses: Inter and JetBrains Mono (SIL Open Font License 1.1), and the agent and service logos from [gilbarbara/logos](https://github.com/gilbarbara/logos) (CC0 1.0).
