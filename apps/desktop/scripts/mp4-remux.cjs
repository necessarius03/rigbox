// Rewrites a fragmented MP4 (what Chromium's MediaRecorder makes: an empty moov, then moof+mdat
// pairs, and a duration of 0 in the header) as a plain one: every sample in one mdat, the sample
// tables filled in, the real duration in mvhd/tkhd/mdhd, and the moov first so it can play while
// it downloads. Sites that read the header (Reddit, X) otherwise see a 0-second video.
// One video track, as demo-video.cjs records. Usage: node scripts/mp4-remux.cjs <in.mp4> <out.mp4>
const fs = require('node:fs');

function boxes(buf, start = 0, end = buf.length) {
  const out = [];
  for (let at = start; at + 8 <= end; ) {
    let size = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    let head = 8;
    if (size === 1) { size = Number(buf.readBigUInt64BE(at + 8)); head = 16; }
    if (size === 0) size = end - at;
    out.push({ type, at, size, body: at + head, end: at + size });
    at += size;
  }
  return out;
}
const child = (buf, box, type) => boxes(buf, box.body, box.end).find((b) => b.type === type);
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
};
const full = (type, version, flags, ...parts) => {
  const vf = Buffer.alloc(4);
  vf.writeUInt32BE(((version & 0xff) << 24) | (flags & 0xffffff));
  return box(type, vf, ...parts);
};
const u32 = (...xs) => { const b = Buffer.alloc(4 * xs.length); xs.forEach((x, i) => b.writeUInt32BE(x >>> 0, 4 * i)); return b; };
const i32 = (...xs) => { const b = Buffer.alloc(4 * xs.length); xs.forEach((x, i) => b.writeInt32BE(x, 4 * i)); return b; };

/** mvhd, tkhd and mdhd with a new duration (version 0 or 1 of each). */
function withDuration(buf, b, duration) {
  const out = Buffer.from(buf.subarray(b.at, b.end));
  const v = out[b.body - b.at];
  const base = b.body - b.at + 4;
  // mvhd/mdhd: times, timescale, duration. tkhd: times, track id, reserved, duration.
  const off = b.type === 'tkhd' ? (v === 1 ? base + 24 : base + 16) : v === 1 ? base + 20 : base + 12;
  if (v === 1) out.writeBigUInt64BE(BigInt(duration), off);
  else out.writeUInt32BE(duration, off);
  return out;
}

