const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('doska', {
  openFiles: () => ipcRenderer.invoke('open-files'),
  openDropped: (list) => ipcRenderer.invoke('open-paths', list.map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
  pickImage: () => ipcRenderer.invoke('pick-image'),
  pasteImage: () => ipcRenderer.invoke('paste-image'),
  chromeProfiles: () => ipcRenderer.invoke('chrome-profiles'),
  chromeUse: (profile) => ipcRenderer.invoke('chrome-use', profile),
  chromeBookmarks: () => ipcRenderer.invoke('chrome-bookmarks'),
  liftFullscreen: () => ipcRenderer.send('lift-fullscreen'),
  tabMenu: (tab) => ipcRenderer.send('tab-menu', tab),
  mouseNav: (button) => ipcRenderer.send('mouse-nav', button),
  downloads: () => ipcRenderer.invoke('downloads'),
  downloadAction: (id, what) => ipcRenderer.invoke('download-action', id, what),
  history: (q) => ipcRenderer.invoke('history', q),
  historyRemove: (entry) => ipcRenderer.invoke('history-remove', entry),
  suggest: (q) => ipcRenderer.invoke('suggest', q),
  ownBookmarks: () => ipcRenderer.invoke('own-bookmarks'),
  ownToggle: (mark) => ipcRenderer.invoke('own-toggle', mark),
  saveSession: (tabs) => ipcRenderer.send('session', tabs),
  previousSession: () => ipcRenderer.invoke('previous-session'),
  savePage: (id) => ipcRenderer.invoke('save-page', id),
  info: () => ipcRenderer.invoke('app-info'),
  updateCheck: () => ipcRenderer.invoke('update-check'),
  updateInstall: () => ipcRenderer.invoke('update-install'),
  fullscreen: () => ipcRenderer.send('fullscreen'),
  on: (channel, fn) => {
    if (['new-tab', 'command', 'tab-command', 'audible', 'downloads', 'update', 'update-progress'].includes(channel)) ipcRenderer.on(channel, (_e, ...args) => fn(...args));
  },
});
