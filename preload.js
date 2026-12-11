const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('scream', {
  stream: magnet => ipcRenderer.invoke('stream', magnet),
  fetchSub: url => ipcRenderer.invoke('fetch-sub', url),
  onStats: cb => ipcRenderer.on('stats', (_, s) => cb(s))
})
