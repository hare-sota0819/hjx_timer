const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, spawn } = require('node:child_process');
const { unzip, entries } = require('../electron/unzip.cjs');
const { Updater, compare } = require('../electron/updater.cjs');
const { makeZip, fakeRelease } = require('./make-zip.cjs');
const { fakeGitHub } = require('./fake-github.cjs');

const temp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `archive-${name}-`));
/** A pretend installed app: archive.exe next to resources/app. */
function installed(version) {
  const dir = temp('app');
  fs.writeFileSync(path.join(dir, 'archive.exe'), `exe ${version}`);
  fs.mkdirSync(path.join(dir, 'resources', 'app'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'resources', 'app', 'package.json'), JSON.stringify({ version }));
  return dir;
}

test('versions compare by number, not by text', () => {
  assert.ok(compare('0.12.0', '0.9.0') > 0);
  assert.ok(compare('v1.0.0', '0.99.99') > 0);
  assert.equal(compare('0.12.0', 'v0.12.0'), 0);
  assert.ok(compare('0.12.0', '0.12.1') < 0);
  assert.equal(compare('nonsense', '0.1.0'), 0);
});

test('ZIP files unpack, stored and deflated, folders and nested files alike', async () => {
  const dir = temp('zip');
  const zip = path.join(dir, 'a.zip');
  const big = 'archive '.repeat(5000);
  fs.writeFileSync(
    zip,
    makeZip([
      { name: 'top/' },
      { name: 'top/stored.txt', data: 'as is', stored: true },
      { name: 'top/deep/deflated.txt', data: big },
      { name: 'top/empty.txt', data: '' },
      { name: 'top/한글 이름.txt', data: '가나다' },
    ]),
  );
  assert.equal(entries(zip).length, 5);
  await unzip(zip, path.join(dir, 'out'));
  const out = (name) => fs.readFileSync(path.join(dir, 'out', 'top', name), 'utf8');
  assert.equal(out('stored.txt'), 'as is');
  assert.equal(out('deep/deflated.txt'), big);
  assert.equal(out('empty.txt'), '');
  assert.equal(out('한글 이름.txt'), '가나다');
});

test('a ZIP entry that would land outside the folder is refused', async () => {
  for (const name of [
    '../evil.txt',
    'a/../../evil.txt',
    '/abs.txt',
    'C:/evil.txt',
    'a\\..\\..\\evil.txt',
  ]) {
    const dir = temp('zip-evil');
    const zip = path.join(dir, 'a.zip');
    fs.writeFileSync(zip, makeZip([{ name, data: 'x' }]));
    await assert.rejects(unzip(zip, path.join(dir, 'out')), /경로가 올바르지 않아요/, name);
    assert.equal(fs.existsSync(path.join(dir, 'evil.txt')), false);
  }
});

test(
  'the release archives the build makes unpack too',
  { skip: process.platform === 'win32' ? false : !hasZip() },
  async () => {
    // Info-ZIP on macOS and Linux, bsdtar on Windows: the tools the packaging script uses.
    const dir = temp('tool-zip');
    fs.mkdirSync(path.join(dir, 'pack', 'archive-win32-x64', 'resources'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'pack', 'archive-win32-x64', 'archive.exe'),
      Buffer.alloc(70000, 7),
    );
    fs.writeFileSync(
      path.join(dir, 'pack', 'archive-win32-x64', 'resources', 'a.txt'),
      'hello '.repeat(999),
    );
    const zip = path.join(dir, 'out.zip');
    if (process.platform === 'win32')
      spawnSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), [
        '-a',
        '-c',
        '-f',
        zip,
        '-C',
        path.join(dir, 'pack'),
        'archive-win32-x64',
      ]);
    else spawnSync('zip', ['-q', '-r', zip, 'archive-win32-x64'], { cwd: path.join(dir, 'pack') });
    await unzip(zip, path.join(dir, 'out'));
    assert.deepEqual(
      fs.readFileSync(path.join(dir, 'out', 'archive-win32-x64', 'archive.exe')),
      Buffer.alloc(70000, 7),
    );
    assert.equal(
      fs.readFileSync(path.join(dir, 'out', 'archive-win32-x64', 'resources', 'a.txt'), 'utf8'),
      'hello '.repeat(999),
    );
  },
);
function hasZip() {
  return spawnSync('zip', ['-v']).status === 0;
}