function remux(buf) {
  const top = boxes(buf);
  const moov = top.find((b) => b.type === 'moov');
  const traks = boxes(buf, moov.body, moov.end).filter((b) => b.type === 'trak');
  if (traks.length !== 1) throw new Error(`expected one track, found ${traks.length}`);
  const trak = traks[0];
  const tkhd = child(buf, trak, 'tkhd');
  const mdia = child(buf, trak, 'mdia');
  const mdhd = child(buf, mdia, 'mdhd');
  const minf = child(buf, mdia, 'minf');
  const stbl = child(buf, minf, 'stbl');
  const stsd = child(buf, stbl, 'stsd');
  const mdhdV = buf[mdhd.body];
  const mediaScale = buf.readUInt32BE(mdhd.body + 4 + (mdhdV === 1 ? 16 : 8));
  const mvhd = child(buf, moov, 'mvhd');
  const mvhdV = buf[mvhd.body];
  const movieScale = buf.readUInt32BE(mvhd.body + 4 + (mvhdV === 1 ? 16 : 8));
  const mvex = child(buf, moov, 'mvex');
  const trex = mvex && child(buf, mvex, 'trex');
  const dflt = trex
    ? { duration: buf.readUInt32BE(trex.body + 12), size: buf.readUInt32BE(trex.body + 16), flags: buf.readUInt32BE(trex.body + 20) }
    : { duration: 0, size: 0, flags: 0 };

  // Every sample of every fragment, with where its bytes are.
  const samples = [];
  for (const moof of top.filter((b) => b.type === 'moof')) {
    for (const traf of boxes(buf, moof.body, moof.end).filter((b) => b.type === 'traf')) {
      const tfhd = child(buf, traf, 'tfhd');
      const tf = buf.readUInt32BE(tfhd.body) & 0xffffff;
      let p = tfhd.body + 8;
      let base = moof.at;
      const d = { ...dflt };
      if (tf & 0x1) { base = Number(buf.readBigUInt64BE(p)); p += 8; }
      if (tf & 0x2) p += 4;
      if (tf & 0x8) { d.duration = buf.readUInt32BE(p); p += 4; }
      if (tf & 0x10) { d.size = buf.readUInt32BE(p); p += 4; }
      if (tf & 0x20) { d.flags = buf.readUInt32BE(p); p += 4; }
      let at = base;
      for (const trun of boxes(buf, traf.body, traf.end).filter((b) => b.type === 'trun')) {
        const vf = buf.readUInt32BE(trun.body);
        const v = vf >>> 24, f = vf & 0xffffff;
        const count = buf.readUInt32BE(trun.body + 4);
        let q = trun.body + 8;
        if (f & 0x1) { at = base + buf.readInt32BE(q); q += 4; }
        let first = null;
        if (f & 0x4) { first = buf.readUInt32BE(q); q += 4; }
        for (let i = 0; i < count; i++) {
          const s = { duration: d.duration, size: d.size, flags: i === 0 && first !== null ? first : d.flags, cto: 0 };
          if (f & 0x100) { s.duration = buf.readUInt32BE(q); q += 4; }
          if (f & 0x200) { s.size = buf.readUInt32BE(q); q += 4; }
          if (f & 0x400) { s.flags = buf.readUInt32BE(q); q += 4; }
          if (f & 0x800) { s.cto = v === 0 ? buf.readUInt32BE(q) : buf.readInt32BE(q); q += 4; }
          s.at = at;
          at += s.size;
          samples.push(s);
        }
      }
    }
  }
  if (samples.length === 0) throw new Error('no samples');

  // The sample tables.
  const stts = [];
  for (const s of samples) {
    const last = stts[stts.length - 1];
    if (last && last[1] === s.duration) last[0]++;
    else stts.push([1, s.duration]);
  }
  const sync = samples.map((s, i) => (s.flags & 0x10000 ? 0 : i + 1)).filter(Boolean);
  const anyCto = samples.some((s) => s.cto !== 0);
  const ctts = [];
  for (const s of samples) {
    const last = ctts[ctts.length - 1];
    if (last && last[1] === s.cto) last[0]++;
    else ctts.push([1, s.cto]);
  }
  const mediaDuration = samples.reduce((t, s) => t + s.duration, 0);
  const movieDuration = Math.round((mediaDuration * movieScale) / mediaScale);

  const newStbl = (chunkOffset) =>
    box(
      'stbl',
      buf.subarray(stsd.at, stsd.end),
      full('stts', 0, 0, u32(stts.length), ...stts.map(([n, d]) => u32(n, d))),
      ...(anyCto ? [full('ctts', 1, 0, u32(ctts.length), ...ctts.map(([n, o]) => Buffer.concat([u32(n), i32(o)])))] : []),
      ...(sync.length < samples.length ? [full('stss', 0, 0, u32(sync.length), u32(...sync))] : []),
      full('stsc', 0, 0, u32(1, 1, samples.length, 1)),
      full('stsz', 0, 0, u32(0, samples.length), u32(...samples.map((s) => s.size))),
      full('stco', 0, 0, u32(1, chunkOffset)),
    );
  // Rebuilds a container, swapping some children and dropping others.
  const rebuild = (b, swap) =>
    box(b.type, ...boxes(buf, b.body, b.end).flatMap((c) => (c.type in swap ? (swap[c.type] ? [swap[c.type]()] : []) : [buf.subarray(c.at, c.end)])));
  const newMoov = (chunkOffset) =>
    rebuild(moov, {
      mvhd: () => withDuration(buf, mvhd, movieDuration),
      mvex: null,
      trak: () =>
        rebuild(trak, {
          tkhd: () => withDuration(buf, tkhd, movieDuration),
          mdia: () =>
            rebuild(mdia, {
              mdhd: () => withDuration(buf, mdhd, mediaDuration),
              minf: () => rebuild(minf, { stbl: () => newStbl(chunkOffset) }),
            }),
        }),
    });

  const ftyp = box('ftyp', Buffer.from('isom', 'latin1'), u32(512), Buffer.from('isomiso2avc1mp41', 'latin1'));
  const data = Buffer.concat(samples.map((s) => buf.subarray(s.at, s.at + s.size)));
  const moovLen = newMoov(0).length;
  const out = Buffer.concat([ftyp, newMoov(ftyp.length + moovLen + 8), box('mdat', data)]);
  return { out, seconds: mediaDuration / mediaScale, samples: samples.length, keyframes: sync.length };
}

module.exports = { remux };

if (require.main === module) {
  const [src, dst] = process.argv.slice(2);
  if (!src || !dst) throw new Error('usage: node scripts/mp4-remux.cjs <in.mp4> <out.mp4>');
  const r = remux(fs.readFileSync(src));
  fs.writeFileSync(dst, r.out);
  console.log(`${dst}: ${r.seconds.toFixed(2)} s, ${r.samples} frames, ${r.keyframes} keyframes`);
}
