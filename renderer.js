const $ = id => document.getElementById(id)
const video = $('video'), embed = $('embed')
const status = m => { $('status').textContent = m }
const sayName = () => window.__name || ''

// ---------- views ----------
const VIEWS = ['home', 'results', 'title', 'player']
let cur = null // current title: { type, id, imdb, name, s, e }

function show (v) {
  for (const x of VIEWS) $(x).hidden = x !== v
  if (v !== 'player') { embed.src = 'about:blank'; video.pause() }
}

// ---------- OMDb (replaces TMDB: free key, email only, no Project URL) ----------
const omdbKey = () => $('apikey').value.trim()
$('apikey').value = localStorage.omdbkey || ''
$('apikey').onchange = () => { localStorage.omdbkey = omdbKey() }

async function omdb (params) {
  const r = await fetch(`https://www.omdbapi.com/?apikey=${omdbKey()}&${params}`)
  const j = await r.json()
  if (j.Response === 'False') throw new Error(j.Error || `OMDb HTTP ${r.status}`)
  return j
}

// ---------- home: catalogue rows (OMDb has no trending endpoint, so: curated + search-driven) ----------
const ROWS = [
  ['Top Rated Movies', { s: 'top rated', type: 'movie' }],
  ['Popular Movies', { s: 'popular', type: 'movie' }],
  ['Top Rated TV', { s: 'top rated', type: 'series' }],
]

async function loadHome () {
  show('home')
  $('home').innerHTML = ''
  if (!omdbKey()) return status('Paste a free OMDb key in the header (omdbapi.com/apikey.aspx — email only, no URL)')
  status('Loading…')
  try {
    const rows = await Promise.all(ROWS.map(([, p]) => omdb(`s=${encodeURIComponent(p.s)}&type=${p.type}`)))
    rows.forEach((data, i) => {
      const items = (data.Search || []).filter(m => m.Poster !== 'N/A')
      if (!items.length) return
      const sec = document.createElement('section')
      sec.className = 'row'
      const h = document.createElement('h2')
      h.textContent = ROWS[i][0]
      const cards = document.createElement('div')
      cards.className = 'cards'
      for (const m of items) cards.append(card(m.Type, m))
      sec.append(h, cards)
      $('home').append(sec)
    })
    status('')
  } catch (e) { status(`Home: ${e.message}`) }
}

function card (type, m) {
  const el = document.createElement('div')
  el.className = 'card'
  const img = document.createElement('img')
  img.loading = 'lazy'
  img.src = m.Poster
  const cap = document.createElement('div')
  cap.className = 'cap'
  cap.textContent = m.Title || ''
  const yr = document.createElement('span')
  yr.textContent = (m.Year || '').slice(0, 4)
  cap.append(yr)
  el.append(img, cap)
  el.onclick = () => openTitle(m.imdbID)
  return el
}

// ---------- search ----------
async function doSearch () {
  const q = $('q').value.trim()
  if (!q) return
  if (!omdbKey()) return status('Paste an OMDb key first')
  status('Searching…')
  try {
    const { Search } = await omdb(`s=${encodeURIComponent(q)}`)
    const items = (Search || []).filter(m => m.Poster !== 'N/A')
    $('results').innerHTML = ''
    const h = document.createElement('h2')
    h.textContent = `Results for “${q}”`
    const cards = document.createElement('div')
    cards.className = 'cards wrap'
    for (const m of items) cards.append(card(m.Type, m))
    $('results').append(h, cards)
    show('results')
    status(items.length ? '' : 'No results')
  } catch (e) { status(`Search: ${e.message}`) }
}
$('search').onclick = doSearch
$('q').onkeydown = e => { if (e.key === 'Enter') doSearch() }

// ---------- title page ----------
async function openTitle (imdb) {
  show('title')
  $('title').innerHTML = '<p class="muted pad">Loading…</p>'
  try {
    const t = await omdb(`i=${imdb}&plot=full`)
    const type = t.Type === 'series' ? 'series' : 'movie'
    cur = { type, imdb, name: `${t.Title} (${(t.Year || '').slice(0, 4)})` }

    const head = document.createElement('div')
    head.className = 'detail'
    head.innerHTML = `
      ${t.Poster !== 'N/A' ? `<img class="poster" src="${t.Poster}">` : ''}
      <div class="meta">
        <h1></h1>
        <div class="chips">
          ${t.imdbRating !== 'N/A' ? `<span class="chip">★ ${t.imdbRating}</span>` : ''}
          ${t.Genre !== 'N/A' ? t.Genre.split(', ').map(g => `<span class="chip">${g}</span>`).join('') : ''}
          ${t.Runtime !== 'N/A' ? `<span class="chip">${t.Runtime}</span>` : ''}
          ${t.totalSeasons ? `<span class="chip">${t.totalSeasons} season${t.totalSeasons > 1 ? 's' : ''}</span>` : ''}
        </div>
        <p class="overview"></p>
        <div class="actions"></div>
      </div>`
    head.querySelector('h1').textContent = `${t.Title} (${(t.Year || '').slice(0, 4)})`
    head.querySelector('.overview').textContent = t.Plot || ''
    $('title').innerHTML = ''
    $('title').append(head)

    const actions = head.querySelector('.actions')
    if (type === 'movie') {
      const b = document.createElement('button')
      b.className = 'play'
      b.textContent = '▶ Play'
      b.onclick = () => play({ s: 0, e: 0 })
      actions.append(b)
    } else {
      const n = Math.max(1, +t.totalSeasons || 1)
      const sel = document.createElement('select')
      for (let i = 1; i <= n; i++) sel.append(new Option(`Season ${i}`, i))
      sel.onchange = () => loadEps(imdb, +sel.value)
      actions.append(sel)
      const list = document.createElement('div')
      list.id = 'eps'
      list.className = 'eps'
      $('title').append(list)
      loadEps(imdb, 1)
    }
    status('')
  } catch (e) { status(`Title: ${e.message}`) }
}

