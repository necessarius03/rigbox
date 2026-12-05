# Security

Rigbox runs command-line tools on your machine and installs code written by other people, so security reports matter here.

## Reporting a problem

Please report vulnerabilities privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue for a security problem.

Include what you found, how to reproduce it, and what an attacker could do with it. You should get a first reply within a week.

## In scope

- A way for a package, a marketplace entry, a skills.sh response or a file name to make Rigbox run a command, write a file or open a path it should not.
- A way for the renderer to get the main process to act outside the requests it validates.
- Undo or backup steps that lose or overwrite data they should keep.
- A static-scan rule that misses something it is meant to catch, when the miss is easy to exploit.

## Not in scope

- A package that is malicious but shows its behaviour plainly in the review screen. Rigbox shows you the files and the scan; it does not promise a package is safe. The static scan only matches text patterns and runs nothing.
- Problems in Claude Code, Codex, the skills CLI or skills.sh themselves. Report those to their maintainers.
