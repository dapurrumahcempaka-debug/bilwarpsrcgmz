const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('alf', {
  onConfig: cb => ipcRenderer.on('config', (_, c) => cb(c)),
  onSettings: cb => ipcRenderer.on('settings-updated', (_, s) => cb(s)),
  onStatus: cb => ipcRenderer.on('status', (_, s) => cb(s)),
  setMode: m => ipcRenderer.send('mode', m),
  rediscover: () => ipcRenderer.send('rediscover'),
  getSettings: () => ipcRenderer.invoke('get-settings'),
  verifyPin: pin => ipcRenderer.invoke('verify-pin', pin),
  saveSettings: patch => ipcRenderer.invoke('save-settings', patch),
  pullServer: () => ipcRenderer.invoke('pull-server'),
  changePin: pin => ipcRenderer.invoke('change-pin', pin),
  testServer: (host, port) => ipcRenderer.invoke('test-server', host, port),
  power: action => ipcRenderer.invoke('power', action),
  exitApp: () => ipcRenderer.invoke('exit-app'),
  captureScreen: w => ipcRenderer.invoke('capture-screen', w)
});
