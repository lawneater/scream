const $ = id => document.getElementById(id)
const video = $('video'), embed = $('embed')
// a message fades after 5 s; progress ("Loading…") stays until the next message replaces it
let statusTimer
const status = m => {
  const el = $('status')
  clearTimeout(statusTimer)
  el.textContent = m
  el.classList.remove('fade')
  if (m && !m.endsWith('…')) statusTimer = setTimeout(() => el.classList.add('fade'), 5000)
}
const sayName = () => window.__name || ''

// ---------- views ----------
const VIEWS = ['home', 'results', 'title', 'player']
let cur = null // current title: { type, id, imdb, name, s, e }

function show (v) {
  for (const x of VIEWS) $(x).hidden = x !== v
  if (v !== 'player') { embed.src = 'about:blank'; video.pause() }
}

// ---------- catalogue: Cinemeta (Stremio's public IMDb catalogue; no key, CORS open) ----------
const CM = 'https://v3-cinemeta.strem.io'
async function cm (path) {
  const r = await fetch(`${CM}/${path}.json`)
  if (!r.ok) throw new Error(`Cinemeta HTTP ${r.status}`)
  return r.json()
}

// watch history, kept only on this device (localStorage, never synced): last played episode per title
// (Continue Watching, Watched Movies, resume) + every episode/movie played (✓ marks; a movie is <id>:0:0)
const stored = (k, d) => { try { return JSON.parse(localStorage[k]) } catch { return d } }
const watchHistory = () => stored('history', [])
const watched = () => new Set(stored('watched', []))
// forget one title (its resume point and every ✓ on it), or everything when no id is given
function forget (id) {
  localStorage.history = JSON.stringify(id ? watchHistory().filter(h => h.id !== id) : [])
  localStorage.watched = JSON.stringify(id ? [...watched()].filter(k => !k.startsWith(id + ':')) : [])
}

// ---------- home: catalogue rows ----------
const ROWS = [
  ['Popular Movies', 'catalog/movie/top'],
  ['Popular Series', 'catalog/series/top'],
  ['Action Movies', 'catalog/movie/top/genre=Action'],
  ['Comedy Movies', 'catalog/movie/top/genre=Comedy'],
  ['Crime Series', 'catalog/series/top/genre=Crime'],
  ['Drama Series', 'catalog/series/top/genre=Drama'],
]

function row (title, items, history = false) {
  const sec = document.createElement('section')
  sec.className = 'row'
  const h = document.createElement('h2')
  h.textContent = title
  const cards = document.createElement('div')
  cards.className = 'cards'
  for (const m of items) cards.append(card(m, history))
  sec.append(h, cards)
  return sec
}

// titles without a cover: hidden (default) or shown as a title tile, from Settings
const hidePosterless = () => localStorage.pref_hideposterless !== '0'

async function loadHome () {
  show('home')
  const home = $('home'), rows = document.createElement('div')
  rows.className = 'rows'
  home.replaceChildren(rows)
  const hist = watchHistory()
  const shows = hist.filter(h => h.type === 'series'), films = hist.filter(h => h.type === 'movie')
  if (shows.length) rows.append(row('Continue Watching', shows, true))
  if (films.length) rows.append(row('Watched Movies', films, true))
  status('Loading…')
  const [results, recs] = await Promise.all([Promise.allSettled(ROWS.map(([, path]) => cm(path))), recommended(hist).catch(() => [])])
  if (recs.length) rows.append(row('Recommended for You', recs))
  results.forEach((r, i) => {
    const items = r.status === 'fulfilled' ? r.value.metas.filter(m => m.poster) : []
    if (items.length) rows.append(row(ROWS[i][0], items))
  })
  const failed = results.find(r => r.status === 'rejected')
  status(failed ? `Some rows didn't load: ${failed.reason.message}` : '')
  // the hero: what you were last watching, else the most popular movie
  const top = hist[0] || (results[0].status === 'fulfilled' && results[0].value.metas[0])
  if (top) hero(top, !!hist[0]).then(h => h && home.prepend(h)).catch(() => {})
}

