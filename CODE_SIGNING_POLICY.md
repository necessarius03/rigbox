# Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

This covers the Windows builds of Rigbox (`Rigbox-<version>-win-x64.exe` and the `Rigbox.exe` it installs). The macOS and Linux builds are not signed by SignPath.

## What gets signed

- Only files built from this repository's source by the [Release workflow](.github/workflows/release.yml) on GitHub-hosted runners, from a version tag on `main`.
- Only Rigbox's own executables. Third-party files that ship with Electron keep the signatures, or lack of them, that their makers gave them.
- Each signing request is approved by hand before it is signed. Nothing is signed from a pull request, a branch other than `main`, or a local build.
- The SignPath artifact configurations are kept in [`.signpath/artifact-configurations`](.signpath/artifact-configurations).

## Team roles

Rigbox has one maintainer, who holds every role:

- **Committers and reviewers:** [@necessarius03](https://github.com/necessarius03). Changes from anyone else come as pull requests and are reviewed before they are merged.
- **Approvers:** [@necessarius03](https://github.com/necessarius03) approves each signing request.

Everyone in these roles uses multi-factor authentication for GitHub and SignPath.

## Privacy

Rigbox sends no telemetry and transfers no information to other networked systems unless the person using it asks for it. What it does reach, and when:

- **skills.sh** when you search, preview or install a skill from it.
- **GitHub** (`api.github.com`, `raw.githubusercontent.com`) to check for a newer Rigbox and for changes to the repositories your skills.sh skills came from (only repository names are sent), to read a skill's files for the review before an update, and to list the skills in a repository you paste into Explore. The automatic daily check can be turned off in Settings.
- **GitHub, as the Rigbox GitHub App**, only after you sign in, when you publish one of your own skills: the files you reviewed go to a repository you let the app write to. The app can read and write contents in those repositories and nothing else.
- **Claude or OpenAI**, when you ask the Skill Studio to write a skill: what you typed, and the name and description of the skills you already have. You choose the route in Settings: the Claude Code CLI or the Codex CLI installed on your machine, on your own login (Rigbox does not read your credentials), or the Claude API (`api.anthropic.com`) with your own key. It is then under Anthropic's or OpenAI's privacy policy.
- **The CLIs it runs** for you (`claude`, `codex`, `npx skills`) reach their own servers, under their own privacy policies.

Everything else stays on your machine: see [What it touches on your machine](README.md#what-it-touches-on-your-machine).

## Uninstalling

The Windows installer adds Rigbox to **Settings → Apps → Installed apps**, where it can be uninstalled. Your data in `%APPDATA%\Rigbox` is left in place; delete that folder to remove it too.

## Reporting a problem

If a signed Rigbox file behaves in a way this page does not describe, please [open an issue](https://github.com/necessarius03/rigbox/issues/new).
