# Rigbox guide

What each part of Rigbox does, in more detail than the [README](../README.md).

**Library.** Everything installed for Claude Code and Codex, in one list:

- Claude Code marketplace plugins, Codex plugins, skills installed with [skills.sh](https://skills.sh), skills you wrote yourself, and skills synced from claude.ai (read-only).
- Skills and plugins installed inside project folders, with their scope.
- MCP servers: the ones Claude Code declares in `~/.claude.json` (for you, or for one project) and in a project's `.mcp.json`, and the ones in Codex's `config.toml`. Each shows the command it runs or the address it connects to, where it is declared, and whether the agent runs it (a project's `.mcp.json` server is "Not approved" until Claude Code asks you). Remove a server from the menu: a Claude Code server with `claude mcp remove`, a Codex server by taking its table out of `config.toml` (backed up first). Codex servers also have an on/off switch; Claude Code has no command for that, so use `/mcp` inside Claude Code. Before a removal, Rigbox keeps a full copy of the entry in its own trash, so Undo puts it back as it was. Adding servers stays with `claude mcp add` and `codex mcp add`. In the list, environment variables are shown by name only, and secret-looking arguments and URL parameters are masked.
- Findings: duplicate copies, skills an agent cannot see, broken links, unreadable files.
- Turn plugins on and off, update, uninstall, link a skill for Claude Code, move a hand-made skill to the trash. Every change can be undone, and the history is kept.

![The Library: every skill and plugin for Claude Code and Codex, with a detail panel](screenshots/library.png)

![A skill that Claude Code cannot see, with a one-click fix, in the dark theme](screenshots/library-dark.png)

**Explore.** Plugins from the marketplaces you have added to Claude Code and Codex, and a search of skills.sh. If you already know the repository, paste `owner/repo` or its GitHub link into the skills.sh search to list the skills in it, including ones the search does not surface or skills.sh has not seen yet.

**MCP servers in Explore.** The MCP servers tab searches the official [MCP Registry](https://registry.modelcontextprotocol.io). A server's detail shows how it runs (an npm or PyPI package started with `npx` or `uvx`, pinned to the listed version, or a remote address) and what it needs. Install opens a form: the agent (Claude Code or Codex), where it goes (yours, a project on this machine only, or a project's shared `.mcp.json`), its name, and the values it asks for (environment variables, headers, arguments). The panel beside it shows what the agent will run and the exact steps, from main, which fetches the server from the registry again rather than trusting the form. Claude Code servers go in with `claude mcp add` when every value can be passed on a command line safely, otherwise straight into the config file after a backup; Codex servers are added to `config.toml`. Secret values are refused for a shared `.mcp.json`, and none appear in History. Every install can be undone. The registry lists servers but does not vet them; Docker and other package types are listed but not installed.

![Explore: a marketplace's plugins with a preview of the one selected](screenshots/explore.png)

**Review before installing.** Before anything is installed you see:

- every file in the package, with line numbers;
- a static scan for risky patterns (piping a download into a shell, reading secrets, recursive deletes, hooks that run on their own, instructions aimed at the agent), with each finding linked to its line;
- the security audits skills.sh publishes, when there are any;
- the exact command that will run, and the scope (your user, or one project).

![The review before installing: files, the lines the scan flagged, and the command that will run](screenshots/install-review.png)

The static scan only matches text patterns. It runs nothing, and a clean result does not mean a package is safe. Read what you install.

**Know when there is a newer version.** Once a day (or when you press Check now in Settings) Rigbox compares what you installed with the source: a plugin's version or commit against its marketplace, and a skills.sh skill's folder against the same folder on GitHub. Packages with something newer get an Update tag and their own tab in the Library, and Update all walks through them one by one.

**Review before updating.** A package that was clean when you installed it can add a script or a hook later. Before an update runs you see which files it adds, changes or removes, each as a diff, and what the static scan finds that the installed version did not have. Then the agent's own update command runs.

**Publish your own skills.** The Publish page lists the skills you wrote. Each is checked first: a kebab-case name that matches its folder, a description, no secret files or keys, a reasonable size. To put one on GitHub, sign in once with the Rigbox GitHub App (you type a short code on github.com, and pick the repositories it may write to). Rigbox then shows every file the commit will add, change or remove (the skill under `skills/<name>`, a README, and a Claude Code marketplace if you want one), tries the result with `npx skills add --list` and `claude plugin validate`, and makes one commit through the GitHub API. Afterwards anyone can install it with `npx skills add <you>/<repo>`. Publishing again to the same repository replaces only that skill's folder, and each publish is kept in History. A skill can also be saved as a .zip to upload to claude.ai, with no sign-in.

![Publish: a skill you wrote, its check, and where it can go](screenshots/publish.png)

**Notifications.** The bell in the title row gathers what needs you: Rigbox updates and package updates first, then findings such as a skill an agent cannot see. Click one to jump to it.

![The bell: an update and a finding, each a click away](screenshots/notifications.png)

**Menu and shortcuts.** The menu button in the title row holds the commands: F5 rescans, Ctrl+O adds a project folder, Ctrl+1 / 2 / 3 open Library, Explore and Publish, and Ctrl+, opens Settings (Cmd on macOS). Ctrl+K searches the Library.

**Skill Studio.** Write a new skill with an agent you already have. Pick how in Settings > Skill Studio: Claude Code (`claude -p`, the default) or Codex (`codex exec`), each on your own sign-in so there is no API key to set up and it counts against your Claude or ChatGPT plan, or your own Claude API key. The CLI runs in an empty temporary folder with none of your settings, hooks or MCP servers and no saved session: Claude Code with no tools at all, Codex in its read-only sandbox, so either can only write text. Say what the skill is for and what you would type to the agent when you want it. Claude writes `SKILL.md` (and `references/` files when the detail is long) plus a set of test prompts that should and should not trigger it. You edit the draft, Rigbox checks the name, description and that no key slipped in, and saves it for Claude Code, Codex, or both. The save is in History and can be undone. A skill you already have opens in the Studio from the Library: one you made (Edit in Studio) is saved over its own folder, with the old version kept whole in Rigbox's trash for undo, and any files the Studio does not edit (scripts, assets) left as they are; one installed from elsewhere (Copy to Studio) opens as a copy to save as a new skill, since an update would overwrite edits to the original. Sent to the model: only what you typed and the name and description of the skills you already have, so the new one does not overlap them.

A skill you make gets a version in its frontmatter (`metadata.version`, 1.0.0 when first saved), and each save of an edit counts it up by one patch, unless you set the version yourself. The Library and the Studio show it.

![Skill Studio: a new skill's SKILL.md in the editor, its files, and the test prompts beside it](screenshots/studio.png)

**Improve with AI.** In the Studio's editor, say what should change (or pick a preset, such as making the description fit the test prompts). The model proposes a revision with a reason for each change, shown as a diff, and the test prompts are scored before and after: the model is asked, for each prompt, which installed skill an agent would pick, judging only from names and descriptions. Nothing changes until you apply the proposal, and nothing is written until you save, so the usual undo still works. Sent to the model: the skill's `SKILL.md`, its `references/` files, its test prompts, what you asked, and (for the score) the name and description of the skills you already have.

![Improve with AI: the proposed change as a diff, the test prompts scored before and after, and a reason for each change](screenshots/studio-improve.png)

The score is the model's judgement of which skill an agent would pick, not a run of the agent itself, so read it as a guide.
