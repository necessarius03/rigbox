// Turns the frames of the capture `demo` scenario into an MP4 for posts: 1920x1088, the window on a
// backdrop, each step's caption above it, and an end card. Encoded by Chromium's own MediaRecorder,
// so nothing else needs installing. It plays in real time, so it takes as long as the video.
// Usage (from apps/desktop): npx electron scripts/demo-video.cjs <capture folder> <out.mp4>
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const [src, out] = process.argv.slice(2).map((p) => path.resolve(p));
if (!src || !out) throw new Error('usage: npx electron scripts/demo-video.cjs <capture folder> <out.mp4>');

const page = `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#000"><canvas id="c" width="1920" height="1088"></canvas><script>
const fs = require('node:fs');
const SRC = ${JSON.stringify(src)}, OUT = ${JSON.stringify(out)}, ICON = ${JSON.stringify(path.resolve(__dirname, '../build/icons/512.png'))};
// 1088, not 1080: H.264 codes 16-pixel blocks, and this encoder leaves a green row under a cropped 1080.
const W = 1920, H = 1088, WX = 280, WY = 164, WW = 1360, WH = 880, R = 8, FPS = 30;
const url = (f) => 'file:///' + f.split(String.fromCharCode(92)).join('/');
const frames = JSON.parse(fs.readFileSync(SRC + '/frames.json', 'utf8'));
const load = (u) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = u; });
const c = document.getElementById('c'), g = c.getContext('2d');
const SANS = '"Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif';

function backdrop() {
  const grad = g.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#e8edf7'); grad.addColorStop(1, '#ccd6ea');
  g.fillStyle = grad; g.fillRect(0, 0, W, H);
}
function rounded(x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }
function windowShot(img) {
  g.save(); g.shadowColor = 'rgba(40,48,70,.35)'; g.shadowBlur = 50; g.shadowOffsetY = 18;
  rounded(WX, WY, WW, WH, R); g.fillStyle = '#fff'; g.fill(); g.restore();
  g.save(); rounded(WX, WY, WW, WH, R); g.clip(); g.drawImage(img, WX, WY, WW, WH); g.restore();
  rounded(WX + .5, WY + .5, WW - 1, WH - 1, R); g.strokeStyle = 'rgba(120,126,140,.55)'; g.lineWidth = 1; g.stroke();
}
function caption(text, alpha) {
  if (!text) return;
  g.save(); g.globalAlpha = alpha; g.fillStyle = '#1d1d1f'; g.font = '600 46px ' + SANS; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, W / 2, WY / 2 + 4); g.restore();
}
function endCard(icon, alpha) {
  backdrop(); g.save(); g.globalAlpha = alpha; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.drawImage(icon, W / 2 - 90, 250, 180, 180);
  g.fillStyle = '#1d1d1f'; g.font = '700 104px ' + SANS; g.fillText('Rigbox', W / 2, 560);
  g.fillStyle = '#484e5e'; g.font = '400 38px ' + SANS; g.fillText('Free and open source  ·  Windows, macOS, Linux', W / 2, 640);
  g.fillStyle = '#0a66d8'; g.font = '600 44px ' + SANS; g.fillText('github.com/necessarius03/rigbox', W / 2, 730);
  g.restore();
}

(async () => {
  console.log('LOAD ' + frames.length);
  const imgs = await Promise.all(frames.map((f) => load(url(SRC + '/frames/' + f.file))));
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
  const type = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1', 'video/mp4'].find((x) => MediaRecorder.isTypeSupported(x));
  if (!type) { console.log('NO_MP4'); window.close(); return; }
  draw(0);
  const stream = c.captureStream(FPS);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 10_000_000 });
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
  const win = new BrowserWindow({ show: false, width: 1920, height: 1080, webPreferences: { nodeIntegration: true, contextIsolation: false, webSecurity: false, backgroundThrottling: false } });
  win.webContents.on('console-message', (e, _level, message) => console.log(message ?? e.message));
  win.on('closed', () => app.quit());
  await win.loadFile(html);
});
