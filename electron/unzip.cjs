'use strict';
// Reads the ZIP files the release builds make (Info-ZIP on macOS and Linux, bsdtar on Windows):
// stored and deflated entries, ZIP64 sizes and offsets. Nothing outside the target folder is
// ever written.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { pipeline } = require('node:stream/promises');

const END = 0x06054b50,
  END64 = 0x06064b50,
  LOCATOR64 = 0x07064b50,
  CENTRAL = 0x02014b50,
  LOCAL = 0x04034b50;

function read(fd, length, position) {
  const buffer = Buffer.alloc(length);
  const got = fs.readSync(fd, buffer, 0, length, position);
  return buffer.subarray(0, got);
}

/** The archive's entries, from its central directory. */
function entries(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tail = read(fd, Math.min(size, 65557), Math.max(0, size - 65557));
    let at = -1;
    for (let i = tail.length - 22; i >= 0; i--)
      if (tail.readUInt32LE(i) === END) {
        at = i;
        break;
      }
    if (at < 0) throw new Error('ZIP 파일이 아니에요.');
    let count = tail.readUInt16LE(at + 10),
      length = tail.readUInt32LE(at + 12),
      offset = tail.readUInt32LE(at + 16);
    if (count === 0xffff || length === 0xffffffff || offset === 0xffffffff) {
      const locator = at - 20;
      if (locator < 0 || tail.readUInt32LE(locator) !== LOCATOR64)
        throw new Error('ZIP64 정보를 찾지 못했어요.');
      const record = read(fd, 56, Number(tail.readBigUInt64LE(locator + 8)));
      if (record.readUInt32LE(0) !== END64) throw new Error('ZIP64 정보가 올바르지 않아요.');
      count = Number(record.readBigUInt64LE(32));
      length = Number(record.readBigUInt64LE(40));
      offset = Number(record.readBigUInt64LE(48));
    }
    const directory = read(fd, length, offset),
      list = [];
    let p = 0;
    for (let n = 0; n < count; n++) {
      if (directory.readUInt32LE(p) !== CENTRAL) throw new Error('ZIP 목록이 올바르지 않아요.');
      const method = directory.readUInt16LE(p + 10),
        nameLength = directory.readUInt16LE(p + 28),
        extraLength = directory.readUInt16LE(p + 30),
        commentLength = directory.readUInt16LE(p + 32);
      let compressed = directory.readUInt32LE(p + 20),
        uncompressed = directory.readUInt32LE(p + 24),
        local = directory.readUInt32LE(p + 42);
      const name = directory.toString('utf8', p + 46, p + 46 + nameLength);
      // ZIP64: the fields that did not fit are in the extra block, in this order.
      const extra = directory.subarray(p + 46 + nameLength, p + 46 + nameLength + extraLength);
      for (let e = 0; e + 4 <= extra.length;) {
        const id = extra.readUInt16LE(e),
          size = extra.readUInt16LE(e + 2);
        if (id === 0x0001) {
          let q = e + 4;
          const next = () => {
            const value = Number(extra.readBigUInt64LE(q));
            q += 8;
            return value;
          };
          if (uncompressed === 0xffffffff) uncompressed = next();
          if (compressed === 0xffffffff) compressed = next();
          if (local === 0xffffffff) local = next();
        }
        e += 4 + size;
      }
      list.push({ name, method, compressed, uncompressed, local });
      p += 46 + nameLength + extraLength + commentLength;
    }
    return list;
  } finally {
    fs.closeSync(fd);
  }
}

/** Where an entry goes inside `target`, or an error for a name that would leave it. */
function destination(target, name) {
  const clean = name.replace(/\\/g, '/');
  if (!clean || clean.startsWith('/') || /^[a-z]:/i.test(clean) || clean.split('/').includes('..'))
    throw new Error(`ZIP 안의 경로가 올바르지 않아요: ${name}`);
  const full = path.resolve(target, clean);
  if (full !== path.resolve(target) && !full.startsWith(path.resolve(target) + path.sep))
    throw new Error(`ZIP 안의 경로가 올바르지 않아요: ${name}`);
  return full;
}

/** Extracts every entry of `file` into the folder `target`. */
async function unzip(file, target) {
  fs.mkdirSync(target, { recursive: true });
  const list = entries(file);
  const fd = fs.openSync(file, 'r');
  try {
    for (const entry of list) {
      const out = destination(target, entry.name);
      if (entry.name.endsWith('/')) {
        fs.mkdirSync(out, { recursive: true });
        continue;
      }
      if (![0, 8].includes(entry.method))
        throw new Error(`지원하지 않는 압축 방식이에요: ${entry.name}`);
      const header = read(fd, 30, entry.local);
      if (header.readUInt32LE(0) !== LOCAL)
        throw new Error(`ZIP 항목이 올바르지 않아요: ${entry.name}`);
      const start = entry.local + 30 + header.readUInt16LE(26) + header.readUInt16LE(28);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      if (entry.compressed === 0) {
        fs.writeFileSync(out, '');
        continue;
      }
      const input = fs.createReadStream(file, { start, end: start + entry.compressed - 1 });
      const steps = [input];
      if (entry.method === 8) steps.push(zlib.createInflateRaw());
      steps.push(fs.createWriteStream(out));
      await pipeline(...steps);
      if (fs.statSync(out).size !== entry.uncompressed)
        throw new Error(`압축을 푼 크기가 맞지 않아요: ${entry.name}`);
    }
  } finally {
    fs.closeSync(fd);
  }
  return list.length;
}

module.exports = { unzip, entries };
