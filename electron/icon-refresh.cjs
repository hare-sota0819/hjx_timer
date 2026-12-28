'use strict';
// Windows keeps a program's picture from when it first showed it. An update puts a new archive.exe
// where the old one was, and the taskbar goes on showing the old icon, even while the app runs.
// Saving a shortcut again, just as it is, makes Windows look at the picture afresh.
const fs = require('node:fs');
const path = require('node:path');

/** Saves again every shortcut in these folders that opens `program`. Returns the ones it saved. */
function refreshIcons(program, folders, shell) {
  const same = (file) => path.win32.normalize(String(file)).toLowerCase();
  const saved = [];
  for (const folder of folders) {
    let names = [];
    try {
      names = fs.readdirSync(folder).filter((name) => /\.lnk$/i.test(name));
    } catch {
      continue; // Nothing pinned, or no such folder.
    }
    for (const name of names) {
      const file = path.join(folder, name);
      try {
        const link = shell.readShortcutLink(file);
        if (same(link.target) !== same(program)) continue;
        if (shell.writeShortcutLink(file, 'update', { target: link.target })) saved.push(file);
      } catch {
        // Not one that can be read or written; the others may be.
      }
    }
  }
  return saved;
}
/** Where a shortcut to the app is likely to be: pinned to the taskbar or Start, or on the desktop. */
function shortcutFolders(appData, desktop) {
  const pinned = path.join(
    appData,
    'Microsoft',
    'Internet Explorer',
    'Quick Launch',
    'User Pinned',
  );
  return [
    path.join(pinned, 'TaskBar'),
    path.join(pinned, 'StartMenu'),
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    desktop,
  ];
}

module.exports = { refreshIcons, shortcutFolders };
