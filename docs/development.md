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
SKM_CAPTURE=<output-folder> SKM_HOME=<demo-folder> SKM_SCENARIO=demo SKM_DEMO_SLOW=1 npx electron .
python scripts/demo-gif.py <output-folder> ../../docs/demo.gif 1100 win
```

`SKM_DEMO_SLOW=1` keeps the quick pace for the GIF; without it each step is shown longer, for a video people watch once. The frames make a video for posts: a 3840x2176 MP4 (twice the frame size, so H.264 keeps the colour of small text) on a soft colour backdrop, with a caption for each step and an end card, encoded by Chromium itself (it plays in real time, about 75 seconds):

```sh
SKM_CAPTURE=<output-folder> SKM_HOME=<demo-folder> SKM_SCENARIO=demo SKM_SIZE=1480x944 SKM_DEMO_ZOOM=1.3 npx electron .
npx electron scripts/demo-video.cjs <output-folder> <out.mp4>
```

`SKM_SIZE` and `SKM_DEMO_ZOOM` make the window fill the frame with the interface at 1.3x, still sharp: a video in a feed is shown small, and at 1x the thin lines between rows disappear.

## Social preview

`docs/social/preview.png` is the image GitHub shows when the repository is shared (Settings > General > Social preview). Remake it after new screenshots with `python scripts/social-preview.py` from `apps/desktop`, then upload it there again: GitHub has no API for it.
