// A bare Chromium window for smoke.cjs: Electron with nothing of the desktop app in it.
const { app, BrowserWindow } = require('electron');
app.whenReady().then(() => {
  const win = new BrowserWindow({ width: 390, height: 844, useContentSize: true, frame: false });
  void win.loadURL('about:blank');
});
