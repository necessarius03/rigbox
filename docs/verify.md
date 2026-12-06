# Check your download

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