// Recommended: the favourite genres in your last 10 titles (by type), then the top titles of those genres you haven't
// watched, mixed so one genre doesn't fill the row. Cinemeta only, nothing leaves the device but the catalogue requests.
async function recommended (hist) {
  if (!hist.length) return []
  const metas = (await Promise.allSettled(hist.slice(0, 10).map(h => cm(`meta/${h.type}/${h.id}`))))
    .filter(r => r.status === 'fulfilled').map(r => r.value.meta)
  const score = {}
  for (const m of metas) for (const g of m.genres || []) score[`${m.type}/${g}`] = (score[`${m.type}/${g}`] || 0) + 1
  const top = Object.entries(score).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k.split('/'))
  const seen = new Set(hist.map(h => h.id))
  const lists = (await Promise.allSettled(top.map(([type, g]) => cm(`catalog/${type}/top/genre=${encodeURIComponent(g)}`))))
    .map(r => r.status === 'fulfilled' ? r.value.metas.filter(m => m.poster && !seen.has(m.id)) : [])
  const out = new Map()
  for (let i = 0; out.size < 30 && lists.some(l => l[i]); i++) for (const l of lists) if (l[i]) out.set(l[i].id, l[i])
  return [...out.values()]
}

async function hero (m, resuming) {
  const { meta: t } = await cm(`meta/${m.type}/${m.id}`)
  if (!t.background || !$('title').hidden || $('home').hidden) return null // no picture, or you already moved on
  const el = document.createElement('section')
  el.className = 'hero'
  el.dataset.id = m.id
  el.style.backgroundImage = `url("${t.background}")`
  el.innerHTML = '<div><p class="kicker"></p><h1></h1><p class="blurb"></p><div class="actions"></div></div>'
  el.querySelector('.kicker').textContent = resuming ? 'Pick up where you left off' : 'Most popular right now'
  el.querySelector('h1').textContent = t.name
  el.querySelector('.blurb').textContent = t.description || ''
  const go = Object.assign(document.createElement('button'), { className: 'play' })
  go.textContent = resuming && m.s ? `▶ Continue ${epTag(m.s, m.e)}` : '▶ Play'
  go.onclick = () => openTitle(m.type, m.id).then(ok => ok && play(m.s ? { s: m.s, e: m.e } : { s: 0, e: 0 }))
  const more = Object.assign(document.createElement('button'), { textContent: 'Details' })
  more.onclick = () => openTitle(m.type, m.id)
  el.querySelector('.actions').append(go, more)
  return el
}

// m: a Cinemeta meta ({ id, type, name, poster, releaseInfo }) or a history entry (same + s, e)
function card (m, history = false) {
  const el = document.createElement('div')
  el.className = 'card' + (m.type === 'movie' && watched().has(`${m.id}:0:0`) ? ' seen' : '')
  el.dataset.id = m.id
  const img = document.createElement('img')
  img.loading = 'lazy'
  img.src = m.poster
  img.alt = m.name || ''
  // the image server has no cover for many obscure titles (404): drop the card (Settings default) or show a title tile
  img.onerror = () => {
    if (!hidePosterless()) return img.replaceWith(Object.assign(document.createElement('div'), { className: 'ph', textContent: m.name || '' }))
    const sec = el.closest('.row'), cards = el.parentElement
    el.remove()
    if (sec && !cards.children.length) sec.remove()
  }
  const cap = document.createElement('div')
  cap.className = 'cap'
  cap.textContent = (m.name || '').replace(/ \(\d{4}\)$/, '') // history entries carry the year in the name
  const yr = document.createElement('span')
  yr.textContent = m.s ? epTag(m.s, m.e) : (m.releaseInfo || '').slice(0, 4)
  cap.append(yr)
  el.append(img, cap)
  if (history) { // remove from history: the title leaves this row and loses its ✓ marks
    const x = Object.assign(document.createElement('button'), { className: 'remove', title: `Remove ${cap.firstChild.textContent} from your history` })
    x.setAttribute('aria-label', x.title)
    x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'
    x.onclick = e => {
      e.stopPropagation()
      forget(m.id)
      for (const c of document.querySelectorAll(`.card[data-id="${m.id}"]`)) c.classList.remove('seen')
      const sec = el.closest('.row'), cards = el.parentElement
      el.remove()
      if (!cards.children.length) sec.remove()
      document.querySelector(`.hero[data-id="${m.id}"]`)?.remove() // the banner offered to continue it
      status(`Removed ${cap.firstChild.textContent} from your history`)
    }
    el.append(x)
  }
  el.tabIndex = 0
  el.onkeydown = e => { if (e.key === 'Enter') el.onclick() }
  el.onclick = () => m.s
    ? openTitle(m.type, m.id).then(ok => ok && play({ s: m.s, e: m.e })) // continue watching: straight back in
    : openTitle(m.type, m.id)
  return el
}

