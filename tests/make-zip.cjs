// Builds ZIP files for the tests: stored or deflated entries, as release archives hold.
const zlib = require('node:zlib');
const brand = require('../electron/brand.cjs');

const TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** files: [{ name, data, stored }] — a name ending in / is a folder. */
function makeZip(files) {
  const locals = [],
    centrals = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8'),
      raw = Buffer.from(file.data ?? ''),
      folder = file.name.endsWith('/'),
      method = folder || file.stored ? 0 : 8,
      body = method === 8 ? zlib.deflateRawSync(raw) : raw,
      crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

/**
 * A release archive of a pretend app at the given version. `program` gives the program another
 * name than this app's, as a renamed release would; `described: false` leaves that name out of
 * the package's own description, as releases before the rename have it.
 */
const fakeRelease = (
  version,
  arch = process.arch,
  { program = brand.program, described = true, exe = `exe ${version}`, stored = true } = {},
) =>
  makeZip([
    { name: `${program}-win32-${arch}/` },
    { name: `${program}-win32-${arch}/${program}.exe`, data: exe, stored },
    {
      name: `${program}-win32-${arch}/resources/app/package.json`,
      data: JSON.stringify({ name: 'archive', ...(described ? { program } : {}), version }),
    },
    {
      name: `${program}-win32-${arch}/resources/app/dist/index.html`,
      data: '<!doctype html>'.repeat(200),
    },
  ]);

module.exports = { makeZip, fakeRelease, crc32 };