test('a newer release is downloaded, checked against its SHA-256, unpacked and kept until applied', async () => {
  const github = await fakeGitHub({ version: '0.13.0', zip: fakeRelease('0.13.0') });
  try {
    const userData = temp('data'),
      target = installed('0.12.0'),
      seen = [];
    const updater = new Updater({
      version: '0.12.0',
      userData,
      target,
      mode: 'auto',
      base: github.base,
      onChange: () => seen.push(updater.state.status),
    });
    const state = await updater.check({ manual: true });
    assert.equal(state.status, 'ready');
    assert.equal(state.latest, '0.13.0');
    assert.equal(state.progress, 1);
    assert.ok(seen.includes('checking') && seen.includes('downloading'));
    const folder = path.join(userData, 'update', 'v0.13.0', `archive-win32-${process.arch}`);
    assert.equal(fs.readFileSync(path.join(folder, 'archive.exe'), 'utf8'), 'exe 0.13.0');
    // Only the unpacked app is kept, not the ZIP.
    assert.deepEqual(fs.readdirSync(path.join(userData, 'update')).sort(), [
      'ready.json',
      'v0.13.0',
    ]);
    // Started again before applying, it still has the download waiting.
    const again = new Updater({
      version: '0.12.0',
      userData,
      target,
      mode: 'auto',
      base: github.base,
    });
    assert.equal(again.state.status, 'ready');
    // Applying copies the helper next to the download and starts it in the new version's own
    // program, as plain Node and on its own, naming the download and the folder to replace.
    const started = [];
    const applying = new Updater({
      version: '0.12.0',
      userData,
      target,
      mode: 'auto',
      base: github.base,
      spawn: (command, args, options) => {
        started.push({ command, args, options });
        return { unref() {} };
      },
    });
    const plan = applying.apply({ relaunch: true });
    assert.equal(plan.command, path.join(folder, 'archive.exe'));
    assert.deepEqual(plan.args, [plan.script, folder, target, '1']);
    assert.equal(started.length, 1);
    assert.deepEqual([started[0].command, started[0].args], [plan.command, plan.args]);
    assert.equal(started[0].options.detached, true);
    assert.equal(started[0].options.stdio, 'ignore');
    assert.equal(started[0].options.env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(started[0].options.cwd, userData);
    // A console program started by a program without a console gets a terminal window of its
    // own on Windows. The helper starts none: no shell, no system tool, only the app itself.
    const helper = fs.readFileSync(plan.script, 'utf8');
    assert.equal(helper, fs.readFileSync(path.resolve('electron/apply-update.cjs'), 'utf8'));
    assert.doesNotMatch(
      helper.replace(/^\s*\/\/.*$/gm, ''),
      /cmd\.exe|\.cmd|\.bat|robocopy|tasklist|findstr|powershell|exec(File)?(Sync)?\(|spawnSync|shell:/,
    );
    assert.equal(helper.match(/\bspawn\(/g).length, 1);
    // Only once.
    assert.equal(applying.apply({ relaunch: true }), null);
    // Once the new version runs, the leftovers are cleared.
    new Updater({ version: '0.13.0', userData, target, mode: 'auto', base: github.base });
    assert.equal(fs.existsSync(path.join(userData, 'update')), false);
  } finally {
    github.close();
  }
});

test('nothing newer, no file, no hash, a wrong hash or a folder it cannot write: no update is applied', async () => {
  const release = { version: '0.12.0', zip: fakeRelease('0.12.0') };
  const github = await fakeGitHub(release);
  try {
    const userData = temp('data'),
      target = installed('0.12.0');
    const make = (options = {}) =>
      new Updater({
        version: '0.12.0',
        userData,
        target,
        mode: 'auto',
        base: github.base,
        ...options,
      });
    assert.equal((await make().check()).status, 'latest');
    // The hash GitHub records must be there and must match.
    Object.assign(release, { version: '0.13.0', zip: fakeRelease('0.13.0'), digest: null });
    let state = await make().check();
    assert.equal(state.status, 'available');
    assert.match(state.error, /확인 값이 없어/);
    release.digest = `sha256:${'0'.repeat(64)}`;
    state = await make().check();
    assert.equal(state.status, 'error');
    assert.match(state.error, /기록된 값과 달라/);
    assert.equal(fs.existsSync(path.join(userData, 'update')), false);
    // A ZIP that does not hold the version it claims.
    Object.assign(release, { digest: undefined, zip: fakeRelease('0.11.0') });
    state = await make().check();
    assert.match(state.error, /새 버전이 없어요/);
    // The app's folder must be the unpacked app.
    release.zip = fakeRelease('0.13.0');
    state = await make({ target: temp('not-app') }).check();
    assert.equal(state.status, 'available');
    assert.match(state.error, /쓸 수 없어/);
    // No build for this machine.
    state = await make({ arch: 'mips' }).check();
    assert.match(state.error, /이 PC용 파일/);
    // On a Mac it only tells; in development it never asks.
    state = await make({ mode: 'manual' }).check();
    assert.equal(state.status, 'available');
    assert.equal(state.url, 'https://github.com/hare-sota0819/hjx_timer/releases/tag/v0.13.0');
    const asked = github.requests.length;
    state = await make({ mode: 'none' }).check({ manual: true });
    assert.equal(state.status, 'error');
    assert.equal(github.requests.length, asked);
    // No releases yet.
    release.version = '';
    state = await make().check();
    assert.match(state.error, /아직 올라온 버전이 없어요/);
  } finally {
    github.close();
  }
});

/** Runs the helper the way the app does, but in this Node, and waits for it. */
const runHelper = (plan, ...more) =>
  spawnSync(process.execPath, [...plan.args, ...more], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    timeout: 60000,
  });
const until = async (check) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 50));
  return check();
};