const epTag = (s, e) => `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`

// ---------- search ----------
async function doSearch () {
  const q = $('q').value.trim()
  if (!q) return
  status('Searching…')
  try {
    const [movies, series] = await Promise.all(['movie', 'series'].map(t => cm(`catalog/${t}/top/search=${encodeURIComponent(q)}`)))
    // each list is best-match first and has no popularity data to rank on, so alternate them: top movie, top series, ...
    const n = Math.max(movies.metas.length, series.metas.length)
    const items = Array.from({ length: n }, (_, i) => [movies.metas[i], series.metas[i]]).flat().filter(m => m?.poster)
    $('results').innerHTML = ''
    const h = document.createElement('h2')
    h.textContent = items.length ? `Results for “${q}”` : `Nothing found for “${q}”. Check the spelling or try the original title.`
    const cards = document.createElement('div')
    cards.className = 'cards wrap'
    for (const m of items) cards.append(card(m))
    $('results').append(h, cards)
    show('results')
    status('')
  } catch (e) { status(`Search: ${e.message}`) }
}
$('searchform').onsubmit = e => { e.preventDefault(); $('q').blur(); doSearch() }

// ---------- title page ----------
async function openTitle (type, id) {
  show('title')
  $('title').innerHTML = '<p class="empty">Loading…</p>'
  try {
    const { meta: t } = await cm(`meta/${type}/${id}`)
    const year = (t.releaseInfo || t.year || '').slice(0, 4)
    // only aired episodes can stream; season 0 is specials
    const eps = (t.videos || [])
      .filter(v => v.season > 0 && (!v.released || new Date(v.released) <= Date.now()))
      .sort((a, b) => a.season - b.season || a.episode - b.episode)
    cur = { type, imdb: id, tmdb: t.moviedb_id, name: `${t.name} (${year})`, poster: t.poster, background: t.background, eps }

    const head = document.createElement('section')
    head.className = 'detail'
    if (t.background) head.style.backgroundImage = `url("${t.background}")`
    head.innerHTML = `
      ${t.poster ? `<img class="poster" src="${t.poster}" alt="" onerror="this.remove()">` : ''}
      <div class="meta">
        <h1></h1>
        <div class="facts"></div>
        <p class="overview"></p>
        <div class="actions"></div>
      </div>`
    head.querySelector('h1').textContent = t.name
    head.querySelector('.overview').textContent = t.description || ''
    const seasons = [...new Set(eps.map(v => v.season))]
    const facts = [[t.imdbRating && `★ ${t.imdbRating}`, 'rating'], [year], [t.runtime],
      [seasons.length && `${seasons.length} season${seasons.length > 1 ? 's' : ''}`], [(t.genres || []).slice(0, 3).join(', ')]]
    for (const [text, cls] of facts) {
      if (!text) continue
      head.querySelector('.facts').append(Object.assign(document.createElement('span'), { textContent: text, className: cls || '' }))
    }
    $('title').replaceChildren(head)

    const actions = head.querySelector('.actions')
    const last = watchHistory().find(h => h.id === id)
    if (type === 'movie') {
      const b = document.createElement('button')
      b.className = 'play'
      b.textContent = watched().has(`${id}:0:0`) ? '▶ Watch again' : '▶ Play'
      b.onclick = () => play({ s: 0, e: 0 })
      actions.append(b)
    } else {
      const b = document.createElement('button')
      b.className = 'play'
      const start = last || eps[0]
      b.textContent = last ? `▶ Continue ${epTag(last.s, last.e)}` : '▶ Play from the start'
      b.onclick = () => play(last ? { s: last.s, e: last.e } : { s: start.season, e: start.episode })
      if (start) actions.append(b)
      // season tabs: every season one tap away, the last watched one open
      const tabs = document.createElement('div')
      tabs.className = 'seasons'
      tabs.setAttribute('role', 'tablist')
      for (const n of seasons) {
        const t = Object.assign(document.createElement('button'), { textContent: `Season ${n}` })
        t.dataset.season = n
        t.setAttribute('role', 'tab')
        t.onclick = () => {
          for (const x of tabs.children) x.classList.toggle('on', x === t)
          renderEps(n)
        }
        tabs.append(t)
      }
      const list = document.createElement('div')
      list.id = 'eps'
      list.className = 'eps'
      $('title').append(tabs, list)
      const open = [...tabs.children].find(x => +x.dataset.season === (last?.s ?? seasons[0])) || tabs.firstChild
      open?.onclick()
    }
    status('')
    return true
  } catch (e) { status(`Title: ${e.message}`) }
}

