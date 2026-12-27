// Draws the app icon: the timer's own block, close up. The time is on it in the app's numerals
// and a strip of the app's colour marks it from the left, with the numerals in ink where the
// mark has reached them and white where it has not, as the running timer shows them. Writes the
// macOS iconset PNGs (which scripts/icon-win.mjs turns into the Windows .ico) and the web app's
// icons. Uses only Node built-ins: node scripts/icon.mjs
import fs from 'node:fs';
import zlib from 'node:zlib';

// ':', '3' and '0' of Pretendard (src/assets/fonts, SIL Open Font License) at weight 700, in font
// units of 2048 to the em with y upward: [outline, advance].
const GLYPHS = {
  ':': [
    'M121 150Q122 195 144 234Q166 272 205 294Q244 316 289 316Q334 316 372 294Q411 272 434 234Q457 195 457 151Q457 106 434 67Q411 29 372 5Q334 -18 289 -18Q244 -18 205 5Q166 29 144 67Q122 106 122 151ZM121 912Q122 957 144 996Q166 1034 205 1056Q244 1078 289 1078Q334 1078 372 1056Q411 1034 434 996Q457 957 457 913Q457 868 434 829Q411 791 372 768Q334 744 289 744Q244 744 205 768Q166 791 144 829Q122 868 122 913Z',
    578,
  ],
  3: [
    'M99 408L402 408Q405 357 438 316Q471 275 527 252Q583 229 651 229Q722 229 780 255Q837 280 868 324Q899 369 898 426Q899 485 866 531Q833 577 771 602Q708 628 624 628L489 627L489 850L624 850Q695 850 751 875Q807 899 837 943Q867 987 866 1043Q867 1098 841 1140Q815 1183 766 1206Q717 1229 654 1229Q590 1229 537 1206Q484 1184 451 1142Q419 1101 416 1046L128 1045Q132 1169 201 1265Q270 1361 388 1414Q507 1468 654 1468Q803 1468 917 1415Q1031 1362 1094 1269Q1157 1176 1155 1061Q1157 982 1123 917Q1088 852 1025 811Q963 769 881 754L881 743Q987 730 1062 685Q1136 639 1174 568Q1212 497 1210 406Q1212 285 1140 188Q1068 90 940 35Q812 -20 651 -20Q493 -20 368 34Q243 88 172 186Q102 284 99 408Z',
    1309,
  ],
  0: [
    'M94 724Q95 959 165 1126Q234 1293 365 1381Q496 1468 676 1468Q856 1468 987 1381Q1118 1293 1188 1126Q1258 958 1258 724Q1258 488 1188 321Q1119 154 988 67Q857 -20 676 -20Q495 -20 365 67Q234 154 165 322Q95 489 95 724ZM950 724Q950 886 917 998Q884 1109 822 1165Q760 1221 676 1221Q592 1221 530 1165Q469 1109 435 998Q401 886 401 724Q401 561 435 449Q468 338 530 283Q592 228 676 228Q760 228 823 283Q885 338 918 449Q951 561 950 724Z',
    1352,
  ],
};

// The icon is designed on a square of 1024. What follows is in those units.
const EDGE = 652, // where the mark ends
  EM = 600, // the numerals' size
  TRACK = -30, // set close, as the timer sets them
  START = 42, // the colon starts at the left edge: the time runs on beyond it
  MID = 512;

/** An outline as closed runs of points, its curves cut into short lines. */
function contours(path) {
  const runs = [];
  let run, x, y;
  for (const [, op, rest] of path.matchAll(/([MLQZ])([^MLQZ]*)/g)) {
    const n = rest.trim() ? rest.trim().split(/\s+/).map(Number) : [];
    if (op === 'M') runs.push((run = [[(x = n[0]), (y = n[1])]]));
    else if (op === 'L') run.push([(x = n[0]), (y = n[1])]);
    else if (op === 'Q') {
      for (let i = 1; i <= 16; i++) {
        const t = i / 16,
          s = 1 - t;
        run.push([
          s * s * x + 2 * s * t * n[0] + t * t * n[2],
          s * s * y + 2 * s * t * n[1] + t * t * n[3],
        ]);
      }
      [x, y] = [n[2], n[3]];
    }
  }
  return runs;
}

