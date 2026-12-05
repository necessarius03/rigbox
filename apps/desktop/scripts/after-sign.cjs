// After the Windows installer is signed its bytes change, so the update metadata built with it no
// longer matches: electron-updater would refuse the download. This rebuilds the installer's
// .blockmap and puts its new sha512 and size in latest.yml.
// Usage: node scripts/after-sign.cjs <dist folder>
const fs = require('node:fs');
const path = require('node:path');
const { buildBlockMap } = require('app-builder-lib/out/targets/blockmap/blockmap');

async function main() {
  const dist = path.resolve(process.argv[2] ?? 'dist');
  const ymlFile = path.join(dist, 'latest.yml');
  let yml = fs.readFileSync(ymlFile, 'utf8');
  const name = /^path: (.+)$/m.exec(yml)?.[1]?.trim();
  if (!name) throw new Error('latest.yml has no path');
  const file = path.join(dist, name);
  const { sha512, size } = await buildBlockMap(file, 'gzip', `${file}.blockmap`);
  // One installer: every sha512 and size in the file are this installer's.
  yml = yml.replace(/^(\s*sha512: ).+$/gm, (_, k) => k + sha512).replace(/^(\s*size: ).+$/gm, (_, k) => k + size);
  fs.writeFileSync(ymlFile, yml);
  console.log(`${name}: ${size} bytes, sha512 ${sha512}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