function renderEps (season) {
  const list = $('eps')
  list.innerHTML = ''
  const seen = watched()
  for (const ep of cur.eps.filter(v => v.season === season)) {
    const el = document.createElement('div')
    el.className = 'ep' + (seen.has(`${cur.imdb}:${ep.season}:${ep.episode}`) ? ' seen' : '')
    el.innerHTML = `
      <img loading="lazy" alt="">
      <div class="epmeta">
        <b></b>
        <span class="when">${ep.released ? new Date(ep.released).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : ''}</span>
        <p></p>
      </div>`
    el.querySelector('b').textContent = `${ep.episode}. ${ep.name || ''}`
    el.querySelector('p').textContent = ep.overview || ep.description || ''
    // many shows have no stills for later seasons (missing or 404): fall back to the show's backdrop, then a blank box
    const img = el.querySelector('img'), srcs = [ep.thumbnail, cur.background].filter(Boolean)
    const nextSrc = () => srcs.length ? (img.src = srcs.shift()) : img.replaceWith(Object.assign(document.createElement('div'), { className: 'still' }))
    img.onerror = nextSrc
    nextSrc()
    el.onclick = () => play({ s: season, e: ep.episode })
    el.tabIndex = 0
    el.onkeydown = e => { if (e.key === 'Enter') el.onclick() }
    list.append(el)
  }
  if (!list.children.length) list.innerHTML = '<p class="empty">No episodes have aired in this season yet.</p>'
}

// ---------- player: embed hosts + P2P ----------
// free embed providers, like the mirror sites use. SUB = original audio + subtitles, DUB = dubbed audio;
// a host is in the DUB group when it takes a dub param, in SUB when it takes none or only a subtitle one.
//
// language preferences (Language button): one audio language, one subtitle language, from LANGS below.
const PREF_DEFAULT = { audio: 'native', subs: 'en' }
const pref = k => localStorage['pref_' + k] || PREF_DEFAULT[k]

