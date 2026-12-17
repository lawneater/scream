const { app, BrowserWindow, ipcMain, session, webFrameMain } = require('electron')
const path = require('path')

// exposes video.audioTracks so dual-audio files can switch language (off by default in Chromium)
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks')

let win, client, server, listening, torrent, WebTorrent

// bare magnets (no trackers) starve on DHT alone; append public trackers like any client does
const TRACKERS = ['udp://tracker.opentrackr.org:1337/announce', 'udp://open.stealth.si:80/announce', 'udp://explodie.org:6969/announce']

// file `idx` of the magnet (-1 or missing: the first video); the last torrent stops and its files are deleted
ipcMain.handle('stream', async (_, magnet, idx = -1) => new Promise(async (resolve, reject) => {
  // webtorrent ships as ESM with top-level await, so it must be imported dynamically
  WebTorrent ??= (await import('webtorrent')).default
  client ??= new WebTorrent()
  torrent?.destroy({ destroyStore: true })
  if (!magnet.includes('tr=')) magnet += TRACKERS.map(t => `&tr=${encodeURIComponent(t)}`).join('')
  const t = torrent = client.add(magnet)
  t.on('error', reject)
  // no details from the swarm in 30 s: give up, so the page tries the next torrent (it used to wait forever)
  const timer = setTimeout(() => {
    if (t.ready) return
    t.destroy({ destroyStore: true })
    if (torrent === t) torrent = null
    reject(new Error('no peers sent the torrent\'s details'))
  }, 30000)
  t.on('ready', async () => {
    clearTimeout(timer)
    const file = t.files[idx] || t.files.find(f => /\.(mp4|webm|mkv|m4v|mov|avi)$/i.test(f.name)) || t.files[0]
    for (const f of t.files) if (f !== file) f.deselect() // only the episode, not the whole season pack
    // localhost HTTP bridge so <video> can read the file; the content itself comes from the P2P swarm.
    // in webtorrent 2.8+ the server lives on the client and routes by file path, not index: /webtorrent/{infoHash}/{path}
    // started once, for every torrent after it too (a second listen() throws)
    server ??= client.createServer()
    listening ??= new Promise(ok => server.listen(0, '127.0.0.1', ok))
    await listening
    if (t !== torrent) return // the next one was asked for meanwhile
    resolve({ url: `http://127.0.0.1:${server.address().port}/webtorrent/${t.infoHash}/${encodeURI(file.path.replace(/\\/g, '/'))}`, name: file.name })
    const iv = setInterval(() => {
      if (!win || win.isDestroyed()) return clearInterval(iv)
      win.webContents.send('stats', { progress: file.progress, down: t.downloadSpeed, peers: t.numPeers })
    }, 500)
    t.once('close', () => clearInterval(iv))
  })
}))

ipcMain.handle('stop-torrent', () => { torrent?.destroy({ destroyStore: true }); torrent = null })

// subtitle URLs (and reanime's anime episode lookups) are fetched in main; the renderer has no CORS-free access to them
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
  win.removeMenu() // no File/Edit/View bar: the app is a player now, not a dev tool
  filterSubtitles(win.webContents)
  win.loadFile('index.html')
}

// The embed players' subtitle files (OpenSubtitles) open with ad cues: every frame (embeds included) gets subfilter.js,
// which filters subtitle text as the player downloads it (same filter as the P2P subs; the iPhone app injects it too)
const SUB_PATCH = require('fs').readFileSync(path.join(__dirname, 'subfilter.js'), 'utf8') + ';patchSubtitleDownloads()'
function filterSubtitles (wc) {
  // shortcut: injected after each frame loads, so a player that fetches subtitles during page load keeps their ads; move to a preload if one does
  wc.on('did-frame-finish-load', (_, isMain, pid, rid) => { if (!isMain) webFrameMain.fromId(pid, rid)?.executeJavaScript(SUB_PATCH).catch(() => {}) })
}

// kill every window.open / target=_blank, including from embed iframes (ad popups). Not 'deny': ad scripts keep a
// click-eating overlay until window.open returns a window, so let it "succeed" hidden and destroy it at once.
// Also block embeds redirecting the whole app (top.location = ad); the app itself never navigates its top frame
app.on('web-contents-created', (_, wc) => {
  wc.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false } }))
  wc.on('did-create-window', w => w.destroy())
  wc.on('will-navigate', e => e.preventDefault())
})

// embed popunder tags: these hijack clicks (dead player controls) and spawn popups, so they never load.
// ad-rules.json is WebKit content-blocker format, shared with the iPhone app; its url-filters are valid JS regexes.
// shortcut: hand-picked patterns seen on vidsrc/2embed; add new ones there when a host's ads come back
const AD_RULES = require('./ad-rules.json').map(r => new RegExp(r.trigger['url-filter'], 'i'))
// Aegis Shield (vidsync) refuses "automated browsers", and its bot-detect reads the Electron fingerprint,
// not the UA — a spoofed UA alone still walled. The embeds carry the escape hatch: `?aegis=bypass` in the
// URL makes the player set its own bypass flag and skip the check. renderer.js appends it; this only keeps
// the UA out of the "Electron" tell for the hosts that do read it.
// session, not webContents: the embeds are iframes with their own frame UAs, and this must reach every one.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
app.whenReady().then(() => {
  session.defaultSession.setUserAgent(UA)
  session.defaultSession.webRequest.onBeforeRequest((d, cb) => cb({ cancel: d.resourceType === 'script' && AD_RULES.some(r => r.test(d.url)) }))
  createWindow()
})
app.on('window-all-closed', () => { client?.destroy(); app.quit() })
