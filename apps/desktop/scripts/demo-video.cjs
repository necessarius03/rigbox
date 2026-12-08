// Turns the frames of the capture `demo` scenario into an MP4 for posts: 3840x2176, the window on a
// soft colour backdrop, each step's caption above it, and an end card. Drawn at twice the size of the
// frames: H.264 keeps colour at half the resolution, so at 1x small coloured text and icons come out
// washed out. Encoded by Chromium's own MediaRecorder,
// so nothing else needs installing. It plays in real time, so it takes as long as the video.
// Usage (from apps/desktop): npx electron scripts/demo-video.cjs <capture folder> <out.mp4>
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const [src, out] = process.argv.slice(2).map((p) => path.resolve(p));
if (!src || !out) throw new Error('usage: npx electron scripts/demo-video.cjs <capture folder> <out.mp4>');

const page = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000"><canvas id="c" width="3840" height="2176"></canvas><script>
const fs = require('node:fs');
const SRC = ${JSON.stringify(src)}, OUT = ${JSON.stringify(out)}, ICON = ${JSON.stringify(path.resolve(__dirname, '../build/icons/512.png'))};
// 1088, not 1080: H.264 codes 16-pixel blocks, and this encoder leaves a green row under a cropped 1080.
// Laid out at 1920x1088, drawn at twice that. The window keeps the frames' own size, centred, with the
// caption in the band above it: capture with SKM_SIZE=1480x944 SKM_DEMO_ZOOM=1.3 for a window that
// fills the frame, so thin lines still show when the video is played small.
const S = 2, W = 1920 * S, H = 1088 * S, R = 10 * S, FPS = 30;
let WX, WY, WW, WH;
const url = (f) => 'file:///' + f.split(String.fromCharCode(92)).join('/');
const frames = JSON.parse(fs.readFileSync(SRC + '/frames.json', 'utf8'));
const load = (u) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = u; });
const c = document.getElementById('c'), g = c.getContext('2d');
const SANS = '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';

// A soft wash of colour, like a product film's backdrop: large blurred blobs on a pale ground, drawn once.
const bg = document.createElement('canvas'); bg.width = W; bg.height = H;
(() => {
  const b = bg.getContext('2d');
  b.fillStyle = '#f2f1f7'; b.fillRect(0, 0, W, H);
  b.filter = 'blur(' + 140 * S + 'px)';
  for (const [x, y, r, col] of [
    [0.08, 0.12, 0.42, 'rgba(140,180,250,.5)'], [0.92, 0.08, 0.38, 'rgba(195,175,250,.45)'],
    [0.98, 0.85, 0.45, 'rgba(250,185,205,.42)'], [0.05, 0.95, 0.42, 'rgba(250,210,175,.45)'],
    [0.5, 1.05, 0.35, 'rgba(170,220,212,.35)'],
  ]) { b.fillStyle = col; b.beginPath(); b.arc(x * W, y * H, r * W * 0.62, 0, Math.PI * 2); b.fill(); }
})();
function backdrop() { g.drawImage(bg, 0, 0); }
function rounded(x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
function windowShot(img) {
  g.save(); g.shadowColor = 'rgba(30,34,60,.28)'; g.shadowBlur = 70 * S; g.shadowOffsetY = 24 * S;
  rounded(WX, WY, WW, WH, R); g.fillStyle = '#fff'; g.fill(); g.restore();
  g.save(); rounded(WX, WY, WW, WH, R); g.clip(); g.imageSmoothingEnabled = false; g.drawImage(img, WX, WY, WW, WH); g.restore();
  rounded(WX + .5, WY + .5, WW - 1, WH - 1, R); g.strokeStyle = 'rgba(120,126,140,.4)'; g.lineWidth = S; g.stroke();
}
function caption(text, alpha) {
  if (!text) return;
  g.save(); g.globalAlpha = alpha; g.fillStyle = '#1d1d1f'; g.font = '600 ' + Math.min(48 * S, Math.round(WY * 0.5)) + 'px ' + SANS; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, W / 2, WY / 2 + 2 * S); g.restore();
}
function endCard(icon, alpha) {
  backdrop(); g.save(); g.globalAlpha = alpha; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.drawImage(icon, W / 2 - 90 * S, 250 * S, 180 * S, 180 * S);
  g.fillStyle = '#1d1d1f'; g.font = '700 ' + 104 * S + 'px ' + SANS; g.fillText('Rigbox', W / 2, 560 * S);
  g.fillStyle = '#3a3f4c'; g.font = '400 ' + 38 * S + 'px ' + SANS; g.fillText('Free and open source  ·  Windows, macOS, Linux', W / 2, 640 * S);
  g.fillStyle = '#0066cc'; g.font = '600 ' + 44 * S + 'px ' + SANS; g.fillText('github.com/necessarius03/rigbox', W / 2, 730 * S);
  g.restore();
}

