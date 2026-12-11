const video = document.getElementById('video')
const statusEl = document.getElementById('status')
const statsEl = document.getElementById('stats')
const status = msg => { statusEl.textContent = msg }
const sayName = () => window.__name || ''

window.scream.onStats(s => {
  statsEl.textContent = `${(s.progress * 100).toFixed(0)}% done · ${(s.down / 1024).toFixed(0)} kB/s · ${s.peers} peers`
})

document.getElementById('play').onclick = async () => {
  try {
    const { url, name } = await window.scream.stream(document.getElementById('magnet').value.trim())
    window.__name = name
    video.src = url
    embed.hidden = true
    video.hidden = false
    video.play().catch(() => {})
    status(`Streaming ${name}`)
  } catch (err) {
    status(`Error: ${err.message}`)
  }
}

// local subtitle file
document.getElementById('subfile').onchange = async e => {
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
document.getElementById('subload').onclick = () => loadSubUrls([document.getElementById('suburl').value])
document.getElementById('mirrorload').onclick = () => loadSubUrls(document.getElementById('mirrors').value.split('\n'))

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
const sel = document.getElementById('audio')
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
document.getElementById('audiomirrorload').onclick = () => loadAudioUrls(document.getElementById('mirrors').value.split('\n'))

// --- site: TMDB search -> poster grid -> embed player by IMDb ID ---
const qEl = document.getElementById('q')
const grid = document.getElementById('grid')
const embed = document.getElementById('embed')
const keyEl = document.getElementById('tmdbkey')
keyEl.value = localStorage.tmdbkey || ''
keyEl.onchange = () => { localStorage.tmdbkey = keyEl.value.trim() }
// embed host, like the mirror sites use; if the domain dies, its mirrors are vidsrc.to / vidsrc.cc
const EMBED = 'https://vidsrc.xyz/embed/movie/'

document.getElementById('search').onclick = async () => {
  const query = qEl.value.trim()
  if (!query) return
  const key = keyEl.value.trim()
  if (!key) return status('Add a TMDB API key (themoviedb.org → settings → API, v3)')
  status('Searching…')
  try {
    const r = await fetch(`https://api.themoviedb.org/3/search/movie?api_key=${key}&query=${encodeURIComponent(query)}`)
    const { results } = await r.json()
    grid.innerHTML = ''
    for (const m of results.filter(m => m.poster_path)) {
      const img = document.createElement('img')
      img.src = `https://image.tmdb.org/t/p/w185${m.poster_path}`
      img.title = `${m.title} (${(m.release_date || '').slice(0, 4)})`
      img.onclick = () => openMovie(m.id)
      grid.append(img)
    }
    grid.hidden = false
    embed.hidden = true
    video.hidden = true
    status(results.length ? '' : 'No results')
  } catch (err) {
    status(`Search error: ${err.message}`)
  }
}

// movies only; tv would need season/episode in the embed URL
async function openMovie (tmdbId) {
  status('Resolving…')
  const r = await fetch(`https://api.themoviedb.org/3/movie/${tmdbId}?api_key=${keyEl.value.trim()}`)
  const m = await r.json()
  if (!m.imdb_id) return status(`${m.title}: no IMDb id`)
  embed.src = EMBED + m.imdb_id
  embed.hidden = false
  grid.hidden = true
  video.hidden = true
  status(`${m.title} (${(m.release_date || '').slice(0, 4)})`)
}
