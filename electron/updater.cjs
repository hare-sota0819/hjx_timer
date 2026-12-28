'use strict';
// Updates from the GitHub releases of this repository. On Windows a newer version is downloaded
// in the background, checked against the SHA-256 GitHub records for it, unpacked next to the app's
// data, and copied over the app's folder by a helper (apply-update.cjs) once the app has quit. On
// macOS the app only says a newer version is out and opens its page. The user's data lives in the
// app's data folder and is never touched.
//
// The Windows file is named <program>-v<version>-windows-<arch>.zip, after the program inside it
// (brand.cjs). Versions up to 0.14.0 looked for ...-win-<arch>.zip and replaced the app with a
// batch script that opened terminal windows; with the new name they no longer find a file to
// apply and point to the download page instead.
//
// A release may carry the program under another name than the one installed: that is how the app
// is renamed. Such a release is taken when it is the only Windows file for this machine, and the
// helper then removes the program's old file and starts the new one.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');
const { Readable } = require('node:stream');
const { unzip } = require('./unzip.cjs');
const brand = require('./brand.cjs');

const releasesOf = (repo) => `https://github.com/${repo}/releases`;
const RELEASES = releasesOf(brand.repo);
const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const parse = (value) => {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(value || '').trim());
  return match ? match.slice(1).map(Number) : null;
};
/** Above zero when version a is newer than b. */
function compare(a, b) {
  const x = parse(a),
    y = parse(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/**
 * How the helper that puts the new version in place is started: on its own, so it outlives the
 * app, and as plain Node inside the new version's own program. That program has no console, so
 * no window is opened, and the helper starts no console program either.
 */
const helperOptions = (cwd) => ({
  cwd,
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ATTACH_CONSOLE: '1' },
  detached: true,
  stdio: 'ignore',
  windowsHide: true,
});

class Updater {
  /**
   * @param {object} options
   * @param {string} options.version the running version
   * @param {string} options.userData the app's data folder; downloads go to its `update` folder
   * @param {string} options.target the app's folder, which the update replaces
   * @param {'auto' | 'manual' | 'none'} options.mode auto: download and apply (Windows);
   *   manual: only tell (macOS); none: never ask GitHub (development, tests without a fake)
   * @param {string} [options.program] the installed program's name, without .exe
   * @param {string} [options.repo] the GitHub repository whose releases are the updates
   */
  constructor({
    version,
    userData,
    target,
    mode,
    program = brand.program,
    repo = brand.repo,
    arch = process.arch,
    base = 'https://api.github.com',
    fetch = globalThis.fetch,
    spawn = null,
    onChange = () => {},
  }) {
    Object.assign(this, {
      version,
      target,
      mode,
      program,
      repo,
      arch,
      base,
      fetch,
      spawn,
      onChange,
    });
    this.releases = releasesOf(repo);
    this.dir = path.join(userData, 'update');
    this.state = {
      mode,
      status: 'idle',
      current: version,
      latest: '',
      progress: 0,
      error: '',
      url: this.releases,
      checkedAt: 0,
    };
    this.folder = '';
    // The program's name in the version that is waiting; it differs when the app is renamed.
    this.next = program;
    this.restore();
  }
  publicState() {
    return { ...this.state };
  }
  set(patch) {
    Object.assign(this.state, patch);
    this.onChange();
    return this.publicState();
  }
  /** A download kept from before: still waiting to be applied, applied already, or failed. */
  restore() {
    try {
      const failed = path.join(this.dir, 'apply-failed.txt');
      const ready = JSON.parse(fs.readFileSync(path.join(this.dir, 'ready.json'), 'utf8'));
      const next = brand.plain(ready.program) ? ready.program : this.program;
      if (
        this.mode === 'auto' &&
        compare(ready.version, this.version) > 0 &&
        fs.existsSync(path.join(ready.folder, `${next}.exe`))
      ) {
        this.folder = ready.folder;
        this.next = next;
        Object.assign(this.state, {
          status: 'ready',
          latest: ready.version,
          progress: 1,
          url: `${this.releases}/tag/v${ready.version}`,
          error: fs.existsSync(failed)
            ? '지난번에 새 버전으로 바꾸지 못했어요. 다시 시작해 다시 시도해 주세요.'
            : '',
        });
        fs.rmSync(failed, { force: true });
        return;
      }
    } catch {
      // Nothing kept, or nothing readable: start clean.
    }
    this.clear();
  }
  /**
   * Removes what was downloaded. Right after an update the helper that copied it in may still be
   * closing and holding its program, so a first failure is tried once more a little later.
   */
  clear() {
    try {
      fs.rmSync(this.dir, { recursive: true, force: true });
    } catch {
      setTimeout(() => {
        if (!['idle', 'latest', 'error'].includes(this.state.status)) return;
        fs.rm(
          this.dir,
          { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 },
          () => {},
        );
      }, 5000).unref();
    }
  }
  /**
   * The app's folder can be replaced only when it is the unpacked app (the program next to
   * resources/app) and this user may write to it.
   */
  writable() {
    try {
      if (
        !fs.existsSync(path.join(this.target, `${this.program}.exe`)) ||
        !fs.existsSync(path.join(this.target, 'resources', 'app', 'package.json'))
      )
        return false;
      const probe = path.join(this.target, `.${brand.file}-update-${process.pid}`);
      fs.writeFileSync(probe, '');
      fs.rmSync(probe, { force: true });
      return true;
    } catch {
      return false;
    }
  }
  async check({ manual = false } = {}) {
    if (this.mode === 'none') {
      if (manual)
        this.set({ status: 'error', error: '이 실행 방식에서는 업데이트를 확인하지 않아요.' });
      return this.publicState();
    }
    if (['checking', 'downloading', 'ready'].includes(this.state.status)) return this.publicState();
    this.set({ status: 'checking', error: '' });
    try {
      const response = await this.fetch(`${this.base}/repos/${this.repo}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `${brand.file}-updater` },
      });
      if (!response.ok)
        throw new Error(
          response.status === 404
            ? '아직 올라온 버전이 없어요.'
            : `GitHub에 물어보지 못했어요 (${response.status}).`,
        );
      const release = await response.json();
      const latest = String(release.tag_name || '').replace(/^v/, '');
      if (!parse(latest)) throw new Error('GitHub의 버전 이름을 읽지 못했어요.');
      const url = String(release.html_url || '').startsWith(`${this.releases}/`)
        ? release.html_url
        : this.releases;
      const found = { latest, url, checkedAt: Date.now() };
      if (compare(latest, this.version) <= 0) return this.set({ ...found, status: 'latest' });
      if (this.mode === 'manual') return this.set({ ...found, status: 'available' });
      const asset = this.pick(release.assets || [], latest);
      const sha = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest || '')?.[1];
      // Without a file, its recorded hash, or a folder to write to, the page is the way.
      const why = !asset
        ? '이 PC용 파일이 아직 없어요.'
        : !sha
          ? 'GitHub에 파일 확인 값이 없어 자동으로 받지 않았어요.'
          : !this.writable()
            ? '앱이 있는 폴더에 쓸 수 없어 자동으로 바꾸지 못해요.'
            : '';
      if (why) return this.set({ ...found, status: 'available', error: why });
      this.set({ ...found, status: 'downloading', progress: 0 });
      await this.download(latest, asset, sha);
    } catch (error) {
      this.set({ status: 'error', error: error.message || String(error) });
    }
    return this.publicState();
  }
  /**
   * The release's file for this machine: the one named after the installed program, or, when the
   * program has been given another name, the only one that is a Windows file for this machine.
   */
  pick(assets, version) {
    const end = `-v${version}-windows-${this.arch}.zip`;
    const named = assets.find((item) => item.name === `${this.program}${end}`);
    if (named) return named;
    const others = assets.filter(
      (item) =>
        typeof item.name === 'string' &&
        item.name.endsWith(end) &&
        brand.plain(item.name.slice(0, -end.length)),
    );
    return others.length === 1 ? others[0] : undefined;
  }
  /**
   * The unpacked app inside a downloaded release: its one folder, the program in it, and the
   * version it says it is. The program's name is the one the package gives, or the folder's.
   */
  unpacked(staged) {
    const folders = fs
      .readdirSync(staged, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    if (folders.length !== 1) return null;
    const folder = path.join(staged, folders[0]);
    let described = {};
    try {
      described = JSON.parse(
        fs.readFileSync(path.join(folder, 'resources', 'app', 'package.json'), 'utf8'),
      );
    } catch {
      // Checked by the caller: no version, no update.
    }
    const named = new RegExp(`^(.+)-win32-${escaped(this.arch)}$`).exec(folders[0])?.[1];
    const program = [described.program, named].find(brand.plain);
    if (!program || !fs.existsSync(path.join(folder, `${program}.exe`))) return null;
    return { folder, program, version: described.version };
  }
  async download(version, asset, sha) {
    fs.rmSync(this.dir, { recursive: true, force: true });
    fs.mkdirSync(this.dir, { recursive: true });
    const zip = path.join(this.dir, asset.name);
    const response = await this.fetch(asset.browser_download_url, {
      headers: { 'User-Agent': `${brand.file}-updater` },
    });
    if (!response.ok || !response.body)
      throw new Error(`새 버전을 내려받지 못했어요 (${response.status}).`);
    const total = Number(response.headers.get('content-length')) || asset.size || 0,
      hash = crypto.createHash('sha256'),
      out = fs.createWriteStream(zip);
    let got = 0,
      shown = 0;
    try {
      for await (const chunk of Readable.fromWeb(response.body)) {
        hash.update(chunk);
        got += chunk.length;
        if (!out.write(chunk)) await once(out, 'drain');
        const progress = total ? Math.min(0.99, got / total) : 0;
        if (progress - shown >= 0.02) {
          shown = progress;
          this.set({ progress: Math.round(progress * 100) / 100 });
        }
      }
    } finally {
      await new Promise((resolve) => out.end(resolve));
    }
    if (hash.digest('hex') !== sha) {
      fs.rmSync(this.dir, { recursive: true, force: true });
      throw new Error('내려받은 파일이 GitHub에 기록된 값과 달라 지웠어요.');
    }
    const staged = path.join(this.dir, `v${version}`);
    await unzip(zip, staged);
    fs.rmSync(zip, { force: true });
    const found = this.unpacked(staged);
    if (!found || found.version !== version) {
      fs.rmSync(this.dir, { recursive: true, force: true });
      throw new Error('내려받은 파일 안에 새 버전이 없어요.');
    }
    const { folder, program } = found;
    fs.writeFileSync(
      path.join(this.dir, 'ready.json'),
      JSON.stringify({ version, folder, program }),
    );
    this.folder = folder;
    this.next = program;
    this.set({ status: 'ready', progress: 1, error: '' });
  }
  /**
   * Starts the helper that waits for this app to quit and copies the new version in. The caller
   * quits the app next. Returns what was started, or null when there is nothing to apply.
   */
  apply({ relaunch }) {
    if (this.state.status !== 'ready' || !this.folder || this.applying) return null;
    const script = path.join(this.dir, 'apply.cjs');
    fs.copyFileSync(path.join(__dirname, 'apply-update.cjs'), script);
    // The helper is told both names of the program: the one it puts in place and starts, and
    // the one that is running now, which it waits for and, if the two differ, removes.
    const plan = {
      command: path.join(this.folder, `${this.next}.exe`),
      args: [
        script,
        this.folder,
        this.target,
        relaunch ? '1' : '0',
        `${this.next}.exe`,
        `${this.program}.exe`,
      ],
      script,
    };
    if (this.spawn) {
      const child = this.spawn(plan.command, plan.args, helperOptions(path.dirname(this.dir)));
      // Not started at all: the download is kept and offered again next time.
      child.on?.('error', () => {});
      child.unref?.();
    }
    this.applying = true;
    return plan;
  }
}

module.exports = { Updater, compare, helperOptions, RELEASES };