// Languages. `iso` is what every provider wants (ISO 639-1); `name` is VidSync's own display name, which its
// normalizer also accepts; `dub` marks the 21 VidSync actually has a dub track for.
// Subtitles are a much wider mesh (VidSync claims 190+), so a language can be subbable without being dubbable.
const LANGS = [
  ['de', 'German', 'Deutsch', 1], ['en', 'English', 'English', 1], ['es', 'Spanish', 'Español', 1],
  ['fr', 'French', 'Français', 1], ['it', 'Italian', 'Italiano', 1], ['pt', 'Portuguese', 'Português', 1],
  ['ru', 'Russian', 'Русский', 1], ['tr', 'Turkish', 'Türkçe', 1], ['ar', 'Arabic', 'العربية', 1],
  ['hi', 'Hindi', 'हिन्दी', 1], ['ja', 'Japanese', '日本語', 1], ['ko', 'Korean', '한국어', 1],
  ['zh', 'Chinese', '中文', 1], ['pl', 'Polish', 'Polski', 1],
  ['uk', 'Ukrainian', 'Українська', 0], ['nl', 'Dutch', 'Nederlands', 0], ['sv', 'Swedish', 'Svenska', 0],
  ['no', 'Norwegian', 'Norsk', 0], ['da', 'Danish', 'Dansk', 0], ['fi', 'Finnish', 'Suomi', 0],
  ['cs', 'Czech', 'Čeština', 0], ['el', 'Greek', 'Ελληνικά', 0], ['hu', 'Hungarian', 'Magyar', 0],
  ['ro', 'Romanian', 'Română', 0], ['bg', 'Bulgarian', 'Български', 0], ['he', 'Hebrew', 'עברית', 0],
  ['fa', 'Persian', 'فارسی', 0], ['id', 'Indonesian', 'Bahasa Indonesia', 0], ['th', 'Thai', 'ไทย', 0],
  ['vi', 'Vietnamese', 'Tiếng Việt', 0], ['ta', 'Tamil', 'தமிழ்', 0], ['te', 'Telugu', 'తెలుగు', 0],
]
const lang = code => LANGS.find(l => l[0] === code)
const langName = code => lang(code)?.[1] || code // VidSync takes the English name or the code; the name reads better in a URL

// ---------- embed hosts ----------
// Each host says which id it takes (`id: 'imdb' | 'tmdb'`) and how it reads language:
//   audio → VidSync `dubLang` (English name); WebStreamr (German only) finds German releases
//   subs  → VidSync `subtitle` (English name), Vidsrc `ds_lang` (ISO code)
// Few servers, the best ones (quality over quantity): VidStuck, Vidsrc and VidSync for everything, WebStreamr for German.
//
// Aegis Shield: VidSync's anti-bot walls an embedded Electron with "Automated Browser Detected" — its
// bot-detect reads the Electron fingerprint, so a spoofed UA alone does not clear it. `?aegis=bypass`
// (read from VidSync's own bundle) makes the player set `sessionStorage.vs_aegis_bypass` and skip the
// check; the flag is sticky, so one bypassed load unlocks the host for the rest of the app session.
// shortcut: the bypass is a query flag in shipped client JS — if a VidSync redeploy drops it, the dub
// servers wall again and WebStreamr (German) is the only dub source left.
// appended to the embed path, not passed through qs(): it is a valueless flag and URLSearchParams
// would percent-encode the `=` in the key
const AEGIS = '?aegis=bypass'

const HOSTS = [
  // VidStuck: best in the server test (5/5 titles, mostly 1080p), so it's tried first
  { group: 'sub', name: 'VidStuck', id: 'tmdb', url: c => vidstuck(c) },
  { group: 'sub', name: 'Vidsrc', id: 'imdb',
    url: c => `https://vidsrc.me/embed/${c.s ? `tv/${c.imdb}/${c.s}/${c.e}` : `movie/${c.imdb}`}${pref('subs') !== 'off' ? `?ds_lang=${pref('subs')}` : ''}` },
  { group: 'sub', name: 'VidSync', id: 'tmdb',
    url: c => qs(vidsync(c), { ...(pref('subs') !== 'off' && { subtitle: langName(pref('subs')) }) }) },
  // dubs: the audio language comes from the Language button, so these are one server each, not one per language
  // WebStreamr: German only, and it looks the title up first (async url, null when it has no German stream)
  { group: 'dub', name: 'WebStreamr', id: 'imdb', lang: 'de', url: germanEmbed },
  { group: 'dub', name: 'VidSync', id: 'tmdb',
    url: c => qs(vidsync(c), { dubLang: langName(pref('audio')), ...(pref('subs') !== 'off' && { subtitle: langName(pref('subs')) }) }) },
  { group: 'dub', name: 'VidStuck', id: 'tmdb', url: c => qs(vidstuck(c), { dubLang: pref('audio'), dubType: 1 }) },
]
// VidStuck: TMDB ids; dubs by ISO code (`dubLang=de&dubType=1`)
const vidstuck = c => `https://vidstuck.cc/embed/${c.s ? `tv/${c.tmdb}/${c.s}/${c.e}` : `movie/${c.tmdb}`}`

