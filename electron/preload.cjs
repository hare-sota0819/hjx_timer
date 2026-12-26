const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('focusdesk', {
  platform: process.platform,
  command: (name, payload) => ipcRenderer.invoke('focusdesk:command', name, payload),
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('focusdesk:state', listener);
    return () => ipcRenderer.removeListener('focusdesk:state', listener);
  },
  onSound: (callback) => {
    const listener = (_event, kind) => callback(kind);
    ipcRenderer.on('focusdesk:sound', listener);
    return () => ipcRenderer.removeListener('focusdesk:sound', listener);
  },
  // The mini timer's window is told when it folds to its mark and when it opens.
  onFold: (callback) => {
    const listener = (_event, fold) => callback(fold);
    ipcRenderer.on('focusdesk:fold', listener);
    return () => ipcRenderer.removeListener('focusdesk:fold', listener);
  },
  onNotice: (callback) => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('focusdesk:notice', listener);
    return () => ipcRenderer.removeListener('focusdesk:notice', listener);
  },
});
