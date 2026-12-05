// Renders build/icon.svg (and build/icon-mac.svg) into the app's icon files:
//   build/icon.png (512), build/icons/<size>.png, build/icon.ico, build/icon.icns.
// Run with: npm run icons -w @rigbox/desktop. Uses Electron's own renderer, so no extra tools.
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

const dir = path.join(__dirname, '..', 'build');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.disableHardwareAcceleration();

let win;
async function render(svgFile, size) {
  // One offscreen page; each size is drawn into it and captured from the top-left corner.
  if (!win) {
    win = new BrowserWindow({ width: 1024, height: 1024, show: false, frame: false, transparent: true, useContentSize: true, webPreferences: { offscreen: true } });
    await win.loadURL('data:text/html,' + encodeURIComponent('<html><body style="margin:0;background:transparent;overflow:hidden"><div id="i"></div></body></html>'));
  }
  const svg = fs.readFileSync(path.join(dir, svgFile), 'utf8').replace('<svg ', `<svg width="${size}" height="${size}" style="display:block" `);
  await win.webContents.executeJavaScript(`document.getElementById('i').innerHTML = ${JSON.stringify(svg)}; new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  const img = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  const { width } = img.getSize();
  return (width === size ? img : img.resize({ width: size, height: size, quality: 'best' })).toPNG();
}

// ICO with PNG entries (Windows Vista and later read these).
function ico(entries) {
  const head = Buffer.alloc(6 + 16 * entries.length);
  head.writeUInt16LE(0, 0);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(entries.length, 4);
  let offset = head.length;
  entries.forEach(([size, png], i) => {
    const o = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, o);
    head.writeUInt8(size >= 256 ? 0 : size, o + 1);
    head.writeUInt16LE(1, o + 4);
    head.writeUInt16LE(32, o + 6);
    head.writeUInt32LE(png.length, o + 8);
    head.writeUInt32LE(offset, o + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...entries.map(([, png]) => png)]);
}

// ICNS with PNG entries, by OSType.
function icns(entries) {
  const chunks = entries.map(([type, png]) => {
    const h = Buffer.alloc(8);
    h.write(type, 0, 'ascii');
    h.writeUInt32BE(png.length + 8, 4);
    return Buffer.concat([h, png]);
  });
  const body = Buffer.concat(chunks);
  const h = Buffer.alloc(8);
  h.write('icns', 0, 'ascii');
  h.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([h, body]);
}

app.whenReady().then(async () => {
  fs.mkdirSync(path.join(dir, 'icons'), { recursive: true });
  const sizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
  const png = {};
  for (const s of sizes) {
    png[s] = await render('icon.svg', s);
    fs.writeFileSync(path.join(dir, 'icons', `${s}.png`), png[s]);
  }
  fs.writeFileSync(path.join(dir, 'icon.png'), png[512]);
  fs.writeFileSync(path.join(dir, 'icon.ico'), ico([16, 24, 32, 48, 64, 128, 256].map((s) => [s, png[s]])));
  const mac = {};
  for (const s of [16, 32, 64, 128, 256, 512, 1024]) mac[s] = await render('icon-mac.svg', s);
  fs.writeFileSync(
    path.join(dir, 'icon.icns'),
    icns([['icp4', mac[16]], ['icp5', mac[32]], ['icp6', mac[64]], ['ic07', mac[128]], ['ic08', mac[256]], ['ic09', mac[512]], ['ic10', mac[1024]], ['ic11', mac[32]], ['ic12', mac[64]], ['ic13', mac[256]], ['ic14', mac[512]]]),
  );
  console.log('icons written to', dir);
  win?.destroy();
  app.quit();
});