(async () => {
  console.log('LOAD ' + frames.length);
  const imgs = await Promise.all(frames.map((f) => load(url(SRC + '/frames/' + f.file))));
  WW = imgs[0].naturalWidth * S; WH = imgs[0].naturalHeight * S;
  WX = Math.round((W - WW) / 2); WY = H - WH - Math.max(24 * S, Math.round((H - WH) * 0.22));
  console.log('LOADED');
  const icon = await load(url(ICON));
  // The timeline: when each frame starts, then a short fade to the end card.
  let t = 0; const starts = frames.map((f) => { const s = t; t += f.ms; return s; });
  const total = t, FADE = 400, END = 3600, ALL = total + END;
  const changed = frames.map((f, i) => (i === 0 || f.caption !== frames[i - 1].caption ? starts[i] : null));
  const capStart = (i) => { for (let k = i; k >= 0; k--) if (changed[k] !== null) return changed[k]; return 0; };
  const draw = (ms) => {
    if (ms >= total) {
      const a = Math.min(1, (ms - total) / FADE);
      backdrop(); g.globalAlpha = 1 - a; windowShot(imgs[imgs.length - 1]); g.globalAlpha = 1; endCard(icon, a); return;
    }
    let i = 0; while (i + 1 < frames.length && starts[i + 1] <= ms) i++;
    backdrop(); windowShot(imgs[i]);
    caption(frames[i].caption, Math.min(1, (ms - capStart(i)) / 300));
  };
  const type = ['video/mp4;codecs=avc1.640033', 'video/mp4;codecs=avc1.640034', 'video/mp4;codecs=avc1', 'video/mp4'].find((x) => MediaRecorder.isTypeSupported(x));
  if (!type) { console.log('NO_MP4'); window.close(); return; }
  draw(0);
  const stream = c.captureStream(FPS);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 30_000_000 });
  const parts = []; rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  rec.onstop = async () => {
    // MediaRecorder writes a fragmented MP4 whose header says 0 seconds: make it a plain one.
    const { remux } = require(${JSON.stringify(path.join(__dirname, 'mp4-remux.cjs'))});
    fs.writeFileSync(OUT, remux(Buffer.from(await new Blob(parts).arrayBuffer())).out);
    console.log('DONE ' + type + ' ' + (ALL / 1000).toFixed(1) + 's');
    window.close();
  };
  rec.start(1000);
  console.log('REC ' + type);
  const t0 = performance.now();
  const tick = () => { const ms = performance.now() - t0; draw(Math.min(ms, ALL)); if (ms < ALL) setTimeout(tick, 1000 / FPS / 2); else setTimeout(() => rec.stop(), 300); };
  tick();
})().catch((e) => { console.log('ERR ' + e.stack); window.close(); });
</script>`;

app.whenReady().then(async () => {
  const html = path.join(src, 'video.html');
  fs.writeFileSync(html, page);
  const win = new BrowserWindow({ show: false, width: 1920, height: 1088, webPreferences: { nodeIntegration: true, contextIsolation: false, webSecurity: false, backgroundThrottling: false } });
  win.webContents.on('console-message', (e, _level, message) => console.log(message ?? e.message));
  win.on('closed', () => app.quit());
  await win.loadFile(html);
});
