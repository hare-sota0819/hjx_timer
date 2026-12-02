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
    // Applying writes the copy script and names the app, the download and the folder to replace.
    const started = [];
    const applying = new Updater({
      version: '0.12.0',
      userData,
      target,
      mode: 'auto',
      base: github.base,
      pid: 4321,
      spawn: (command, args, options) => {
        started.push({ command, args, options });
        return { unref() {} };
      },
    });
    const plan = applying.apply({ relaunch: true });
    assert.equal(plan.command, 'cmd.exe');
    assert.equal(started.length, 1);
    assert.equal(started[0].options.detached, true);
    assert.equal(started[0].options.windowsVerbatimArguments, true);
    assert.deepEqual(plan.args.slice(0, 3), ['/d', '/s', '/c']);
    assert.equal(plan.args[3], `""${plan.script}" 4321 "${folder}" "${target}" 1"`);
    const script = fs.readFileSync(plan.script, 'utf8');
    assert.match(script, /robocopy "%SRC%" "%DST%" \/E/);
    assert.match(script, /start "" "%DST%\\archive\.exe"/);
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

test(
  'the copy script waits for the app to quit, copies the new version in and cleans up',
  { skip: process.platform !== 'win32' },
  async () => {
    const github = await fakeGitHub({ version: '0.13.0', zip: fakeRelease('0.13.0') });
    try {
      const userData = path.join(temp('script data'), 'with space'),
        target = installed('0.12.0');
      fs.writeFileSync(path.join(target, 'keep.txt'), 'left alone');
      // The app that has to quit first: a process that ends after a second and a half.
      const app = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)']);
      const updater = new Updater({
        version: '0.12.0',
        userData,
        target,
        mode: 'auto',
        base: github.base,
        pid: app.pid,
      });
      await updater.check();
      assert.equal(updater.state.status, 'ready');
      const plan = updater.apply({ relaunch: false });
      const started = Date.now();
      const run = spawnSync(plan.command, plan.args, {
        windowsVerbatimArguments: true,
        timeout: 60000,
      });
      assert.equal(run.status, 0, String(run.stdout) + String(run.stderr));
      assert.ok(Date.now() - started >= 1000, 'it waited for the app to quit');
      assert.equal(fs.readFileSync(path.join(target, 'archive.exe'), 'utf8'), 'exe 0.13.0');
      assert.equal(
        JSON.parse(fs.readFileSync(path.join(target, 'resources', 'app', 'package.json'), 'utf8'))
          .version,
        '0.13.0',
      );
      assert.equal(fs.readFileSync(path.join(target, 'keep.txt'), 'utf8'), 'left alone');
      assert.equal(fs.existsSync(path.join(userData, 'update', 'ready.json')), false);
      assert.equal(fs.existsSync(path.join(userData, 'update', 'apply-failed.txt')), false);
      // Started as the new version, nothing is waiting any more.
      assert.equal(
        new Updater({ version: '0.13.0', userData, target, mode: 'auto' }).state.status,
        'idle',
      );
    } finally {
      github.close();
    }
  },
);
