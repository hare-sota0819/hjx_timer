'use strict';
// Takes the records along when the app starts under a new name. The folder kept under the earlier
// name is copied, never moved or changed: a copy of the earlier version that is still around
// finds its records where it left them, and nothing is lost if this goes wrong halfway.
const fs = require('node:fs');
const path = require('node:path');

/** A folder holding either of these holds the app's records. */
const RECORDS = ['focusdesk.sqlite', 'spaces.json'];
/** Where the copy is gathered before it is put in place. While it is there, the work is not done. */
const STAGE = '.adopting';
/** Left behind once the records are in: where they came from, and when. */
const MARK = 'adopted.json';
/**
 * What is not taken: downloaded updates, the marks of a running app, and what Chromium makes
 * again by itself.
 */
const LEFT = new Set([
  'update',
  'lockfile',
  'SingletonLock',
  'SingletonCookie',
  'SingletonSocket',
  'Crashpad',
  'blob_storage',
  'logs',
  STAGE,
  MARK,
]);
const left = (name) => LEFT.has(name) || /cache$/i.test(name);
const holds = (dir) => RECORDS.some((name) => fs.existsSync(path.join(dir, name)));
const same = (a, b) => {
  try {
    return fs.realpathSync(a) === fs.realpathSync(b);
  } catch {
    return path.resolve(a) === path.resolve(b);
  }
};

/**
 * Copies the records from the first earlier folder that has any into the folder for this name,
 * unless that one has records already. Run it before anything opens the records, and in the one
 * running copy of the app only. Returns the folder the records came from, or null when there was
 * nothing to take. Throws when the copy could not be finished: the stage is then left in place,
 * the next start does the whole copy again, and the app should not go on with empty records.
 *
 * @param {object} options
 * @param {string} options.root the system's folder for app data
 * @param {string} options.to this name's folder in it
 * @param {string[]} options.from earlier folders, newest first
 */
function adopt({ root, to, from = [], now = () => new Date() }) {
  const target = path.join(root, to),
    stage = path.join(target, STAGE);
  // A stage left behind is a copy that was cut short, whatever has arrived since.
  const unfinished = fs.existsSync(stage);
  if (!unfinished && (holds(target) || fs.existsSync(path.join(target, MARK)))) return null;
  const source = from
    .map((name) => path.join(root, name))
    .find((dir) => !same(dir, target) && holds(dir));
  if (!source) {
    fs.rmSync(stage, { recursive: true, force: true });
    return null;
  }
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  const names = fs.readdirSync(source).filter((name) => !left(name));
  for (const name of names)
    fs.cpSync(path.join(source, name), path.join(stage, name), {
      recursive: true,
      errorOnExist: false,
      force: true,
      // Windows keeps a link's target elsewhere; a link is followed so the copy stands alone.
      dereference: true,
    });
  // The records themselves go in last: until they are in, this folder still counts as empty.
  const order = [...names.filter((name) => !RECORDS.includes(name)), ...RECORDS].filter((name) =>
    names.includes(name),
  );
  for (const name of order) {
    fs.rmSync(path.join(target, name), { recursive: true, force: true });
    fs.renameSync(path.join(stage, name), path.join(target, name));
  }
  fs.writeFileSync(
    path.join(target, MARK),
    JSON.stringify({ from: path.basename(source), at: now().toISOString() }),
  );
  fs.rmSync(stage, { recursive: true, force: true });
  return source;
}

/**
 * Clears the update an earlier name downloaded, once its records have been taken along: the app
 * that would have cleared it now keeps its downloads elsewhere. A download still waiting to be
 * applied there is left alone. Never throws.
 */
function sweep({ root, to, from = [] }) {
  try {
    const mark = JSON.parse(fs.readFileSync(path.join(root, to, MARK), 'utf8'));
    if (!from.includes(mark.from)) return;
    const dir = path.join(root, mark.from, 'update');
    if (same(path.join(root, mark.from), path.join(root, to))) return;
    if (!fs.existsSync(dir) || fs.existsSync(path.join(dir, 'ready.json'))) return;
    // The helper that put this version in place may still be closing inside that folder.
    fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 }, () => {});
  } catch {
    // Nothing was taken along, or nothing is left to clear.
  }
}

module.exports = { adopt, sweep, holds, MARK, STAGE };