async function loadEps (imdb, season) {
  const list = $('eps')
  list.innerHTML = '<p class="muted pad">Loading episodes…</p>'
  try {
    const { Episodes } = await omdb(`i=${imdb}&Season=${season}`)
    list.innerHTML = ''
    for (const ep of Episodes || []) {
      const el = document.createElement('div')
      el.className = 'ep'
      el.innerHTML = `
        ${ep.Poster && ep.Poster !== 'N/A' ? `<img loading="lazy" src="${ep.Poster}">` : '<div class="still"></div>'}
        <div class="epmeta">
          <b>${ep.Episode}. ${ep.Title || ''}</b>
          <span class="muted">${[ep.Runtime, ep.Released].filter(v => v && v !== 'N/A').join(' · ')}</span>
          <p></p>
        </div>`
      el.querySelector('p').textContent = ep.Plot || ''
      el.onclick = () => play({ s: season, e: +ep.Episode })
      list.append(el)
    }
    if (!(Episodes || []).length) list.innerHTML = '<p class="muted pad">No episodes.</p>'
  } catch (e) { list.innerHTML = `<p class="muted pad">Episodes: ${e.message}</p>` }
}

// ---------- player: embed hosts + P2P ----------
// free embed providers, like the mirror sites use; all take IMDb ids now (Vidsrc.me's TMDB route dropped with the TMDB layer)
const HOSTS = [
  { name: 'Vidsrc', url: c => c.s ? `https://vidsrc.to/embed/tv/${c.imdb}/${c.s}/${c.e}` : `https://vidsrc.to/embed/movie/${c.imdb}` },
  { name: 'Vidsrc.net', url: c => c.s ? `https://vidsrc.net/embed/tv/${c.imdb}/${c.s}/${c.e}` : `https://vidsrc.net/embed/movie/${c.imdb}` },
  { name: 'Vidsrc.me', url: c => `https://vidsrc.me/embed/${c.s ? 'tv' : 'movie'}/${c.imdb}${c.s ? `/${c.s}/${c.e}` : ''}` },
  { name: '2Embed', url: c => c.s ? `https://www.2embed.cc/embedtv/${c.imdb}&s=${c.s}&e=${c.e}` : `https://www.2embed.cc/embed/${c.imdb}` },
]
const needsImdb = () => true

function play (info) {
  cur = { ...cur, ...info }
  $('ptitle').textContent = cur.name + (cur.s ? `  S${String(cur.s).padStart(2, '0')}E${String(cur.e).padStart(2, '0')}` : '')
  show('player')
  setSource('embed')
  renderServers()
}

function renderServers () {
  const bar = $('servers')
  bar.innerHTML = ''
  let first
  for (const h of HOSTS) {
    const b = document.createElement('button')
    b.textContent = h.name
    if (needsImdb(h) && !cur.imdb) { b.disabled = true; b.title = 'this title has no IMDb id' }
    // needsImdb is now always true (every host takes IMDb ids); kept for the disabled-state guard
    else {
      b.onclick = () => {
        embed.src = h.url(cur)
        for (const x of bar.children) x.classList.toggle('on', x === b)
      }
      first ??= b
    }
    bar.append(b)
  }
  if (first) first.onclick()
  else status(`${cur.name}: no host can resolve this (no IMDb id)`)
}

function setSource (src) {
  $('tab-embed').classList.toggle('on', src === 'embed')
  $('tab-p2p').classList.toggle('on', src === 'p2p')
  $('servers').hidden = src !== 'embed'
  $('p2p').hidden = src !== 'p2p'
  embed.hidden = src !== 'embed'
  video.hidden = src !== 'p2p'
  if (src === 'embed') video.pause()
}
$('tab-embed').onclick = () => setSource('embed')
$('tab-p2p').onclick = () => setSource('p2p')
$('back').onclick = () => cur ? openTitle(cur.imdb) : loadHome()
$('logo').onclick = loadHome

