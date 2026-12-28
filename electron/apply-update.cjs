'use strict';
// Puts a downloaded version in place once the app has quit, then starts it if asked. The app
// copies this file next to the download and runs it as plain Node inside the new version's own
// program (ELECTRON_RUN_AS_NODE). That program has no console, and nothing here may start one
// that does: Windows opens a terminal window for every console program started this way.
// Arguments: the unpacked new app, the app's folder, 1 to start it after, the program's file name
// in the new version, its file name in the version that is installed (they differ when the app
// has been renamed), and (for tests) how patient to be: a file that cannot be written is tried
// this many times, half a second apart, and the app is given six times as long to quit.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const [src, dst, relaunch, next = 'archive.exe', current = next, tries = '40'] =
  process.argv.slice(2);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/**
 * True while any process of the app is still running. Nobody may open a running program for
 * writing, so this asks about the program itself. A process id would not do: Windows hands the
 * id of a process that has quit to the next one started, and the wait would be for a stranger.
 */
function running(program) {
  try {
    fs.closeSync(fs.openSync(program, 'r+'));
    return false;
  } catch (error) {
    return error.code !== 'ENOENT';
  }
}
/** Every file under a folder, as paths from that folder. */
function files(dir, under = '') {
  return fs.readdirSync(path.join(dir, under), { withFileTypes: true }).flatMap((entry) => {
    const name = path.join(under, entry.name);
    return entry.isDirectory() ? files(dir, name) : [name];
  });
}
/** What the closing app still holds is tried again for a while. */
function patiently(work) {
  for (let tried = 1; ; tried++) {
    try {
      return work();
    } catch (error) {
      if (tried >= Number(tries)) throw error;
      pause(500);
    }
  }
}
const copy = (from, to) =>
  patiently(() => {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  });

// Which program to start afterwards: the new one once it is all in, the installed one otherwise.
let start = current;
try {
  // Two minutes at most; after that the copy is tried anyway and fails on what is still held.
  const program = path.join(dst, current);
  for (let waited = 0; running(program) && waited < Number(tries) * 6; waited++) pause(500);
  // Under a new name the program is a new file, which a running app does not keep from being
  // written. So the app has to be gone before anything is touched.
  if (next !== current && running(program)) throw new Error(`${current} is still running`);
  // The program goes first: if it cannot be replaced, nothing else has been touched. The file
  // that says which version this is goes last: until it is in, the app is still the old version
  // and offers the update again.
  const first = next,
    last = path.join('resources', 'app', 'package.json');
  const rest = files(src).filter((name) => name !== first && name !== last);
  for (const name of [first, ...rest, last]) copy(path.join(src, name), path.join(dst, name));
  start = next;
  fs.rmSync(path.join(__dirname, 'ready.json'), { force: true });
  // The program under its old name would only be a second, stale way into the app. If it cannot
  // be removed it stays: the app is the new version all the same.
  if (next !== current)
    try {
      patiently(() => fs.rmSync(program, { force: true }));
    } catch {
      // Left where it is.
    }
} catch (error) {
  try {
    fs.writeFileSync(
      path.join(__dirname, 'apply-failed.txt'),
      String((error && error.message) || error),
    );
  } catch {
    // Nowhere to note it. The app offers the update again all the same.
  }
}
if (relaunch === '1') {
  // The app has to start as itself, not as plain Node like this helper.
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_NO_ATTACH_CONSOLE;
  spawn(path.join(dst, start), [], { cwd: dst, env, detached: true, stdio: 'ignore' })
    .on('error', () => {})
    .unref();
}
