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

// ---------- TMDB ----------
const tmdbKey = () => $('tmdbkey').value.trim()
$('tmdbkey').value = localStorage.tmdbkey || ''
$('tmdbkey').onchange = () => { localStorage.tmdbkey = tmdbKey() }

async function tmdb (path, params = '') {
  const r = await fetch(`https://api.themoviedb.org/3${path}?api_key=${tmdbKey()}${params ? '&' + params : ''}`)
  if (!r.ok) throw new Error(`TMDB HTTP ${r.status}`)
  return r.json()
}

// ---------- home: catalogue rows ----------
const ROWS = [
  ['Trending Movies', '/trending/movie/week'],
  ['Popular Movies', '/movie/popular'],
  ['Top Rated Movies', '/movie/top_rated'],
  ['Trending TV', '/trending/tv/week'],
]

async function loadHome () {
  show('home')
  $('home').innerHTML = ''
  if (!tmdbKey()) return status('Paste a TMDB v3 key in the header (themoviedb.org → settings → API)')
  status('Loading…')
  try {
    const rows = await Promise.all(ROWS.map(([, p]) => tmdb(p)))
    rows.forEach((data, i) => {
      const items = (data.results || []).filter(m => m.poster_path)
      if (!items.length) return
      const sec = document.createElement('section')
      sec.className = 'row'
      const h = document.createElement('h2')
      h.textContent = ROWS[i][0]
      const cards = document.createElement('div')
      cards.className = 'cards'
      for (const m of items) cards.append(card(m.media_type || 'movie', m))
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
  img.src = `https://image.tmdb.org/t/p/w342${m.poster_path}`
  const cap = document.createElement('div')
  cap.className = 'cap'
  cap.textContent = m.title || m.name || ''
  const yr = document.createElement('span')
  yr.textContent = (m.release_date || m.first_air_date || '').slice(0, 4)
  cap.append(yr)
  el.append(img, cap)
  el.onclick = () => openTitle(type, m.id)
  return el
}

// ---------- search ----------
async function doSearch () {
  const q = $('q').value.trim()
  if (!q) return
  if (!tmdbKey()) return status('Paste a TMDB v3 key first')
  status('Searching…')
  try {
    const { results } = await tmdb('/search/multi', `query=${encodeURIComponent(q)}`)
    const items = (results || []).filter(m => m.poster_path && (m.media_type === 'movie' || m.media_type === 'tv'))
    $('results').innerHTML = ''
    const h = document.createElement('h2')
    h.textContent = `Results for “${q}”`
    const cards = document.createElement('div')
    cards.className = 'cards wrap'
    for (const m of items) cards.append(card(m.media_type, m))
    $('results').append(h, cards)
    show('results')
    status(items.length ? '' : 'No results')
  } catch (e) { status(`Search: ${e.message}`) }
}
$('search').onclick = doSearch
$('q').onkeydown = e => { if (e.key === 'Enter') doSearch() }

// ---------- title page ----------
async function openTitle (type, id) {
  show('title')
  $('title').innerHTML = '<p class="muted pad">Loading…</p>'
  try {
    const t = await tmdb(`/${type}/${id}`)
    const year = (t.release_date || t.first_air_date || '').slice(0, 4)
    cur = { type, id, imdb: t.imdb_id || '', name: `${t.title || t.name} (${year})` }

    const head = document.createElement('div')
    head.className = 'detail'
    if (t.backdrop_path) head.style.backgroundImage = `linear-gradient(rgba(11,13,16,.55), rgba(11,13,16,.96)), url(https://image.tmdb.org/t/p/w1280${t.backdrop_path})`
    head.innerHTML = `
      ${t.poster_path ? `<img class="poster" src="https://image.tmdb.org/t/p/w342${t.poster_path}">` : ''}
      <div class="meta">
        <h1></h1>
        <div class="chips">
          ${t.vote_average ? `<span class="chip">★ ${t.vote_average.toFixed(1)}</span>` : ''}
          ${(t.genres || []).map(g => `<span class="chip">${g.name}</span>`).join('')}
          ${t.runtime ? `<span class="chip">${Math.floor(t.runtime / 60)}h ${t.runtime % 60}m</span>` : ''}
          ${t.number_of_seasons ? `<span class="chip">${t.number_of_seasons} season${t.number_of_seasons > 1 ? 's' : ''}</span>` : ''}
        </div>
        <p class="overview"></p>
        <div class="actions"></div>
      </div>`
    head.querySelector('h1').textContent = `${t.title || t.name} (${year})`
    head.querySelector('.overview').textContent = t.overview || ''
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
      const seasons = (t.seasons || []).filter(s => s.season_number > 0)
      const sel = document.createElement('select')
      for (const s of seasons) sel.append(new Option(`${s.name || 'Season ' + s.season_number} · ${s.episode_count} ep`, s.season_number))
      sel.onchange = () => loadEps(id, +sel.value)
      actions.append(sel)
      const list = document.createElement('div')
      list.id = 'eps'
      list.className = 'eps'
      $('title').append(list)
      if (seasons.length) loadEps(id, seasons[0].season_number)
    }
    status('')
  } catch (e) { status(`Title: ${e.message}`) }
}

async function loadEps (id, season) {
  const list = $('eps')
  list.innerHTML = '<p class="muted pad">Loading episodes…</p>'
  try {
    const { episodes } = await tmdb(`/tv/${id}/season/${season}`)
    list.innerHTML = ''
    for (const ep of episodes || []) {
      const el = document.createElement('div')
      el.className = 'ep'
      el.innerHTML = `
        ${ep.still_path ? `<img loading="lazy" src="https://image.tmdb.org/t/p/w300${ep.still_path}">` : '<div class="still"></div>'}
        <div class="epmeta">
          <b>${ep.episode_number}. ${ep.name || ''}</b>
          <span class="muted">${ep.runtime ? ep.runtime + ' min' : ''}${ep.air_date ? ' · ' + ep.air_date : ''}</span>
          <p></p>
        </div>`
      el.querySelector('p').textContent = ep.overview || ''
      el.onclick = () => play({ s: season, e: ep.episode_number })
      list.append(el)
    }
    if (!(episodes || []).length) list.innerHTML = '<p class="muted pad">No episodes.</p>'
  } catch (e) { list.innerHTML = `<p class="muted pad">Episodes: ${e.message}</p>` }
}

// ---------- player: embed hosts + P2P ----------
// free embed providers, like the mirror sites use; vidsrc.me takes TMDB ids, the rest need IMDb
const HOSTS = [
  { name: 'Vidsrc', url: c => c.s ? `https://vidsrc.to/embed/tv/${c.imdb}/${c.s}/${c.e}` : `https://vidsrc.to/embed/movie/${c.imdb}` },
  { name: 'Vidsrc.net', url: c => c.s ? `https://vidsrc.net/embed/tv/${c.imdb}/${c.s}/${c.e}` : `https://vidsrc.net/embed/movie/${c.imdb}` },
  { name: 'Vidsrc.me', url: c => c.s ? `https://vidsrc.me/embed/tv?tmdb=${c.id}&season=${c.s}&episode=${c.e}` : `https://vidsrc.me/embed/movie?tmdb=${c.id}` },
  { name: '2Embed', url: c => c.s ? `https://www.2embed.cc/embedtv/${c.imdb}&s=${c.s}&e=${c.e}` : `https://www.2embed.cc/embed/${c.imdb}` },
]
const needsImdb = h => h.name !== 'Vidsrc.me'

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
$('back').onclick = () => cur ? openTitle(cur.type, cur.id) : loadHome()
$('logo').onclick = loadHome

// ---------- P2P (WebTorrent) ----------
window.scream.onStats(s => {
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

function addSub (text, label) {
  // SRT -> VTT: dots instead of commas in timestamps, plus the WEBVTT header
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