// VidSync: TMDB ids, and the aegis flag that gets an embedded Electron past its shield
const vidsync = c => `https://vidsync.pro/embed/${c.s ? `tv/${c.tmdb}/${c.s}/${c.e}` : `movie/${c.tmdb}`}${AEGIS}`

// WebStreamr (community Stremio add-on, IMDb ids, CORS *) collects German releases from German sites
// (Filmpalast, Einschalten, KinoGer, MegaKino, MeineCloud). Only its embed pages (VOE, Doodstream…) are used:
// they play in the iframe on every platform; its direct files need request headers iOS can't add.
// shortcut: one community instance (the official one shut down) and it finds German for maybe a third of titles;
// swap WS for another instance when it dies
const WS = 'https://87d6a6ef6b58-webstreamrmbg-dev.baby-beamup.club/' + encodeURIComponent(JSON.stringify({ de: 'on', includeExternalUrls: 'on' }))
async function germanEmbed (c) {
  const id = c.s ? `series/${c.imdb}:${c.s}:${c.e}` : `movie/${c.imdb}`
  const res = await fetch(`${WS}/stream/${id}.json`, { signal: AbortSignal.timeout(25000) }).catch(() => null)
  return pickEmbed((await res?.json().catch(() => null))?.streams || [])
}
// external links point at the hosters' watch pages; their /e/ form is the embeddable player.
// VOE plays in the app; Doodstream (vide0.net, dood.*) redirects and stays blank in an iframe, so it's skipped
function pickEmbed (streams) {
  const voeFirst = [...streams].sort((a, b) => /voe\./.test(b.externalUrl) - /voe\./.test(a.externalUrl))
  for (const st of voeFirst) {
    if (!st.externalUrl || !/🇩🇪/u.test(st.name || '') || /\/\/(vide0|dood)/.test(st.externalUrl)) continue
    const u = st.externalUrl.replace(/^(https:\/\/[^/]+)\/(?:d\/)?(?!e\/)/, '$1/e/')
    if (/^https:\/\/[^/]+\/e\/[\w-]+/.test(u)) return u
  }
  return null
}

function qs (base, params) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== false))
  return base + (q.size ? (base.includes('?') ? '&' : '?') + q : '')
}

function play (info) {
  cur = { ...cur, ...info }
  const i = cur.eps.findIndex(v => v.season === cur.s && v.episode === cur.e)
  $('ptitle').textContent = cur.name + (cur.s ? `  ${epTag(cur.s, cur.e)}${cur.eps[i]?.name ? ' · ' + cur.eps[i].name : ''}` : '')
  for (const [btn, ep] of [[$('prev'), cur.eps[i - 1]], [$('next'), cur.eps[i + 1]]]) {
    btn.hidden = !cur.s
    btn.disabled = !ep
    btn.onclick = () => play({ s: ep.season, e: ep.episode })
  }
  const entry = { id: cur.imdb, type: cur.type, name: cur.name, poster: cur.poster, s: cur.s, e: cur.e }
  localStorage.history = JSON.stringify([entry, ...watchHistory().filter(h => h.id !== cur.imdb)])
  localStorage.watched = JSON.stringify([...watched().add(`${cur.imdb}:${cur.s}:${cur.e}`)])
  show('player')
  setSource('embed')
  renderServers()
}