// The app replaces itself on Windows only. There (and on Linux) a running program cannot be
// opened for writing, which is how the helper knows the app has quit; macOS allows it.
const replaces = { skip: process.platform === 'darwin' };

test(
  'the helper waits for the app to quit, copies the new version in and cleans up',
  replaces,
  async () => {
    const github = await fakeGitHub({ version: '0.13.0', zip: fakeRelease('0.13.0') });
    try {
      const userData = path.join(temp('helper data'), 'with space'),
        target = installed('0.12.0');
      fs.writeFileSync(path.join(target, 'keep.txt'), 'left alone');
      // The app that has to quit first: a real program running from the app's folder, which ends
      // after a second and a half. Its process id is of no use to the helper (ids are reused).
      fs.copyFileSync(process.execPath, path.join(target, 'archive.exe'));
      const app = spawn(path.join(target, 'archive.exe'), ['-e', 'setTimeout(() => {}, 1500)'], {
        stdio: 'ignore',
      });
      const updater = new Updater({
        version: '0.12.0',
        userData,
        target,
        mode: 'auto',
        base: github.base,
      });
      await updater.check();
      assert.equal(updater.state.status, 'ready');
      const plan = updater.apply({ relaunch: false });
      const started = Date.now();
      const run = runHelper(plan);
      assert.equal(run.status, 0, String(run.stdout) + String(run.stderr));
      assert.ok(Date.now() - started >= 1000, 'it waited for the app to quit');
      assert.ok(await until(() => app.exitCode !== null), 'the app had quit before the copy');
      assert.equal(fs.readFileSync(path.join(target, 'archive.exe'), 'utf8'), 'exe 0.13.0');
      assert.equal(
        JSON.parse(fs.readFileSync(path.join(target, 'resources', 'app', 'package.json'), 'utf8'))
          .version,
        '0.13.0',
      );
      assert.match(
        fs.readFileSync(path.join(target, 'resources', 'app', 'dist', 'index.html'), 'utf8'),
        /^<!doctype html>/,
      );
      assert.equal(fs.readFileSync(path.join(target, 'keep.txt'), 'utf8'), 'left alone');
      assert.equal(fs.existsSync(path.join(userData, 'update', 'ready.json')), false);
      assert.equal(fs.existsSync(path.join(userData, 'update', 'apply-failed.txt')), false);
      // Started as the new version, nothing is waiting any more and the download is gone.
      assert.equal(
        new Updater({ version: '0.13.0', userData, target, mode: 'auto' }).state.status,
        'idle',
      );
      assert.equal(fs.existsSync(path.join(userData, 'update')), false);
    } finally {
      github.close();
    }
  },
);

