'use strict';
// What the app is called and where it lives, in one place. Everything that shows the name, names
// a file after it, keeps the records or asks for updates reads it from here, so the app can be
// renamed, or moved to another repository, by changing this file alone.
//
// Renaming an app people already use takes two releases, because the version they have decides
// what it will accept as an update: it looks in its own `repo` for a file named after its own
// `program`, and starts that program again afterwards.
//   1. In the old repository, under the old `program`: change `name`, `file`, `data` and `repo`,
//      and list the old data folder in `before.data` and the old `file` in `before.file`. Everyone
//      who updates now shows the new name, keeps their records, and asks the new repository from
//      then on.
//   2. In the new repository: change `program`. The version from step 1 knows how to take a
//      release whose program has another name.
// `id` never changes.
const brand = {
  /** Shown to the person: window title, tray, dialogs, guides. Also the system's name for the app. */
  name: 'Plammer',
  /**
   * The program's file name (archive.exe, archive.app) and the start of each release file's name.
   * Still the old one: the versions people have take nothing else. It changes in the release
   * after this one (step 2 above).
   */
  program: 'archive',
  /** The start of the names of files saved for the person: exports and backups. */
  file: 'plammer',
  /** The folder, inside the system's folder for app data, where the records are kept. */
  data: 'Plammer',
  /** The GitHub repository whose releases are this app's updates. */
  repo: 'hare-sota0819/plammer',
  /**
   * How Windows knows the app: taskbar buttons, pins and the start-at-login entry go by it. It is
   * what Electron made of the first name, and stays as it is through a rename so that a pinned
   * icon keeps being this app's icon.
   */
  id: 'electron.app.archive',
  /** The macOS bundle identifier. Changing it makes macOS ask for calendar access again. */
  bundleId: 'dev.archive.desktop',
  /**
   * What the app was called before, newest first. `data`: folders whose records are taken along
   * the first time a new `data` folder is started. `file`: earlier starts of saved files' names;
   * a file the app writes over and over is removed under those names once it is written anew.
   */
  before: { data: ['archive'], file: ['archive'] },
};

/** A name that can be a file's or a folder's on every system: plain, with no path in it. */
const plain = (value) =>
  typeof value === 'string' &&
  /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(value) &&
  !/[ .]$/.test(value);

/** Throws when a value would break packaging, the update or the data folder. */
function check(value = brand) {
  const fail = (what) => {
    throw new Error(`brand.cjs: ${what}`);
  };
  if (typeof value.name !== 'string' || !value.name.trim() || value.name.length > 40)
    fail('name is the name people see, up to 40 characters');
  for (const key of ['program', 'file', 'data'])
    if (!plain(value[key])) fail(`${key} must be a plain file name`);
  // Exported files are named after it, and the app only writes names made of these.
  if (!/^[\w.-]{1,40}$/.test(value.file)) fail('file has letters, digits, dots and dashes only');
  if (!/^[\w.-]+\/[\w.-]+$/.test(value.repo)) fail('repo is written owner/name');
  if (!/^[\w.-]{1,128}$/.test(value.id)) fail('id has letters, digits, dots and dashes only');
  if (!/^[A-Za-z0-9.-]+$/.test(value.bundleId)) fail('bundleId is written like dev.name.app');
  if (!Array.isArray(value.before?.data) || !value.before.data.every(plain))
    fail('before.data lists plain folder names');
  if (
    !Array.isArray(value.before?.file) ||
    !value.before.file.every((name) => /^[\w.-]{1,40}$/.test(name))
  )
    fail('before.file lists earlier starts of file names');
  return value;
}

module.exports = Object.assign(check(brand), { plain, check });
