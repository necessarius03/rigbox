# Development notes

For running from source and the scripts, see [Run from source](../README.md#run-from-source).

## Builds from CI

Each push to `main` and each pull request also builds installers, kept for 7 days under the **Artifacts** of that run in the Actions tab.

## Screenshots and the demo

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

The same frames make a video for posts: 1920x1088 MP4 with a caption for each step and an end card, encoded by Chromium itself (it plays in real time, about 35 seconds):

```sh
npx electron scripts/demo-video.cjs <output-folder> <out.mp4>
```

## Social preview

`docs/social/preview.png` is the image GitHub shows when the repository is shared (Settings > General > Social preview). Remake it after new screenshots with `python scripts/social-preview.py` from `apps/desktop`, then upload it there again: GitHub has no API for it.
