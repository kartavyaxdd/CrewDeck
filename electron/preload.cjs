const { contextBridge, ipcRenderer } = require('electron');

const listen = (channel) => (fn) => {
  const handler = (_e, value) => fn(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};

contextBridge.exposeInMainWorld('crewdeck', {
  loadState: () => ipcRenderer.invoke('state:load'),
  saveState: (s) => ipcRenderer.invoke('state:save', s),
  engine: Object.fromEntries(['load', 'configure', 'send', 'start', 'stop', 'newSession', 'build', 'changes', 'apply', 'discard']
    .map((name) => [name, (folder, ...args) => ipcRenderer.invoke(`engine:${name}`, folder, ...args)])),
  onEngineEvent: listen('engine:event'),
  pickFolder: () => ipcRenderer.invoke('pick-folder'),
  folderExists: (folder) => ipcRenderer.invoke('folder:exists', folder),
  startupFolder: () => ipcRenderer.invoke('startup-folder'),
  appInfo: () => ipcRenderer.invoke('app:info'),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  checkTools: (commands) => ipcRenderer.invoke('tools:check', commands),
  diagnostics: () => ipcRenderer.invoke('app:diagnostics'),
  logError: (detail) => ipcRenderer.invoke('app:log-error', detail),
  onOpenFolder: listen('open-folder'),
});
