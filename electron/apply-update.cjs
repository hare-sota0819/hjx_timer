'use strict';
// Puts a downloaded version in place once the app has quit, then starts it if asked. The app
// copies this file next to the download and runs it as plain Node inside the new version's own
// archive.exe (ELECTRON_RUN_AS_NODE). That program has no console, and nothing here may start one
// that does: Windows opens a terminal window for every console program started this way.
// Arguments: the unpacked new app, the app's folder, 1 to start it after, and (for tests) how
// patient to be: a file that cannot be written is tried this many times, half a second apart,
// and the app is given six times as long to quit.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const [src, dst, relaunch, tries = '40'] = process.argv.slice(2);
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
/** A file the closing app still holds is tried again for a while. */
function copy(from, to) {
  for (let tried = 1; ; tried++) {
    try {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      return;
    } catch (error) {
      if (tried >= Number(tries)) throw error;
      pause(500);
    }
  }
}

try {
  // Two minutes at most; after that the copy is tried anyway and fails on what is still held.
  const program = path.join(dst, 'archive.exe');
  for (let waited = 0; running(program) && waited < Number(tries) * 6; waited++) pause(500);
  // The program goes first: if it cannot be replaced, nothing else has been touched. The file
  // that says which version this is goes last: until it is in, the app is still the old version
  // and offers the update again.
  const first = 'archive.exe',
    last = path.join('resources', 'app', 'package.json');
  const rest = files(src).filter((name) => name !== first && name !== last);
  for (const name of [first, ...rest, last]) copy(path.join(src, name), path.join(dst, name));
  fs.rmSync(path.join(__dirname, 'ready.json'), { force: true });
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
  spawn(path.join(dst, 'archive.exe'), [], { cwd: dst, env, detached: true, stdio: 'ignore' })
    .on('error', () => {})
    .unref();
}
