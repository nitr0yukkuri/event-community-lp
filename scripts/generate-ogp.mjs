// Prefer the checked-in social card; otherwise draw a dependency-free fallback PNG.
import { deflateSync } from 'node:zlib';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
if (existsSync('public/ogp-source.png')) {
  copyFileSync('public/ogp-source.png', 'public/ogp.png');
  console.log('OGP PNG copied from source asset');
  process.exit(0);
}
const W = 1200,
  H = 630,
  bg = [23, 23, 23],
  accent = [255, 255, 255],
  muted = [166, 166, 166],
  line = [58, 58, 58],
  white = [244, 244, 244];
const rgb = Buffer.alloc(W * H * 3);
for (let i = 0; i < rgb.length; i += 3) {
  rgb[i] = bg[0];
  rgb[i + 1] = bg[1];
  rgb[i + 2] = bg[2];
}
function rect(x, y, w, h, c) {
  for (let yy = Math.max(0, y); yy < Math.min(H, y + h); yy++)
    for (let xx = Math.max(0, x); xx < Math.min(W, x + w); xx++) {
      const i = (yy * W + xx) * 3;
      rgb[i] = c[0];
      rgb[i + 1] = c[1];
      rgb[i + 2] = c[2];
    }
}
function dot(x, y, r, c) {
  for (let yy = -r; yy <= r; yy++)
    for (let xx = -r; xx <= r; xx++) if (xx * xx + yy * yy <= r * r) rect(x + xx, y + yy, 1, 1, c);
}
const glyphs = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
};
function text(s, x, y, k, c) {
  for (const ch of s) {
    const g = glyphs[ch];
    if (g)
      for (let r = 0; r < 7; r++)
        for (let col = 0; col < 5; col++)
          if (g[r][col] === '1') rect(x + col * k, y + r * k, k, k, c);
    x += k * 6;
  }
}
rect(50, 50, W - 100, 2, line);
rect(50, H - 52, W - 100, 2, line);
rect(50, 50, 2, H - 100, line);
rect(W - 52, 50, 2, H - 100, line);
for (let x = 750; x < 1150; x += 36) rect(x, 52, 1, H - 104, [34, 34, 34]);
for (let y = 70; y < 580; y += 36) rect(750, y, 400, 1, [34, 34, 34]);
for (let i = 0; i < 145; i++) {
  const a = i * 2.399963,
    r = 25 + 190 * Math.sqrt((i + 0.5) / 145);
  dot(
    Math.round(960 + Math.cos(a) * r),
    Math.round(315 + Math.sin(a) * r * 0.94),
    2 + (i % 4),
    i % 5 === 0 ? accent : [112, 112, 112],
  );
}
for (let a = 0; a < 360; a += 3) {
  const rad = (a * Math.PI) / 180;
  dot(Math.round(960 + Math.cos(rad) * 204), Math.round(315 + Math.sin(rad) * 204), 1, line);
}
rect(78, 85, 47, 47, accent);
text('E', 90, 94, 4, bg);
rect(114, 118, 4, 4, bg);
text('EVENT SHARE', 142, 94, 4, muted);
text('TECH', 78, 205, 14, white);
text('EVENTS', 78, 320, 14, accent);
text('COMMUNITY', 78, 456, 7, white);
rect(78, 552, 235, 4, accent);
function crc32(data) {
  let crc = 0xffffffff;
  for (const b of data) {
    crc ^= b;
    for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(name, data) {
  const tag = Buffer.from(name),
    out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  tag.copy(out, 4);
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([tag, data])), 8 + data.length);
  return out;
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;
ihdr[9] = 2;
const scan = Buffer.alloc(H * (W * 3 + 1));
for (let y = 0; y < H; y++) rgb.copy(scan, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3);
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(scan, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
mkdirSync('public', { recursive: true });
writeFileSync('public/ogp.png', png);
console.log('OGP PNG generated:', png.length, 'bytes');