function renderServers () {
  const bar = $('servers')
  bar.innerHTML = ''
  const usable = []
  // the DUB row only means something with a dub language picked: on Native there is no dub to ask for,
  // and the dub servers would send dubLang=native
  const dubWanted = pref('audio') !== 'native'
  for (const group of ['sub', ...(dubWanted ? ['dub'] : [])]) {
    const row = document.createElement('div')
    row.className = 'srow'
    row.innerHTML = `<span class="glabel">${group === 'sub' ? 'Original audio' : 'Dubbed'}</span>`
    for (const h of HOSTS.filter(h => h.group === group && (!h.lang || h.lang === pref('audio')))) {
      const b = document.createElement('button')
      b.textContent = h.name
      if (!cur[h.id]) { b.disabled = true; b.title = `this title has no ${h.id === 'tmdb' ? 'TMDB' : 'IMDb'} id` }
      else {
        b.onclick = async () => {
          for (const x of bar.querySelectorAll('button')) x.classList.toggle('on', x === b)
          if (h.group === 'sub') localStorage.host = h.name // the sub server that worked last time is tried first next time
          const at = cur.imdb + cur.s + cur.e
          embed.src = 'about:blank'
          status(`${h.name}: looking for a stream…`)
          const url = await h.url(cur)
          if (!b.classList.contains('on') || at !== cur.imdb + cur.s + cur.e) return // another server or episode was picked meanwhile
          if (url) { embed.src = url; return status('') }
          // nothing in this language here: say so on the button, move on to the next server in the row
          b.disabled = true
          b.title = 'no stream for this title'
          const next = usable.find(([x, xb]) => x.group === h.group && !xb.disabled)
          if (next) next[1].onclick()
          else status(`${h.name}: no stream for this title`)
        }
        usable.push([h, b])
      }
      row.append(b)
    }
    bar.append(row)
  }
  // a dub language is chosen → the dub servers first; native (or nothing for this title) → the remembered
  // sub server, then any sub server
  const pick = (dubWanted && usable.find(([h]) => h.group === 'dub')) ||
    usable.find(([h]) => h.name === localStorage.host) || usable.find(([h]) => h.group === 'sub') || usable[0]
  if (pick) pick[1].onclick()
  else status(`${cur.name}: no server can play this (no IMDb/TMDB id)`)
}

// Language button: preferences apply at once (the player reloads on the preferred server)
for (const k of ['audio', 'subs']) {
  const sel = $('pref-' + k)
  sel.value = pref(k)
  sel.onchange = () => { localStorage['pref_' + k] = sel.value; if (!$('player').hidden && cur) renderServers() }
}

// fill both selects from LANGS. Audio offers Native plus every language with a dub track;
// subtitles offer Off plus all of them (the subtitle mesh is much wider than the dub set).
{
  const audio = $('pref-audio'), subs = $('pref-subs')
  audio.append(new Option('Original (no dub)', 'native'))
  for (const [code, name, , dub] of LANGS) if (dub) audio.append(new Option(name, code))
  subs.append(new Option('Off', 'off'))
  for (const [code, name] of LANGS) subs.append(new Option(name, code))
  audio.value = pref('audio'); subs.value = pref('subs')
}
$('settingsbtn').onclick = () => $('settings').showModal()
$('clearhistory').onclick = () => {
  if (!confirm('Clear your whole watch history on this device? Continue Watching, Watched Movies and every ✓ go away. This can\'t be undone.')) return
  forget()
  status('Watch history cleared')
  if (!$('home').hidden) loadHome()
}
$('pref-hideposterless').checked = hidePosterless()
$('pref-hideposterless').onchange = e => {
  localStorage.pref_hideposterless = e.target.checked ? '1' : '0'
  if (!$('home').hidden) loadHome()
  else if (!$('results').hidden) doSearch()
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
$('back').onclick = () => cur ? openTitle(cur.type, cur.imdb) : loadHome()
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