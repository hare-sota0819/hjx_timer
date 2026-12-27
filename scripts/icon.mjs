// Draws the app icon: a plan's capsule on the day's line, marked from the top as far as it has
// been worked on. Writes the macOS iconset PNGs (which scripts/icon-win.mjs turns into the
// Windows .ico) and the web app's icons. Uses only Node built-ins: node scripts/icon.mjs
import fs from 'node:fs';
import zlib from 'node:zlib';

const INK = [0x16, 0x16, 0x16],
  EDGE = [0x30, 0x30, 0x30],
  LINE = [0x48, 0x48, 0x48],
  BODY = [0x5a, 0x5a, 0x58],
  MARK = [0xf7, 0xec, 0x35];

// Inside a rounded rectangle, in the 1024 square the icon is designed on.
const round = (x, y, left, top, right, bottom, radius) => {
  if (x < left || x > right || y < top || y > bottom) return false;
  const cx = x < left + radius ? left + radius : x > right - radius ? right - radius : x,
    cy = y < top + radius ? top + radius : y > bottom - radius ? bottom - radius : y;
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
};

/** The colour at a point, or null outside the icon. `bleed` fills the square for the web. */
function at(x, y, bleed, scale) {
  if (!bleed && !round(x, y, 24, 24, 1000, 1000, 220)) return null;
  // The drawing, shrunk about the centre where a mask may crop the square.
  const u = 512 + (x - 512) / scale,
    v = 512 + (y - 512) / scale;
  const cap = [354, 232, 670, 792];
  if (round(u, v, ...cap, 158)) return v <= 580 ? MARK : BODY;
  // The line stops short of the capsule.
  if (round(u, v, cap[0] - 18, cap[1] - 18, cap[2] + 18, cap[3] + 18, 176)) return INK;
  if (round(u, v, 495, 112, 529, 912, 17)) return LINE;
  if (!bleed && !round(x, y, 30, 30, 994, 994, 214)) return EDGE;
  return INK;
}

function draw(size, { bleed = false, scale = 1 } = {}) {
  const n = size >= 256 ? 3 : 5,
    out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++)
    for (let px = 0; px < size; px++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let sy = 0; sy < n; sy++)
        for (let sx = 0; sx < n; sx++) {
          const c = at(
            ((px + (sx + 0.5) / n) * 1024) / size,
            ((py + (sy + 0.5) / n) * 1024) / size,
            bleed,
            scale,
          );
          if (!c) continue;
          r += c[0];
          g += c[1];
          b += c[2];
          a++;
        }
      const i = (py * size + px) * 4;
      if (!a) continue;
      out[i] = Math.round(r / a);
      out[i + 1] = Math.round(g / a);
      out[i + 2] = Math.round(b / a);
      out[i + 3] = Math.round((a * 255) / (n * n));
    }
  return out;
}

const table = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function chunk(type, body) {
  const head = Buffer.alloc(8),
    tail = Buffer.alloc(4);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'latin1');
  let crc = 0xffffffff;
  for (const byte of Buffer.concat([head.subarray(4), body]))
    crc = table[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
  return Buffer.concat([head, body, tail]);
}
/** An 8-bit RGBA PNG, the kind scripts/icon-win.mjs reads. */
function png(size, rgba) {
  const header = Buffer.alloc(13),
    rows = Buffer.alloc((size * 4 + 1) * size);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  for (let y = 0; y < size; y++)
    rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const set = 'assets/Focusdesk.iconset';
fs.mkdirSync(set, { recursive: true });
for (const size of [16, 32, 64, 128, 256, 512, 1024]) {
  const file = png(size, draw(size));
  if (size <= 512 && size !== 64) fs.writeFileSync(`${set}/icon_${size}x${size}.png`, file);
  if (size >= 32 && size !== 128)
    fs.writeFileSync(`${set}/icon_${size / 2}x${size / 2}@2x.png`, file);
}
// The web app: the square filled to its edges, since a phone cuts the corners itself.
fs.mkdirSync('web/public/icons', { recursive: true });
for (const size of [180, 192, 512])
  fs.writeFileSync(`web/public/icons/icon-${size}.png`, png(size, draw(size, { bleed: true })));
fs.writeFileSync(
  'web/public/icons/maskable-512.png',
  png(512, draw(512, { bleed: true, scale: 0.8 })),
);
console.log(`${set} (16–1024px), web/public/icons`);