test('a program that cannot be replaced leaves the app as it was, and the update is offered again', async () => {
  const github = await fakeGitHub({ version: '0.13.0', zip: fakeRelease('0.13.0') });
  try {
    const userData = temp('held data'),
      target = installed('0.12.0');
    const make = () =>
      new Updater({ version: '0.12.0', userData, target, mode: 'auto', base: github.base });
    const updater = make();
    await updater.check();
    // Something that can never be written over stands where the program is.
    fs.rmSync(path.join(target, 'archive.exe'));
    fs.mkdirSync(path.join(target, 'archive.exe'));
    const run = runHelper(updater.apply({ relaunch: false }), '1');
    assert.equal(run.status, 0, String(run.stdout) + String(run.stderr));
    // The program goes first, so nothing else was touched: it is still the old version whole.
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(target, 'resources', 'app', 'package.json'), 'utf8'))
        .version,
      '0.12.0',
    );
    assert.equal(fs.existsSync(path.join(target, 'resources', 'app', 'dist')), false);
    assert.equal(fs.existsSync(path.join(userData, 'update', 'apply-failed.txt')), true);
    // Next time it says so and keeps the download to try again.
    const again = make();
    assert.equal(again.state.status, 'ready');
    assert.match(again.state.error, /바꾸지 못했어요/);
    assert.equal(fs.existsSync(path.join(userData, 'update', 'apply-failed.txt')), false);
  } finally {
    github.close();
  }
});

test(
  'asked to, the helper starts the new version as the app itself, from its folder',
  // A stand-in program that can be started is a shell script here; on Windows the desktop tests
  // do this with the packaged app.
  { skip: process.platform === 'win32' },
  async () => {
    const arch = process.arch,
      program =
        '#!/bin/sh\nprintf \'%s|%s\' "${ELECTRON_RUN_AS_NODE-unset}" "$PWD" > "$0.started"\n';
    const zip = makeZip([
      { name: `archive-win32-${arch}/` },
      { name: `archive-win32-${arch}/archive.exe`, data: program },
      {
        name: `archive-win32-${arch}/resources/app/package.json`,
        data: JSON.stringify({ name: 'archive', version: '0.13.0' }),
      },
    ]);
    const github = await fakeGitHub({ version: '0.13.0', zip });
    try {
      const userData = temp('relaunch data'),
        target = fs.realpathSync(installed('0.12.0'));
      const updater = new Updater({
        version: '0.12.0',
        userData,
        target,
        mode: 'auto',
        base: github.base,
      });
      await updater.check();
      const plan = updater.apply({ relaunch: true });
      fs.chmodSync(plan.command, 0o755);
      assert.equal(runHelper(plan).status, 0);
      const mark = path.join(target, 'archive.exe.started');
      assert.ok(await until(() => fs.existsSync(mark) && fs.readFileSync(mark, 'utf8')));
      // Not as plain Node like the helper, and with the app's folder as where it runs.
      assert.equal(fs.readFileSync(mark, 'utf8'), `unset|${target}`);
    } finally {
      github.close();
    }
  },
);
