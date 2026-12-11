const { app, BrowserWindow, ipcMain } = require('electron')
const path = require('path')

// exposes video.audioTracks so dual-audio files can switch language (off by default in Chromium)
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks')

let win, client, server, torrent, WebTorrent

// bare magnets (no trackers) starve on DHT alone; append public trackers like any client does
const TRACKERS = ['udp://tracker.opentrackr.org:1337/announce', 'udp://open.stealth.si:80/announce', 'udp://explodie.org:6969/announce']

ipcMain.handle('stream', async (_, magnet) => new Promise(async (resolve, reject) => {
  // webtorrent ships as ESM with top-level await, so it must be imported dynamically
  WebTorrent ??= (await import('webtorrent')).default
  client ??= new WebTorrent()
  torrent?.destroy()
  if (!magnet.includes('tr=')) magnet += TRACKERS.map(t => `&tr=${encodeURIComponent(t)}`).join('')
  torrent = client.add(magnet)
  torrent.on('error', reject)
  torrent.on('ready', () => {
    const file = torrent.files.find(f => /\.(mp4|webm|mkv|m4v|mov|avi)$/i.test(f.name)) || torrent.files[0]
    // localhost HTTP bridge so <video> can read the file; the content itself comes from the P2P swarm.
    // in webtorrent 2.8+ the server lives on the client and routes by file path, not index: /webtorrent/{infoHash}/{path}
    server ??= client.createServer()
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      resolve({ url: `http://127.0.0.1:${port}/webtorrent/${torrent.infoHash}/${encodeURI(file.path.replace(/\\/g, '/'))}`, name: file.name })
    })
    const iv = setInterval(() => {
      if (!win || win.isDestroyed()) return clearInterval(iv)
      win.webContents.send('stats', { progress: torrent.progress, down: torrent.downloadSpeed, peers: torrent.numPeers })
    }, 500)
    torrent.once('close', () => clearInterval(iv))
  })
}))

// subtitle URLs are fetched in main; the renderer has no CORS-free access to arbitrary hosts
ipcMain.handle('fetch-sub', (_, url) => fetch(url).then(r => {
  if (!r.ok) throw new Error(`HTTP ${r.status}`)
  return r.text()
}))

function createWindow () {
  win = new BrowserWindow({
    width: 1040,
    height: 700,
    title: 'Scream',
    icon: path.join(__dirname, 'icon.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.js') }
  })
  win.loadFile('index.html')
}

app.whenReady().then(createWindow)
app.on('window-all-closed', () => { client?.destroy(); app.quit() })
