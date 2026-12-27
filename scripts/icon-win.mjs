// Builds the Windows icon (assets/archive.ico) and the tray/window PNG used on
// other platforms from the PNGs that scripts/icon.mjs draws for the macOS iconset.
// Uses only Node built-ins so it runs on any OS: node scripts/icon-win.mjs
import fs from 'node:fs';
import zlib from 'node:zlib';
const source = (size) =>
  fs.readFileSync(
    `assets/Focusdesk.iconset/${{ 16: 'icon_16x16', 32: 'icon_32x32', 64: 'icon_32x32@2x', 128: 'icon_128x128', 256: 'icon_256x256' }[size]}.png`,
  );
// Decode an 8-bit RGBA, non-interlaced PNG into raw pixels.
function pixels(png) {
  let offset = 8,
    width = 0,
    height = 0;
  const data = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset),
      type = png.toString('latin1', offset + 4, offset + 8),
      body = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0)
        throw new Error('Expected 8-bit RGBA PNG.');
    }
    if (type === 'IDAT') data.push(body);
    offset += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(data)),
    stride = width * 4,
    out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)],
      row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? out[y * stride + x - 4] : 0,
        b = y ? out[(y - 1) * stride + x] : 0,
        c = x >= 4 && y ? out[(y - 1) * stride + x - 4] : 0;
      const p = a + b - c,
        pa = Math.abs(p - a),
        pb = Math.abs(p - b),
        pc = Math.abs(p - c);
      out[y * stride + x] =
        (row[x] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter]) &
        255;
    }
  }
  return { width, height, rgba: out };
}
// Small sizes use the classic bitmap form every icon consumer reads; 256px stays PNG as Windows expects.
function bitmap(png) {
  const { width, height, rgba } = pixels(png),
    maskStride = Math.ceil(width / 32) * 4;
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(width, 4);
  header.writeInt32LE(height * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(width * height * 4 + maskStride * height, 20);
  const color = Buffer.alloc(width * height * 4),
    mask = Buffer.alloc(maskStride * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4,
        row = height - 1 - y,
        to = (row * width + x) * 4;
      color[to] = rgba[from + 2];
      color[to + 1] = rgba[from + 1];
      color[to + 2] = rgba[from];
      color[to + 3] = rgba[from + 3];
      if (rgba[from + 3] === 0) mask[row * maskStride + (x >> 3)] |= 0x80 >> (x & 7);
    }
  return Buffer.concat([header, color, mask]);
}
const sizes = [16, 32, 64, 128, 256],
  images = sizes.map((size) => (size === 256 ? source(size) : bitmap(source(size))));
const directory = Buffer.alloc(6 + 16 * sizes.length);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(sizes.length, 4);
let position = directory.length;
sizes.forEach((size, index) => {
  const entry = 6 + 16 * index;
  directory[entry] = size & 255;
  directory[entry + 1] = size & 255;
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(images[index].length, entry + 8);
  directory.writeUInt32LE(position, entry + 12);
  position += images[index].length;
});
fs.writeFileSync('assets/archive.ico', Buffer.concat([directory, ...images]));
fs.copyFileSync('assets/Focusdesk.iconset/icon_256x256.png', 'assets/archive.png');
console.log(`assets/archive.ico (${sizes.join(', ')}px), assets/archive.png`);
