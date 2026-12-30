// Renders the Baant mark (two overlapping circles) to PNG with no dependencies.
// Run: node scripts/gen-icons.mjs
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

const INK = [28, 25, 23];
const GOLD = [245, 165, 36];
const PAPER = [251, 247, 240];

function crc32(buf) {
  let c;
  let crc = ~0;
  for (const byte of buf) {
    c = (crc ^ byte) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function mix(a, b, t) {
  return a.map((v, i) => Math.round(v * (1 - t) + b[i] * t));
}

function render(size, { maskable }) {
  // Maskable icons keep the mark inside the central 80% safe zone and fill the whole square.
  const scale = maskable ? 0.62 : 1;
  const radius = 112 / 512;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const samples = 3;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let acc = [0, 0, 0];
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const u = (x + (sx + 0.5) / samples) / size;
          const v = (y + (sy + 0.5) / samples) / size;
          // Outside the rounded square: paper color (icon background shows through on the page).
          let inside = true;
          if (!maskable) {
            const cx = Math.min(Math.max(u, radius), 1 - radius);
            const cy = Math.min(Math.max(v, radius), 1 - radius);
            inside = Math.hypot(u - cx, v - cy) <= radius;
          }
          let color = inside ? INK : PAPER;
          if (inside) {
            const mu = (u - 0.5) / scale + 0.5;
            const mv = (v - 0.5) / scale + 0.5;
            const left = Math.hypot(mu - 200 / 512, mv - 0.5) <= 104 / 512;
            const right = Math.hypot(mu - 312 / 512, mv - 0.5) <= 104 / 512;
            if (left && right) color = INK;
            else if (left) color = GOLD;
            else if (right) color = mix(INK, PAPER, 0.92);
          }
          acc = acc.map((a, i) => a + color[i]);
        }
      }
      const n = samples * samples;
      const o = y * (size * 3 + 1) + 1 + x * 3;
      raw[o] = Math.round(acc[0] / n);
      raw[o + 1] = Math.round(acc[1] / n);
      raw[o + 2] = Math.round(acc[2] / n);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('public/icons', { recursive: true });
writeFileSync('public/icons/icon-192.png', render(192, { maskable: false }));
writeFileSync('public/icons/icon-512.png', render(512, { maskable: false }));
writeFileSync('public/icons/icon-maskable-512.png', render(512, { maskable: true }));
console.log('Icons written to public/icons');