// The numerals, filled once on a grid twice as fine as the design's and looked up from there.
const FINE = 2,
  SIDE = 1024 * FINE,
  inked = new Uint8Array(SIDE * SIDE);
{
  const k = EM / 2048,
    // The numerals stand between y = -20 and 1468; their middle goes on the icon's.
    base = MID + 724 * k;
  let pen = START;
  for (const char of ':30') {
    const [path, advance] = GLYPHS[char];
    const runs = contours(path).map((run) =>
      run.map(([x, y]) => [(pen + x * k) * FINE, (base - y * k) * FINE]),
    );
    for (let row = 0; row < SIDE; row++) {
      const at = row + 0.5,
        cuts = [];
      for (const run of runs)
        for (let i = 0; i < run.length; i++) {
          const [x1, y1] = run[i],
            [x2, y2] = run[(i + 1) % run.length];
          if (y1 <= at !== y2 <= at) cuts.push(x1 + ((at - y1) * (x2 - x1)) / (y2 - y1));
        }
      cuts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i += 2)
        for (
          let col = Math.max(0, Math.ceil(cuts[i] - 0.5));
          col < Math.min(SIDE, cuts[i + 1] - 0.5);
          col++
        )
          inked[row * SIDE + col] = 1;
    }
    pen += advance * k + TRACK;
  }
}
// At a taskbar's or a tab's size the numerals would be a smudge, so the colon stands alone there,
// larger.
const numeral = (u, v, small) =>
  small
    ? Math.hypot(u - 380, Math.abs(v - MID) - 150) <= 92
    : u >= 0 &&
      v >= 0 &&
      u < 1024 &&
      v < 1024 &&
      inked[Math.floor(v * FINE) * SIDE + Math.floor(u * FINE)] === 1;

// Inside a rounded rectangle.
const round = (x, y, left, top, right, bottom, radius) => {
  if (x < left || x > right || y < top || y > bottom) return false;
  const cx = x < left + radius ? left + radius : x > right - radius ? right - radius : x,
    cy = y < top + radius ? top + radius : y > bottom - radius ? bottom - radius : y;
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2;
};
const mix = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
const unit = (t) => Math.min(1, Math.max(0, t));
const WHITE = [255, 255, 255],
  BLACK = [0, 0, 0],
  INK = [0x16, 0x16, 0x16];

// The mark is a strip laid across the block from its left edge, as far as the time has come.
const LIME = [0xcb, 0xfe, 0x42],
  BAND = 272, // half its height
  TURN = 30; // its corners
/** How far a point is outside the mark (negative inside it). */
const strip = (u, v) => {
  const qx = Math.abs(u - (EDGE - 400) / 2) - ((EDGE + 400) / 2 - TURN),
    qy = Math.abs(v - MID) - (BAND - TURN);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - TURN;
};

/** The colour at a point, or null outside the icon. `bleed` fills the square for the web. */
function at(x, y, bleed, scale, small) {
  if (!bleed && !round(x, y, 24, 24, 1000, 1000, 220)) return null;
  // The drawing, shrunk about the centre where a mask may crop the square.
  const u = MID + (x - MID) / scale,
    v = MID + (y - MID) / scale,
    down = unit((v - 24) / 976),
    marked = strip(u, v) < 0;
  let c;
  if (marked) {
    // The mark: a strip that lies on the block, lit from above.
    const top = v - (MID - BAND),
      bottom = MID + BAND - v;
    c = mix(mix(LIME, WHITE, 0.3), mix(LIME, [0x93, 0xd8, 0x08], 0.38), unit(top / (2 * BAND)));
    c = mix(c, WHITE, 0.2 * unit(1 - Math.hypot((u - 160) / 520, top / 320)) ** 2);
    // Its upper edge catches the light, its lower edge and its end are in their own shade.
    if (top < 7) c = mix(c, WHITE, 0.55 * (1 - top / 7));
    if (bottom < 7) c = mix(c, BLACK, 0.16 * (1 - bottom / 7));
    if (u > EDGE - 5) c = mix(c, WHITE, 0.3 * unit(1 - Math.abs(EDGE - 2.5 - u) / 2.5));
    if (numeral(u, v, small)) c = INK;
    // The numerals are pressed into it: a line of light under each.
    else if (!small && numeral(u, v - 4)) c = mix(c, WHITE, 0.42);
  } else {
    // The block's ink, with the strip's shadow on it.
    c = mix([0x30, 0x30, 0x31], [0x0c, 0x0c, 0x0d], down);
    c = mix(c, WHITE, 0.08 * unit(1 - Math.hypot((u - 220) / 760, (v - 40) / 520)) ** 2);
    c = mix(c, BLACK, 0.62 * Math.exp(-Math.max(0, strip(u - 5, v - 18)) / 26));
    if (!small && numeral(u, v)) c = mix(WHITE, [0xe2, 0xe2, 0xe2], down);
    else if (!small && numeral(u, v - 5)) c = mix(c, BLACK, 0.45);
  }
  if (!bleed) {
    // The icon's own rim, and the light along its top.
    if (!round(x, y, 31, 31, 993, 993, 213)) c = mix(c, WHITE, marked ? 0.1 : small ? 0.34 : 0.2);
    c = mix(c, WHITE, 0.1 * unit(1 - (y - 24) / 14));
  }
  return c;
}

function draw(size, { bleed = false, scale = 1 } = {}) {
  const n = size >= 256 ? 3 : 6,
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
            size <= 32,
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
