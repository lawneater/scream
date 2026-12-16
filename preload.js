const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('scream', {
  stream: (magnet, idx) => ipcRenderer.invoke('stream', magnet, idx),
  stopTorrent: () => ipcRenderer.invoke('stop-torrent'),
  fetchSub: url => ipcRenderer.invoke('fetch-sub', url),
  onStats: cb => ipcRenderer.on('stats', (_, s) => cb(s))
})