// ---------- P2P (WebTorrent) ----------
// P2P runs in Electron's main process; the iPhone app has no bridge, so it gets streams only
$('tab-p2p').hidden = !window.scream
window.scream?.onStats(s => {
  $('stats').textContent = `${(s.progress * 100).toFixed(0)}% done · ${(s.down / 1024).toFixed(0)} kB/s · ${s.peers} peers`
})

$('play').onclick = async () => {
  try {
    const { url, name } = await window.scream.stream($('magnet').value.trim())
    window.__name = name
    video.src = url
    setSource('p2p')
    video.play().catch(() => {})
    status(`Streaming ${name}`)
  } catch (err) {
    status(`Error: ${err.message}`)
  }
}

// local subtitle file
$('subfile').onchange = async e => {
  const f = e.target.files[0]
  if (f) addSub(await f.text(), f.name)
}

// subtitle URL, and the mirror list: try each in order until one returns usable cues
async function loadSubUrls (urls) {
  for (const u of urls.filter(Boolean)) {
    try {
      const text = await window.scream.fetchSub(u.trim())
      if (!text.includes('-->')) throw new Error('not a subtitle file')
      addSub(text, decodeURIComponent(u.split('/').pop() || u))
      return
    } catch (err) {
      console.warn(u, err.message)
    }
  }
  status(`No mirror served a usable subtitle for ${sayName()}`)
}
$('subload').onclick = () => loadSubUrls([$('suburl').value])
$('mirrorload').onclick = () => loadSubUrls($('mirrors').value.split('\n'))

// mirror subs ship whole ad cues (provider credits, "become VIP member", bare URLs): drop every cue that has an ad line.
// Cues are blank-line separated blocks, and the blank lines must survive or the cues run together
const AD_LINE = /^\s*(https?:\/\/|www\.)\S+\s*$|subtitles?\s+(by|downloaded|provided)|downloaded\s+from|ads?\s+by|ad-?transfer|subsplash|divxstage|opensubtitles|vip\s+member|remove\s+all\s+ads/i
function stripAds (text) {
  return text.replace(/\r/g, '').split(/\n\s*\n/).filter(cue => !cue.split('\n').some(l => AD_LINE.test(l))).join('\n\n')
}

function addSub (text, label) {
  // drop ad cues, then SRT -> VTT: dots instead of commas in timestamps, plus the WEBVTT header
  text = stripAds(text)
  const vtt = text.trim().startsWith('WEBVTT') ? text : 'WEBVTT\n\n' + text.replace(/\r/g, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
  video.querySelectorAll('track').forEach(t => t.remove())
  const track = document.createElement('track')
  track.kind = 'subtitles'
  track.label = label
  track.src = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }))
  video.append(track)
  track.addEventListener('load', () => { track.track.mode = 'showing' })
  status(`Subtitles: ${label}`)
}

// audio: tracks inside the file (main.js enables video.audioTracks) plus one optional
// external track from the mirror list, played by a hidden <audio> kept in sync
const sel = $('audio')
const extAudio = new Audio()
let extLabel = ''
const useExt = () => sel.value === 'ext'

function fillAudio () {
  sel.innerHTML = ''
  const tracks = video.audioTracks || []
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i]
    sel.append(new Option(t.label || t.language || `Track ${i + 1}`, i))
  }
  if (extLabel) sel.append(new Option(`External: ${extLabel}`, 'ext', false, true))
  sel.disabled = sel.options.length < 2
}

function syncAudio () {
  if (!useExt()) return
  if (Math.abs(extAudio.currentTime - video.currentTime) > 0.3) extAudio.currentTime = video.currentTime
  extAudio.playbackRate = video.playbackRate
  extAudio.volume = video.volume
  video.paused ? extAudio.pause() : extAudio.play().catch(() => {})
}
for (const ev of ['play', 'pause', 'seeked', 'ratechange', 'volumechange', 'timeupdate']) video.addEventListener(ev, syncAudio)

sel.onchange = () => {
  video.muted = useExt()
  if (!useExt()) {
    extAudio.pause()
    const tracks = video.audioTracks || []
    for (let i = 0; i < tracks.length; i++) tracks[i].enabled = i === +sel.value
  }
  syncAudio()
}

video.addEventListener('loadedmetadata', () => {
  fillAudio()
  sel.onchange()
  if (!video.audioTracks) status(`${sayName()} — audio track switching unavailable`)
})

async function loadAudioUrls (urls) {
  for (const u of urls.map(s => s.trim()).filter(Boolean)) {
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timeout')), 10000)
        extAudio.oncanplay = () => { clearTimeout(timer); resolve() }
        extAudio.onerror = () => { clearTimeout(timer); reject(new Error('cannot play')) }
        extAudio.src = u
      })
      extLabel = decodeURIComponent(u.split('/').pop() || u)
      fillAudio()
      sel.onchange()
      status(`Audio: ${extLabel}`)
      return
    } catch (err) {
      console.warn(u, err.message)
    }
  }
  status('No mirror served playable audio')
}
$('audiomirrorload').onclick = () => loadAudioUrls($('mirrors').value.split('\n'))

loadHome()