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
const VIEWS = ['home', 'mymedia', 'discover', 'browse', 'netflix', 'results', 'title', 'player']
let cur = null // current title: { type, id, imdb, name, s, e }

function show (v) {
  for (const x of VIEWS) $(x).hidden = x !== v
  if (v !== 'player') { setEmbed('about:blank'); stopDirect(); stopTorrent() } // stops a German stream's downloads too
  if (v !== 'player' && v !== 'title') setAddress('')
  if (v === 'results' || v === 'title' || v === 'player') setTab('')
}
// the address: #watch/<type>/<imdb>/<s>/<e> or #title/<type>/<imdb>, so a reload (Android restarts the page after
// a crash) comes back to the episode. Replaced, never pushed: Back stays the app's own (player → title → home)
function setAddress (a) {
  if (location.hash.slice(1) !== a) history.replaceState(null, '', a ? '#' + a : location.pathname + location.search)
}
// the header tabs: Home, Discover, Movies, Series
function setTab (t) {
  for (const b of document.querySelectorAll('#tabs button')) {
    b.classList.toggle('on', b.dataset.tab === t)
    if (b.dataset.tab === t) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current')
  }
}

// ---------- catalogue: Cinemeta (Stremio's public IMDb catalogue; no key, CORS open) ----------
const CM = 'https://v3-cinemeta.strem.io'
const cmCache = new Map() // path → { t, p }: 15 minutes, failures not kept
function cm (path) {
  const hit = cmCache.get(path)
  if (hit && Date.now() - hit.t < 15 * 60e3) return hit.p
  const p = fetch(`${CM}/${path}.json`).then(r => {
    if (!r.ok) throw new Error(`Cinemeta HTTP ${r.status}`)
    return r.json()
  })
  cmCache.set(path, { t: Date.now(), p })
  p.catch(() => cmCache.delete(path))
  return p
}
const enc = encodeURIComponent

// watch history, kept only on this device (localStorage, never synced): the episode to continue per title
// (Continue Watching, Watched Movies, resume), every episode/movie watched to 90 % (✓ marks; a movie is <id>:0:0)
// and how far unfinished ones got (progress: <id>:<s>:<e> → [seconds, duration])
const stored = (k, d) => { try { return JSON.parse(localStorage[k]) } catch { return d } }
const watchHistory = () => stored('history', [])
const watched = () => new Set(stored('watched', []))
const progress = () => stored('progress', {})
const clock = t => [Math.floor(t / 3600), Math.floor(t / 60) % 60, Math.floor(t) % 60].map((x, i) => i ? String(x).padStart(2, '0') : x).join(':').replace(/^0:0?/, '')
// the saved spot of a title's episode (a movie is s = e = 0), in seconds, or 0
const savedAt = (id, s = 0, e = 0) => progress()[`${id}:${s}:${e}`]?.[0] || 0
// forget one title (its resume point, every ✓ and progress on it), or everything when no id is given
function forget (id) {
  localStorage.history = JSON.stringify(id ? watchHistory().filter(h => h.id !== id) : [])
  localStorage.watched = JSON.stringify(id ? [...watched()].filter(k => !k.startsWith(id + ':')) : [])
  localStorage.progress = JSON.stringify(id ? Object.fromEntries(Object.entries(progress()).filter(([k]) => !k.startsWith(id + ':'))) : {})
}
// once: Vidrift (2026-12-14) is the better first server, so it replaces the remembered one; a later pick is remembered
if (!localStorage.hostVidrift) { localStorage.host = 'Vidrift'; localStorage.hostVidrift = '1' }
// once: until 2026-12-14 opening an episode marked it watched, so episodes from the resume point on were only opened
if (!localStorage.watchedFix) {
  const hist = watchHistory()
  localStorage.watched = JSON.stringify([...watched()].filter(k => {
    const [id, s, e] = k.split(':').map((x, i) => i ? +x : x), h = hist.find(x => x.id === id)
    return !h?.s || s < h.s || (s === h.s && e < h.e)
  }))
  localStorage.watchedFix = '1'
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

// opts: { dismiss: × hides the title from suggestions, more: [label, onclick] for a link beside the title }
function row (title, items, history = false, opts = {}) {
  const sec = document.createElement('section')
  sec.className = 'row'
  const h = document.createElement('h2')
  h.textContent = title
  if (opts.more) {
    const a = Object.assign(document.createElement('button'), { className: 'seeall', textContent: opts.more[0] })
    a.onclick = opts.more[1]
    h.append(a)
  }
  const cards = document.createElement('div')
  cards.className = 'cards'
  for (const m of items) cards.append(card(m, history, opts))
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
  setTab('home')
  const [results, recs] = await Promise.all([Promise.allSettled(ROWS.map(([, path]) => cm(path))), forYou().then(r => r.picks.map(withWhy)).catch(() => [])])
  if ($('home').hidden) return
  if (recs.length) rows.append(row('Recommended for You', recs.slice(0, 30), false, { dismiss: true, more: ['More in Discover', openDiscover] }))
  // the empty search box offers a few of these
  picks = recs.length ? Object.assign(recs, { recs: true }) : results[0].status === 'fulfilled' ? results[0].value.metas.filter(m => m.poster) : picks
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
  go.textContent = resuming ? continueLabel(m) : '▶ Play'
  go.onclick = () => openTitle(m.type, m.id).then(ok => ok && play({ s: m.s || 0, e: m.e || 0, resume: resuming }))
  const more = Object.assign(document.createElement('button'), { textContent: 'Details' })
  more.onclick = () => openTitle(m.type, m.id)
  el.querySelector('.actions').append(go, more)
  return el
}

// m: a Cinemeta meta ({ id, type, name, poster, releaseInfo }) or a history entry (same + s, e)
function card (m, history = false, opts = {}) {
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
  const at = history && savedAt(m.id, m.s, m.e)
  yr.textContent = history && m.type === 'movie' && watched().has(`${m.id}:0:0`) ? '✓ Watched'
    : [m.s ? epTag(m.s, m.e) : history ? '' : (m.releaseInfo || '').slice(0, 4), at && clock(at)].filter(Boolean).join(' · ')
  cap.append(yr)
  if (m.why) cap.append(Object.assign(document.createElement('small'), { className: 'why', textContent: m.why }))
  el.append(img, cap)
  if (opts.dismiss) { // not interested: never suggested again (and counts a little against titles like it)
    const x = Object.assign(document.createElement('button'), { className: 'remove', title: `Not interested in ${cap.firstChild.textContent}` })
    x.setAttribute('aria-label', x.title)
    x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'
    x.onclick = e => {
      e.stopPropagation()
      hideRec(m)
      for (const c of document.querySelectorAll(`.card[data-id="${m.id}"]`)) {
        const sec = c.closest('.row'), cards = c.parentElement
        c.remove()
        if (sec && !cards.children.length) sec.remove()
      }
      status(`Won't suggest ${cap.firstChild.textContent} again`)
    }
    el.append(x)
  }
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
    ? openTitle(m.type, m.id).then(ok => ok && play({ s: m.s, e: m.e, resume: true })) // continue watching: straight back in
    : openTitle(m.type, m.id)
  return el
}

const epTag = (s, e) => `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`
// "▶ Continue S01E03 · 12:34" / "▶ Continue at 1:02:10" from a history entry
function continueLabel (h) {
  const at = savedAt(h.id, h.s, h.e)
  return h.s ? `▶ Continue ${epTag(h.s, h.e)}${at ? ' · ' + clock(at) : ''}` : at ? `▶ Continue at ${clock(at)}` : '▶ Play'
}

// ---------- My media: everything played on this device, from the watch history ----------
function openMyMedia () {
  show('mymedia')
  setTab('mymedia')
  const hist = watchHistory(), done = h => h.type === 'movie' && watched().has(`${h.id}:0:0`)
  const root = $('mymedia')
  root.replaceChildren(Object.assign(document.createElement('h1'), { textContent: 'My media' }))
  for (const [title, items] of [['In progress', hist.filter(h => !done(h))], ['Finished', hist.filter(done)]]) {
    if (!items.length) continue
    const sec = row(title, items, true)
    sec.querySelector('.cards').classList.add('wrap')
    root.append(sec)
  }
  if (!hist.length) root.append(Object.assign(document.createElement('p'), { className: 'muted', textContent: 'Nothing yet: what you play shows up here.' }))
}

// ---------- search ----------
// Cinemeta's search ignores genre= and its results carry neither genres nor a language, so the filters run here on the
// full metas (genres + production country), fetched once per title and cached. Language = the first country's language
// (Recommend.langOf).
const GENRES = ['Action', 'Adventure', 'Animation', 'Anime', 'Biography', 'Comedy', 'Crime', 'Documentary', 'Drama', 'Family', 'Fantasy',
  'History', 'Horror', 'K-Drama', 'Mystery', 'Romance', 'Sci-Fi', 'Sport', 'Thriller', 'War', 'Western', 'Reality-TV', 'Talk-Show', 'Game-Show']
const SERIES_ONLY = new Set(['Reality-TV', 'Talk-Show', 'Game-Show', 'K-Drama'])
const { langOf, genresOf } = Recommend
// genres of our own (Recommend.genresOf): the catalogue is asked for the genre that holds most of them, the rest
// filtered here. Cinemeta's Romance series are a quarter Korean, its Drama ones under 3 %.
// shortcut: K-dramas outside Romance (Squid Game) show up in search but not on the Series page; fetch both if missed
const OWN_GENRES = { Anime: 'Animation', 'K-Drama': 'Romance' }
const serverGenre = g => OWN_GENRES[g] || g

const metaCache = new Map()
function fullMeta (m) {
  const k = `${m.type}/${m.id}`
  if (!metaCache.has(k)) metaCache.set(k, cm(`meta/${k}`).then(r => r.meta, () => null))
  return metaCache.get(k)
}

// ---------- German audio: can a title play in German here? ----------
// The same sources the player uses: a German track in VidSync's list (fast, asked first), else a Filmpalast stream.
// Series count by S1E1. Six titles at a time; answers kept on the device, yes for 3 days, no for 1 (sources add
// titles); a failed lookup isn't kept. deListener: the view to redraw as answers come in.
const deSeen = stored('german', {})
const deJobs = new Map(), deQueue = [], deTried = new Set()
let deActive = 0, deTimer, deListener = null
const germanOk = m => { const a = deSeen[m.id]; return a && Date.now() - a[1] < (a[0] ? 3 : 1) * 864e5 ? a[0] : undefined }
const deUnknown = m => germanOk(m) === undefined && !deTried.has(m.id) // not answered, and not failed this session
function checkGerman (m) {
  if (germanOk(m) !== undefined) return Promise.resolve()
  if (!deJobs.has(m.id)) deJobs.set(m.id, new Promise(done => { deQueue.push([m, done]); deNext() }))
  return deJobs.get(m.id)
}
function deNext () {
  while (deActive < 6 && deQueue.length) {
    const [m, done] = deQueue.shift()
    deActive++
    germanCheck(m).then(ok => {
      if (ok !== null) { deSeen[m.id] = [ok, Date.now()]; localStorage.german = JSON.stringify(deSeen) }
    }, () => {}).finally(() => {
      deTried.add(m.id)
      deActive--
      done()
      deNext()
      clearTimeout(deTimer)
      deTimer = setTimeout(() => deListener?.(), 300)
    })
  }
}
async function germanCheck (m) {
  const tmdb = m.moviedb_id || (await fullMeta(m))?.moviedb_id
  const c = { imdb: m.id, tmdb, s: m.type === 'series' ? 1 : 0, e: m.type === 'series' ? 1 : 0 }
  const langs = tmdb ? await dubLangs(c) : []
  if (langs?.some(l => l.startsWith('de'))) return true
  if (await germanStream(c)) return true
  return langs === null ? null : false
}

// match quality: exact, starts with, a word starts with, contains, every word in it, else whatever Cinemeta matched
const norm = s => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
function matchScore (name, q) {
  const n = norm(name), w = norm(q)
  if (!w || n === w) return 0
  if (n.startsWith(w)) return 1
  if ((' ' + n).includes(' ' + w)) return 2
  if (n.includes(w)) return 3
  return w.split(' ').every(t => n.includes(t)) ? 4 : 5
}
// best match first; ties keep Cinemeta's order (movies and series alternating, since neither list has popularity data)
const rank = (items, q) => items.map((m, i) => [matchScore(m.name, q), i, m]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(x => x[2])

const searchCache = new Map()
function searchBoth (q) {
  const k = norm(q)
  if (!searchCache.has(k)) {
    const p = Promise.allSettled(['movie', 'series'].map(t => cm(`catalog/${t}/top/search=${encodeURIComponent(q)}`))).then(([mv, sr]) => {
      if (mv.status === 'rejected' && sr.status === 'rejected') throw mv.reason
      const a = mv.value?.metas || [], b = sr.value?.metas || []
      return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]).flat().filter(m => m?.poster)
    })
    p.catch(() => searchCache.delete(k))
    searchCache.set(k, p)
  }
  return searchCache.get(k)
}

// filt: what the results show. With words it filters the search; without, it browses the popular catalogues.
const filt = { type: 'all', genre: '', de: false }
let found = { q: '', items: [], full: new Map(), browse: false, skip: 0, more: false }
let searchRun = 0

async function doSearch (q = $('q').value.trim()) {
  closeSuggest()
  if (q) rememberSearch(q)
  const run = ++searchRun
  status(q ? 'Searching…' : 'Loading…')
  found = { q, items: [], full: new Map(), browse: !q, skip: 0, more: false }
  shownIds = null // a new search always redraws (the poster setting may have changed)
  try {
    if (q) found.items = await searchBoth(q)
    else await browseMore(run)
    if (run !== searchRun) return
    show('results')
    renderResults()
    status('')
    if (q) enrich(run)
  } catch (e) { if (run === searchRun) status(`Search: ${e.message}`) }
}

// browsing: one page of the popular catalogue per type (genre server-side), language filtered here
async function browseMore (run) {
  const types = (filt.type === 'all' ? ['movie', 'series'] : [filt.type]).filter(t => t === 'series' || !SERIES_ONLY.has(filt.genre))
  const extra = [filt.genre && `genre=${encodeURIComponent(serverGenre(filt.genre))}`, found.skip && `skip=${found.skip}`].filter(Boolean).join('&')
  const lists = (await Promise.allSettled(types.map(t => cm(`catalog/${t}/top${extra ? '/' + extra : ''}`))))
    .map(r => r.status === 'fulfilled' ? r.value.metas : [])
  if (run !== searchRun) return
  const seen = new Set(found.items.map(m => m.id))
  for (let i = 0; lists.some(l => l[i]); i++) {
    for (const l of lists) {
      const m = l[i]
      if (!m?.poster || seen.has(m.id)) continue
      seen.add(m.id); found.items.push(m); found.full.set(m.id, m) // catalogue entries already carry genres + country
    }
  }
  found.skip += Math.max(0, ...lists.map(l => l.length))
  found.more = lists.some(l => l.length)
}

// fill in genres + country for the search results, 8 at a time, refreshing the filters as they come in
async function enrich (run) {
  const todo = found.items.filter(m => !found.full.has(m.id))
  for (let i = 0; i < todo.length; i += 8) {
    const metas = await Promise.all(todo.slice(i, i + 8).map(fullMeta))
    if (run !== searchRun) return
    todo.slice(i, i + 8).forEach((m, j) => found.full.set(m.id, metas[j] || {}))
    renderResults()
  }
}

let shownIds = null
function renderResults () {
  const { q, items, full, browse } = found
  const byType = items.filter(m => filt.type === 'all' || m.type === filt.type)
  let list = byType
  if (filt.genre && (!browse || filt.genre !== serverGenre(filt.genre))) list =list.filter(m => genresOf(full.get(m.id)).includes(filt.genre))
  // German: what the other filters let through is checked, and the results redraw as answers come in
  const dePending = filt.de ? list.filter(deUnknown) : []
  dePending.forEach(checkGerman)
  deListener = dePending.length ? renderResults : null
  if (filt.de) list = list.filter(m => germanOk(m) === true)
  if (!browse) list = rank(list, q)
  const pending = byType.filter(m => !full.has(m.id)).length

  // options: every genre, with how many of the results have it
  const gc = {}
  for (const m of byType) for (const g of genresOf(full.get(m.id))) gc[g] = (gc[g] || 0) + 1
  const genres = GENRES.filter(g => filt.type !== 'movie' || !SERIES_ONLY.has(g))
  fillSelect($('f-genre'), 'Any genre', genres.map(g => [g, browse || !gc[g] ? g : `${g} (${gc[g]})`]), filt.genre)
  for (const b of document.querySelectorAll('#f-type button')) b.classList.toggle('on', b.dataset.type === filt.type)
  $('f-genre').parentElement.classList.toggle('set', !!filt.genre)
  $('f-de').setAttribute('aria-pressed', filt.de)
  $('f-clear').hidden = filt.type === 'all' && !filt.genre && !filt.de

  const what = [filt.de && 'German', filt.genre, { all: 'titles', movie: 'movies', series: 'series' }[filt.type]].filter(Boolean).join(' ')
  $('rhead').textContent = browse
    ? `Popular ${what}`
    : list.length || pending ? `Results for “${q}”` : items.length
      ? `No ${what} among the results for “${q}”. Loosen the filters.`
      : `Nothing found for “${q}”. Check the spelling or try the original title.`
  $('rnote').textContent = pending && filt.genre ? `Checking ${pending} more…`
    : dePending.length ? `Checking ${dePending.length} titles for German…`
      : browse && !list.length && !found.more ? 'Nothing here.' : ''
  $('rmore').hidden = !browse || !found.more

  const ids = list.map(m => m.id).join()
  if (ids !== shownIds) { // only redraw when the list changed: metas trickling in mustn't reset the grid
    shownIds = ids
    $('rcards').replaceChildren(...list.map(m => card(m)))
  }
}

function fillSelect (sel, any, opts, value) {
  const sig = JSON.stringify(opts)
  if (sel.dataset.sig !== sig) {
    sel.dataset.sig = sig
    sel.replaceChildren(new Option(any, ''), ...opts.map(([v, label]) => new Option(label, v)))
  }
  sel.value = value
}

function setFilter (k, v) {
  filt[k] = v
  if (k === 'type' && v === 'movie' && SERIES_ONLY.has(filt.genre)) filt.genre = ''
  if (found.browse && k !== 'de') doSearch('') // type + genre are the catalogue's, German is ours
  else renderResults()
}
for (const b of document.querySelectorAll('#f-type button')) b.onclick = () => setFilter('type', b.dataset.type)
$('f-genre').onchange = e => setFilter('genre', e.target.value)
$('f-de').onclick = () => setFilter('de', !filt.de)
$('f-clear').onclick = () => { Object.assign(filt, { type: 'all', genre: '', de: false }); found.browse ? doSearch('') : renderResults() }
$('rmore').onclick = async () => {
  const run = searchRun
  $('rmore').disabled = true
  status('Loading…')
  await browseMore(run)
  $('rmore').disabled = false
  if (run === searchRun) { renderResults(); status('') }
}
$('searchform').onsubmit = e => { e.preventDefault(); $('q').blur(); doSearch() }

// ---------- search box: suggestions ----------
// typing: matching recent searches + the best title matches (open straight away) + "Search for …";
// empty box: recent searches, genres to browse, and a few picks from Recommended for You (else popular)
const recentSearches = () => stored('recentsearches', [])
function rememberSearch (q) {
  localStorage.recentsearches = JSON.stringify([q, ...recentSearches().filter(x => norm(x) !== norm(q))].slice(0, 8))
}
let picks = [] // filled by the home page: Recommended for You, else the popular row
const box = $('suggest'), qbox = $('q')
let sugSeq = 0, sugTimer, sugActive = -1

function closeSuggest () {
  clearTimeout(sugTimer); sugSeq++
  box.hidden = true
  box.replaceChildren()
  sugActive = -1
  qbox.setAttribute('aria-expanded', 'false')
  qbox.removeAttribute('aria-activedescendant')
}

function opt (el, run) {
  el.classList.add('opt')
  el.setAttribute('role', 'option')
  el.onmousedown = e => e.preventDefault() // keep the focus in the box, so the click lands
  el.onclick = () => { closeSuggest(); qbox.blur(); run() }
  return el
}
const label = text => Object.assign(document.createElement('li'), { className: 'label', textContent: text, role: 'presentation' })
const icon = d => `<span class="ico"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg></span>`
const CLOCK = 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z', GLASS = 'm21 21-5-5m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z'

// the typed words inside the name, in <mark>
function highlighted (name, q) {
  const span = Object.assign(document.createElement('span'), { className: 'name' })
  const i = q ? name.toLowerCase().indexOf(q.toLowerCase()) : -1
  if (i < 0) { span.textContent = name; return span }
  span.append(name.slice(0, i), Object.assign(document.createElement('mark'), { textContent: name.slice(i, i + q.length) }), name.slice(i + q.length))
  return span
}

function titleOpt (m, q) {
  const li = document.createElement('li')
  const img = Object.assign(document.createElement('img'), { className: 'thumb', src: m.poster, alt: '', loading: 'lazy' })
  img.onerror = () => img.replaceWith(Object.assign(document.createElement('span'), { className: 'thumb' }))
  const txt = Object.assign(document.createElement('span'), { className: 'txt' })
  const sub = Object.assign(document.createElement('span'), { className: 'sub' })
  sub.textContent = [(m.releaseInfo || '').slice(0, 4), m.type === 'movie' ? 'Movie' : 'Series'].filter(Boolean).join(' · ')
  txt.append(highlighted(m.name || '', q), sub)
  li.append(img, txt)
  return opt(li, () => { if (q) rememberSearch(q); openTitle(m.type, m.id) })
}

function textOpt (text, d, run, q, removable) {
  const li = document.createElement('li')
  li.innerHTML = icon(d)
  li.append(highlighted(text, q))
  if (removable) {
    const x = Object.assign(document.createElement('button'), { className: 'x', title: `Remove “${text}” from recent searches` })
    x.setAttribute('aria-label', x.title)
    x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'
    x.onmousedown = e => e.preventDefault()
    x.onclick = e => {
      e.stopPropagation()
      localStorage.recentsearches = JSON.stringify(recentSearches().filter(r => r !== text))
      suggestNow()
    }
    li.append(x)
  }
  return opt(li, run)
}

function openSuggest (nodes) {
  if (document.activeElement !== qbox) return
  box.replaceChildren(...nodes)
  box.querySelectorAll('.opt').forEach((o, i) => { o.id = `sug${i}` })
  sugActive = -1
  qbox.removeAttribute('aria-activedescendant')
  box.hidden = !nodes.length
  qbox.setAttribute('aria-expanded', String(!!nodes.length))
}

const runSearch = q => { qbox.value = q; doSearch(q) }
function suggestEmpty () {
  const nodes = []
  const recent = recentSearches().slice(0, 5)
  if (recent.length) nodes.push(label('Recent searches'), ...recent.map(r => textOpt(r, CLOCK, () => runSearch(r), '', true)))
  nodes.push(label('Browse by genre'))
  const chips = Object.assign(document.createElement('li'), { className: 'chips', role: 'presentation' })
  for (const g of GENRES.filter(g => !SERIES_ONLY.has(g) || OWN_GENRES[g])) {
    const c = opt(Object.assign(document.createElement('span'), { className: 'chip', textContent: g }), () => {
      qbox.value = ''
      filt.genre = g
      doSearch('')
    })
    chips.append(c)
  }
  nodes.push(chips)
  if (picks.length) nodes.push(label(picks.recs ? 'Recommended for you' : 'Popular right now'), ...picks.slice(0, 4).map(m => titleOpt(m, '')))
  openSuggest(nodes)
}

async function suggestNow () {
  const q = qbox.value.trim(), seq = ++sugSeq
  if (!q) return suggestEmpty()
  const recent = recentSearches().filter(r => norm(r).startsWith(norm(q)) && norm(r) !== norm(q)).slice(0, 3)
  const head = recent.map(r => textOpt(r, CLOCK, () => runSearch(r), q))
  const tail = [textOpt(`Search for “${q}”`, GLASS, () => doSearch(q))]
  if (q.length < 2) return openSuggest([...head, ...tail])
  let titles = []
  try { titles = rank(await searchBoth(q), q).slice(0, 6) } catch {}
  if (seq !== sugSeq) return // typed on, or left the box
  openSuggest([...head, ...(titles.length ? [label('Titles')] : []), ...titles.map(m => titleOpt(m, q)), ...tail])
}

qbox.oninput = () => { clearTimeout(sugTimer); sugSeq++; sugTimer = setTimeout(suggestNow, qbox.value.trim() ? 160 : 0) }
qbox.onfocus = () => suggestNow()
qbox.onblur = () => closeSuggest()
qbox.onkeydown = e => {
  const opts = [...box.querySelectorAll('.opt')]
  if (e.key === 'Escape') { if (!box.hidden) { e.preventDefault(); closeSuggest() } return }
  if (e.key === 'ArrowDown' && box.hidden) { e.preventDefault(); return suggestNow() }
  if (box.hidden || !opts.length) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    const n = opts.length
    sugActive = e.key === 'ArrowDown' ? (sugActive + 1 >= n ? -1 : sugActive + 1) : (sugActive - 1 < -1 ? n - 1 : sugActive - 1)
    opts.forEach((o, i) => o.classList.toggle('act', i === sugActive))
    if (sugActive >= 0) { qbox.setAttribute('aria-activedescendant', opts[sugActive].id); opts[sugActive].scrollIntoView({ block: 'nearest' }) }
    else qbox.removeAttribute('aria-activedescendant')
  } else if (e.key === 'Enter' && sugActive >= 0) {
    e.preventDefault()
    opts[sugActive].onclick() // before anything else: closing the list resets sugActive
  }
}

// ---------- taste: thumbs and "not interested", kept only on this device ----------
const feedback = () => stored('feedback', {}) // id → { v: 1 (like) | -1 (not for me), type, name }
function setFeedback (m, v) {
  const f = feedback()
  if (v) f[m.id] = { v, type: m.type, name: m.name }
  else delete f[m.id]
  localStorage.feedback = JSON.stringify(f)
}
const hiddenRecs = () => stored('hiddenrecs', []) // [{ id, type }]: suggested, dismissed with ×
function hideRec (m) {
  localStorage.hiddenrecs = JSON.stringify([{ id: m.id, type: m.type }, ...hiddenRecs().filter(h => h.id !== m.id)].slice(0, 300))
}

const THUMB = 'M7 10v11H3V10h4Zm0 0 4-8a2.5 2.5 0 0 1 2.5 2.5V9h5.6a2 2 0 0 1 2 2.3l-1.4 8A2 2 0 0 1 18.7 21H7'
function thumbs (t, type) {
  const wrap = Object.assign(document.createElement('div'), { className: 'thumbs' })
  const btns = [[1, 'Like'], [-1, 'Not for me']].map(([v, label]) => {
    const b = Object.assign(document.createElement('button'), { className: 'ghost thumb' + (v < 0 ? ' down' : ''), title: label })
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${THUMB}"/></svg><span>${label}</span>`
    b.dataset.v = v
    b.onclick = () => {
      const now = feedback()[t.id]?.v === v ? 0 : v
      setFeedback({ id: t.id, type, name: t.name }, now)
      sync()
      status(now === 1 ? `Liked ${t.name}: your picks lean this way now` : now === -1 ? `Got it: fewer titles like ${t.name}` : 'Rating removed')
    }
    return b
  })
  const sync = () => { const v = feedback()[t.id]?.v || 0; for (const b of btns) b.setAttribute('aria-pressed', String(+b.dataset.v === v)) }
  sync()
  wrap.append(...btns)
  return wrap
}

// ---------- recommendations: seeds → candidates → recommend.js ranks ----------
// seeds: the last 15 titles you played (newer counts more, a series counts more the more episodes you saw), your 👍
// (stronger) and 👎 / dismissed ones (against). Candidates: popular, top-rated and new titles of both types plus the
// profile's favourite genres, all from the catalogue cache. Recomputed only when the history or the thumbs change.
let recsMemo = { key: '', p: null }
const withWhy = r => ({ ...r.meta, why: r.why })
function forYou () {
  const key = JSON.stringify([watchHistory().slice(0, 15).map(h => h.id), localStorage.watched?.length, localStorage.feedback, localStorage.hiddenrecs])
  if (recsMemo.key !== key) {
    recsMemo = { key, p: buildRecs() }
    recsMemo.p.catch(() => { recsMemo.key = '' })
  }
  return recsMemo.p
}

async function buildRecs () {
  const hist = watchHistory(), fb = feedback(), eps = {}
  for (const k of watched()) { const id = k.split(':')[0]; eps[id] = (eps[id] || 0) + 1 }
  const refs = hist.slice(0, 15).map((h, i) => ({
    id: h.id, type: h.type,
    weight: fb[h.id]?.v === -1 ? -1.2 : 0.88 ** i * (1 + 0.5 * Math.log2(1 + (eps[h.id] || 1))) * (fb[h.id]?.v === 1 ? 1.8 : 1),
  }))
  for (const [id, f] of Object.entries(fb)) if (!refs.some(r => r.id === id)) refs.push({ id, type: f.type, weight: f.v === 1 ? 1.5 : -1.2 })
  for (const h of hiddenRecs().slice(0, 30)) if (!refs.some(r => r.id === h.id)) refs.push({ ...h, weight: -0.4 })
  if (!refs.some(r => r.weight > 0)) return { picks: [], because: [], prof: null }

  const metas = await Promise.all(refs.map(r => fullMeta(r)))
  const seeds = refs.map((r, i) => ({ meta: metas[i], weight: r.weight })).filter(x => x.meta)
  const prof = Recommend.profile(seeds)
  const y = new Date().getFullYear(), genres = Recommend.topGenres(prof, 3)
  const paths = []
  for (const t of ['movie', 'series']) {
    paths.push(`catalog/${t}/top`, `catalog/${t}/top/skip=50`, `catalog/${t}/imdbRating`, `catalog/${t}/year/genre=${y}`, `catalog/${t}/year/genre=${y - 1}`)
    genres.forEach((g, i) => {
      if (t === 'movie' && SERIES_ONLY.has(g)) return
      g = serverGenre(g)
      paths.push(`catalog/${t}/top/genre=${enc(g)}`, `catalog/${t}/imdbRating/genre=${enc(g)}`)
      if (i === 0) paths.push(`catalog/${t}/top/genre=${enc(g)}&skip=50`)
    })
  }
  const pool = (await Promise.allSettled(paths.map(p => cm(p)))).flatMap(r => r.status === 'fulfilled' ? r.value.metas : [])
  const exclude = new Set([...hist.map(h => h.id), ...Object.keys(fb), ...hiddenRecs().map(h => h.id)])
  const picks = Recommend.rank(pool, prof, { exclude, n: 40 })

  // Because you watched X: the 3 latest titles you didn't turn down, each with what's most like it
  const because = []
  for (const sd of seeds.filter(x => x.weight > 0).slice(0, 3)) {
    const g = Recommend.genresOf(sd.meta)[0]
    const extra = g ? await cm(`catalog/${sd.meta.type}/top/genre=${enc(g)}`).then(r => r.metas, () => []) : []
    const items = Recommend.similar(sd.meta, [...extra, ...pool], { exclude, n: 20 }).map(x => x.meta)
    if (items.length >= 4) because.push({ seed: sd.meta, items })
  }
  return { picks, because, prof }
}

// ---------- Discover: a front page to browse by ----------
const MOODS = [
  ['Feel-good', ['Comedy', 'Family', 'Animation']],
  ['Edge of your seat', ['Thriller', 'Action']],
  ['Mind-bending', ['Sci-Fi', 'Mystery']],
  ['Dark & gritty', ['Crime', 'Horror']],
  ['Epic adventures', ['Adventure', 'Fantasy', 'War']],
  ['True stories', ['Documentary', 'Biography', 'History']],
  ['Love stories', ['Romance', 'Drama']],
]
const metasOf = async paths => (await Promise.allSettled(paths.map(p => cm(p)))).map(r => r.status === 'fulfilled' ? r.value.metas : [])
// several lists into one, taking turns, without repeats
function interleave (lists) {
  const out = new Map()
  for (let i = 0; lists.some(l => l[i]); i++) for (const l of lists) if (l[i]?.poster && !out.has(l[i].id)) out.set(l[i].id, l[i])
  return [...out.values()]
}
const runtimeMin = m => parseInt(m.runtime, 10) || 0
const released = m => !m.released || new Date(m.released) <= Date.now()
let discoverRun = 0, heroTimer

async function openDiscover () {
  show('discover')
  setTab('discover')
  const run = ++discoverRun, live = () => run === discoverRun && !$('discover').hidden
  clearInterval(heroTimer)
  const root = $('discover')
  const heroSlot = document.createElement('div')
  const bar = Object.assign(document.createElement('div'), { className: 'moods' })
  const moodBox = document.createElement('div')
  const rows = Object.assign(document.createElement('div'), { className: 'rows' })
  root.replaceChildren(heroSlot, bar, moodBox, rows)

  const hidden = new Set(hiddenRecs().map(h => h.id))
  const slot = () => rows.appendChild(document.createElement('div'))
  const S = {}
  for (const k of ['picks', 'because', 'fresh', 'trending', 'acclaimed', 'spot1', 'gems', 'short', 'binge', 'spot2']) S[k] = slot()
  const fill = (k, title, items, opts = {}) => {
    if (!live()) return
    items = items.filter(m => m?.poster && !hidden.has(m.id))
    if (items.length >= 3) S[k].replaceWith(row(title, items.slice(0, 30), false, opts))
  }
  status('Loading…')
  const y = new Date().getFullYear()
  const recsP = forYou().catch(() => ({ picks: [], because: [], prof: null }))

  // moods + surprise
  for (const [name, genres] of MOODS) {
    const b = Object.assign(document.createElement('button'), { className: 'chip', textContent: name })
    b.onclick = () => {
      for (const c of bar.children) c.classList.toggle('on', c === b && !b.classList.contains('on'))
      if (!b.classList.contains('on')) return moodBox.replaceChildren()
      showMood(moodBox, name, genres, recsP, live)
    }
    bar.append(b)
  }
  const dice = Object.assign(document.createElement('button'), { className: 'chip surprise', textContent: '🎲 Surprise me' })
  dice.onclick = async () => {
    const { picks } = await recsP
    const pool = picks.length ? picks.slice(0, 15).map(p => p.meta) : (await metasOf(['catalog/movie/imdbRating', 'catalog/series/imdbRating'])).flat()
    const m = pool[Math.floor(Math.random() * pool.length)]
    if (m) openTitle(m.type, m.id)
  }
  bar.append(dice)

  // the rows, each filling its slot when its data is in
  recsP.then(({ picks, because }) => {
    if (!live()) return
    if (picks.length) fill('picks', 'Top Picks for You', picks.map(withWhy), { dismiss: true })
    if (because.length) S.because.replaceWith(...because.map(b =>
      row(`Because you watched ${b.seed.name}`, b.items.filter(m => !hidden.has(m.id)), false, { dismiss: true })))
    heroFrom(heroSlot, picks.length ? picks.map(p => [p.meta, p.why || 'Top pick for you']) : null, live)
  })
  metasOf([`catalog/movie/year/genre=${y}`, `catalog/series/year/genre=${y}`, `catalog/movie/year/genre=${y - 1}`]).then(([m, sr, prev]) => {
    const pop = l => l.filter(released).sort((a, b) => (b.popularity || 0) - (a.popularity || 0))
    fill('fresh', 'New Releases', interleave([pop(m), pop(sr)]).concat(pop(prev)), { more: ['See all', () => openBrowse('movie', { sort: 'new' })] })
  })
  metasOf(['catalog/movie/top', 'catalog/series/top']).then(lists => {
    const items = interleave(lists)
    fill('trending', 'Trending Now', items)
    recsP.then(({ picks }) => { if (!picks.length) heroFrom(heroSlot, items.map(m => [m, 'Trending now']), live) })
  })
  metasOf(['catalog/movie/top', 'catalog/movie/top/skip=50', 'catalog/series/top', 'catalog/movie/imdbRating', 'catalog/series/imdbRating']).then(lists => {
    const best = interleave(lists).filter(m => Recommend.ratingOf(m) >= 8).sort((a, b) => Recommend.ratingOf(b) - Recommend.ratingOf(a))
    fill('acclaimed', 'Critically Acclaimed', best, { more: ['See all', () => openBrowse('movie', { sort: 'rated' })] })
  })
  metasOf(['catalog/movie/top/skip=150', 'catalog/movie/top/skip=200', 'catalog/series/top/skip=150', 'catalog/series/top/skip=200']).then(lists => {
    fill('gems', 'Hidden Gems', interleave(lists).filter(m => Recommend.ratingOf(m) >= 7.3).sort((a, b) => Recommend.ratingOf(b) - Recommend.ratingOf(a)))
  })
  metasOf([0, 50, 100, 150, 200].map(n => `catalog/movie/top${n ? '/skip=' + n : ''}`)).then(lists => {
    // feature length (60+) but quick, and decent
    fill('short', 'Short & Sweet: under 100 minutes', lists.flat().filter(m => runtimeMin(m) >= 60 && runtimeMin(m) <= 100 && Recommend.ratingOf(m) >= 6))
  })
  metasOf(['catalog/series/imdbRating', 'catalog/series/top', 'catalog/series/top/skip=50']).then(lists => {
    fill('binge', 'Binge-Worthy Series', interleave(lists).filter(m => Recommend.ratingOf(m) >= 8.2))
  })
  // genre spotlights: two genres a day, ones you don't already watch a lot (a nudge out of the usual)
  recsP.then(({ prof }) => {
    const mine = new Set(prof ? Recommend.topGenres(prof, 3) : [])
    const pool = GENRES.filter(g => !SERIES_ONLY.has(g) && g === serverGenre(g) && !mine.has(g))
    const day = Math.floor(Date.now() / 864e5)
    ;[pool[day % pool.length], pool[(day + 7) % pool.length]].forEach((g, i) => {
      metasOf([`catalog/movie/top/genre=${enc(g)}`, `catalog/series/top/genre=${enc(g)}`]).then(lists =>
        fill(i ? 'spot2' : 'spot1', `Explore ${g}`, interleave(lists), { more: ['See all', () => openBrowse('movie', { genre: g })] }))
    })
  })
  Promise.allSettled([recsP]).then(() => { if (live()) status('') })
}

// the big banner, cycling through up to 6 titles that have a backdrop
function heroFrom (slot, entries, live) {
  if (!entries || !live() || slot.dataset.filled) return
  const list = entries.filter(([m]) => m.background).slice(0, 6)
  if (!list.length) return
  slot.dataset.filled = '1'
  const el = Object.assign(document.createElement('section'), { className: 'hero carousel' })
  el.innerHTML = '<div><p class="kicker"></p><h1></h1><p class="blurb"></p><div class="actions"></div></div><div class="dots"></div>'
  const dots = el.querySelector('.dots')
  let i = 0
  const go = n => {
    i = (n + list.length) % list.length
    const [m, kicker] = list[i]
    el.classList.remove('in'); void el.offsetWidth; el.classList.add('in')
    el.dataset.id = m.id
    el.style.backgroundImage = `url("${m.background}")`
    el.querySelector('.kicker').textContent = kicker
    el.querySelector('h1').textContent = m.name
    el.querySelector('.blurb').textContent = m.description || ''
    const playB = Object.assign(document.createElement('button'), { className: 'play', textContent: '▶ Play' })
    playB.onclick = () => openTitle(m.type, m.id).then(ok => ok && m.type === 'movie' && play({ s: 0, e: 0 }))
    const more = Object.assign(document.createElement('button'), { textContent: 'Details' })
    more.onclick = () => openTitle(m.type, m.id)
    el.querySelector('.actions').replaceChildren(playB, more)
    for (const [j, d] of [...dots.children].entries()) d.classList.toggle('on', j === i)
  }
  list.forEach((_, j) => {
    const d = Object.assign(document.createElement('button'), { title: `Show ${list[j][0].name}` })
    d.setAttribute('aria-label', d.title)
    d.onclick = () => { go(j); restart() }
    dots.append(d)
  })
  const restart = () => {
    clearInterval(heroTimer)
    heroTimer = setInterval(() => { if (!live()) return clearInterval(heroTimer); if (!el.matches(':hover')) go(i + 1) }, 8000)
  }
  go(0)
  restart()
  slot.replaceWith(el)
}

// a mood: its genres from both catalogues, ranked by your taste when there is one, else by rating
async function showMood (box, name, genres, recsP, live) {
  box.replaceChildren(Object.assign(document.createElement('p'), { className: 'empty', textContent: 'Loading…' }))
  const paths = genres.flatMap(g => ['movie', 'series'].filter(t => t === 'series' || !SERIES_ONLY.has(g)).map(t => `catalog/${t}/top/genre=${enc(g)}`))
  const [lists, { prof }] = await Promise.all([metasOf(paths), recsP])
  if (!live()) return
  const seen = new Set(watchHistory().map(h => h.id)), hidden = new Set(hiddenRecs().map(h => h.id))
  const pool = interleave(lists).filter(m => Recommend.ratingOf(m) >= 6.3 && !hidden.has(m.id))
  const items = prof
    ? Recommend.rank(pool, prof, { exclude: seen, n: 40 }).map(withWhy)
    : pool.filter(m => !seen.has(m.id)).sort((a, b) => Recommend.ratingOf(b) - Recommend.ratingOf(a)).slice(0, 40)
  const sec = Object.assign(document.createElement('section'), { className: 'moodgrid' })
  const h = Object.assign(document.createElement('h2'), { textContent: name })
  const cards = Object.assign(document.createElement('div'), { className: 'cards wrap' })
  cards.append(...items.map(m => card(m)))
  sec.append(h, cards)
  box.replaceChildren(sec)
  sec.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

// ---------- Movies / Series: the whole catalogue, filtered, endless scroll ----------
// Cinemeta pages 50 at a time. Popular and Top rated filter genre on the server; a year (or Newest, which walks back
// one year at a time) uses the year catalogue, so the genre is filtered here, like rating and German always are.
// German stays on across Movies / Series until cleared.
const bst = { type: 'movie', sort: 'top', genre: '', year: '', de: false, rating: 0, items: [], skip: 0, cursor: 0, done: false, loading: false, run: 0, shown: 0 }
const THIS_YEAR = new Date().getFullYear()
{
  const ys = $('b-year')
  ys.append(new Option('Any year', ''))
  for (let y = THIS_YEAR; y >= 1920; y--) ys.append(new Option(String(y), String(y)))
}

function openBrowse (type, preset = null) {
  show('browse')
  setTab(type)
  if (preset || bst.type !== type || !bst.items.length) {
    Object.assign(bst, { type, sort: 'top', genre: '', year: '', rating: 0 }, preset || {})
    resetBrowse()
  } else renderBrowse(true)
}

function resetBrowse () {
  Object.assign(bst, { items: [], skip: 0, cursor: bst.year ? +bst.year : THIS_YEAR, done: false, loading: false, shown: 0, run: bst.run + 1 })
  $('bcards').replaceChildren()
  renderBrowse(true)
  loadBrowse()
}

const passes = (m, de = bst.de) => m.poster &&
  (!bst.genre || genresOf(m).includes(bst.genre)) &&
  (!bst.rating || Recommend.ratingOf(m) >= bst.rating) &&
  (bst.sort !== 'new' || released(m)) &&
  (!de || germanOk(m) === true)

function browsePath () {
  const skip = bst.skip ? `skip=${bst.skip}` : ''
  if (bst.year || bst.sort === 'new') return `catalog/${bst.type}/year/genre=${bst.year || bst.cursor}${skip ? '&' + skip : ''}`
  const extra = [bst.genre && `genre=${enc(serverGenre(bst.genre))}`, skip].filter(Boolean).join('&')
  return `catalog/${bst.type}/${bst.sort === 'rated' ? 'imdbRating' : 'top'}${extra ? '/' + extra : ''}`
}

// fetch pages until 24 more titles pass the filters (at most 8 pages a go, 3 with German: each title is looked
// up), or the catalogue runs out. German: every loaded title the other filters let through is checked first.
async function loadBrowse () {
  if (bst.loading || bst.done) return
  bst.loading = true
  const run = bst.run
  $('bnote').textContent = 'Loading…'
  $('bmore').hidden = true
  const shown = () => bst.items.filter(m => passes(m)).length, before = shown()
  try {
    for (let pages = 0; ; pages++) {
      if (bst.de) {
        const todo = bst.items.filter(m => passes(m, false) && deUnknown(m))
        if (todo.length) $('bnote').textContent = `Checking ${todo.length} titles for German…`
        await Promise.all(todo.map(checkGerman))
        if (run !== bst.run) return
      }
      if (shown() - before >= 24 || pages >= (bst.de ? 3 : 8) || bst.done) break
      const metas = (await cm(browsePath())).metas || []
      if (run !== bst.run) return
      if (!metas.length) {
        if (bst.sort === 'new' && !bst.year && bst.cursor > 1920) { bst.cursor--; bst.skip = 0; continue }
        bst.done = true
        break
      }
      bst.skip += metas.length
      const have = new Set(bst.items.map(m => m.id))
      for (const m of metas) if (!have.has(m.id)) { bst.items.push(m); have.add(m.id) }
    }
  } catch (e) {
    if (run === bst.run) status(`Couldn't load more: ${e.message}`)
  } finally {
    // German answers can let earlier titles in, so that list is drawn whole to keep the catalogue's order
    if (run === bst.run) { bst.loading = false; renderBrowse(bst.de) }
  }
}

function renderBrowse (full) {
  const kind = bst.type === 'movie' ? 'Movies' : 'Series'
  $('btitle').textContent = kind
  for (const b of document.querySelectorAll('#b-sort button')) b.classList.toggle('on', b.dataset.sort === bst.sort)
  fillSelect($('b-genre'), 'Any genre', GENRES.filter(g => bst.type === 'series' || !SERIES_ONLY.has(g)).map(g => [g, g]), bst.genre)
  $('b-year').value = bst.year
  $('b-rating').value = String(bst.rating)
  $('b-de').setAttribute('aria-pressed', bst.de)
  for (const [id, on] of [['b-genre', bst.genre], ['b-year', bst.year], ['b-rating', bst.rating]]) $(id).parentElement.classList.toggle('set', !!on)
  $('b-clear').hidden = !bst.genre && !bst.year && !bst.de && !bst.rating

  const visible = bst.items.filter(m => passes(m))
  if (full) { $('bcards').replaceChildren(); bst.shown = 0 }
  $('bcards').append(...visible.slice(bst.shown).map(m => card(m)))
  bst.shown = visible.length
  $('bcount').textContent = `${visible.length}${bst.done ? '' : '+'} ${kind.toLowerCase()}`
  $('bnote').textContent = bst.loading ? 'Loading…' : bst.done ? (visible.length ? 'That’s everything.' : 'Nothing matches these filters.') : ''
  $('bmore').hidden = bst.done || bst.loading
  // the sentinel may still be on screen (short list, or filters hid most of a page): keep going
  if (!bst.loading && !bst.done && !$('browse').hidden && $('bsentinel').getBoundingClientRect().top < innerHeight + 800) setTimeout(loadBrowse, 0)
}

function setBrowse (k, v) {
  bst[k] = v
  if (k === 'de') { renderBrowse(true); return loadBrowse() } // checks what's loaded, then loads on
  if (k === 'rating') return renderBrowse(true) // ours: no new fetch needed (the sentinel loads more if few pass)
  if (k === 'genre' && (bst.year || bst.sort === 'new')) return renderBrowse(true) // filtered here for the year catalogue
  resetBrowse()
}
for (const b of document.querySelectorAll('#b-sort button')) b.onclick = () => setBrowse('sort', b.dataset.sort)
$('b-genre').onchange = e => setBrowse('genre', e.target.value)
$('b-year').onchange = e => setBrowse('year', e.target.value)
$('b-de').onclick = () => setBrowse('de', !bst.de)
$('b-rating').onchange = e => setBrowse('rating', +e.target.value)
$('b-clear').onclick = () => { Object.assign(bst, { genre: '', year: '', de: false, rating: 0 }); resetBrowse() }
$('bmore').onclick = () => loadBrowse()
new IntersectionObserver(es => { if (es.some(e => e.isIntersecting) && !$('browse').hidden) loadBrowse() }, { rootMargin: '800px' }).observe($('bsentinel'))

// ---------- Netflix: what's trending there ----------
// The Streaming Catalogs add-on (keyless, like Cinemeta): Netflix + Netflix Kids, ~100 titles per list and no paging,
// so every filter runs here. Its entries carry genres + country, so our own tags (Anime, K-Drama) work too.
const NFX = 'https://7a82163c306e-stremio-netflix-catalog-addon.baby-beamup.club'
const nst = { type: 'all', genre: '', de: false, q: '' }
let nfx = { t: 0, p: null }
function netflixTitles () {
  if (nfx.p && Date.now() - nfx.t < 15 * 60e3) return nfx.p
  const p = Promise.allSettled(['movie/nfx', 'series/nfx', 'movie/nfk', 'series/nfk'].map(l => fetch(`${NFX}/catalog/${l}.json`).then(r => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return r.json()
  }))).then(rs => {
    if (rs.every(r => r.status === 'rejected')) throw rs[0].reason
    return interleave(rs.map(r => r.status === 'fulfilled' ? r.value.metas || [] : []))
  })
  nfx = { t: Date.now(), p }
  p.catch(() => { nfx = { t: 0, p: null } })
  return p
}

async function openNetflix () {
  show('netflix')
  setTab('netflix')
  if (!$('ncards').children.length) $('nnote').textContent = 'Loading…'
  try { renderNetflix(await netflixTitles()) } catch (e) { $('nnote').textContent = `Couldn't load the Netflix list: ${e.message}` }
}

// the search box matches every word against the title, the tags and the production language; tags also without their
// punctuation, so "kdrama" finds K-Drama and "scifi" Sci-Fi
const nhay = m => norm([m.name, ...genresOf(m), ...genresOf(m).map(g => g.replace(/[^a-z0-9]/gi, '')), langOf(m)].join(' '))
function renderNetflix (all) {
  if ($('netflix').hidden) return
  const byType = all.filter(m => nst.type === 'all' || m.type === nst.type)
  const words = norm(nst.q).split(' ').filter(Boolean)
  const others = byType.filter(m => (!nst.genre || genresOf(m).includes(nst.genre)) && words.every(w => nhay(m).includes(w)))
  // German: what the other filters let through is checked, and the list redraws as answers come in
  const pending = nst.de ? others.filter(deUnknown) : []
  pending.forEach(checkGerman)
  deListener = pending.length ? () => netflixTitles().then(renderNetflix, () => {}) : null
  const list = nst.de ? others.filter(m => germanOk(m) === true) : others
  // options: the tags this list holds, most common first (the picked one always stays)
  const opts = (f, picked) => {
    const c = {}
    for (const m of byType) for (const v of f(m)) c[v] = (c[v] || 0) + 1
    const ks = Object.keys(c).sort((a, b) => c[b] - c[a] || a.localeCompare(b))
    if (picked && !c[picked]) ks.unshift(picked)
    return ks.map(k => [k, c[k] ? `${k} (${c[k]})` : k])
  }
  fillSelect($('n-genre'), 'Any genre', opts(genresOf, nst.genre), nst.genre)
  for (const b of document.querySelectorAll('#n-type button')) b.classList.toggle('on', b.dataset.type === nst.type)
  $('n-genre').parentElement.classList.toggle('set', !!nst.genre)
  $('n-de').setAttribute('aria-pressed', nst.de)
  $('n-clear').hidden = nst.type === 'all' && !nst.genre && !nst.de && !nst.q
  $('ncount').textContent = list.length === all.length ? `${all.length} titles` : `${list.length} of ${all.length}`
  $('nnote').textContent = pending.length ? `Checking ${pending.length} titles for German…` : list.length ? '' : 'Nothing matches these filters.'
  $('ncards').replaceChildren(...list.map(m => card(m)))
}
const setNetflix = (k, v) => { nst[k] = v; netflixTitles().then(renderNetflix, () => {}) }
for (const b of document.querySelectorAll('#n-type button')) b.onclick = () => setNetflix('type', b.dataset.type)
$('n-q').oninput = e => setNetflix('q', e.target.value)
$('n-genre').onchange = e => setNetflix('genre', e.target.value)
$('n-de').onclick = () => setNetflix('de', !nst.de)
$('n-clear').onclick = () => { $('n-q').value = ''; Object.assign(nst, { type: 'all', genre: '', de: false, q: '' }); setNetflix('q', '') }

// header tabs
for (const b of document.querySelectorAll('#tabs button')) {
  b.onclick = () => ({ home: loadHome, mymedia: openMyMedia, discover: openDiscover, movie: () => openBrowse('movie'), series: () => openBrowse('series'), netflix: openNetflix })[b.dataset.tab]()
}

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
    // anime (Animation, on an app that can fetch natively): look up its AniList entries for the anime servers
    const armP = canNative() && (t.genres || []).includes('Animation') ? armOf(id) : Promise.resolve([])
    const me = cur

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
    setAddress(`title/${type}/${id}`)

    const actions = head.querySelector('.actions')
    const last = watchHistory().find(h => h.id === id)
    if (type === 'movie') {
      const b = document.createElement('button')
      b.className = 'play'
      b.textContent = watched().has(`${id}:0:0`) ? '▶ Watch again' : continueLabel({ id })
      b.onclick = () => play({ s: 0, e: 0, resume: true })
      actions.append(b, thumbs(t, type))
    } else {
      const b = document.createElement('button')
      b.className = 'play'
      const start = last || eps[0]
      b.textContent = last ? continueLabel(last) : '▶ Play from the start'
      b.onclick = () => play(last ? { s: last.s, e: last.e, resume: true } : { s: start.season, e: start.episode })
      if (start) actions.append(b)
      actions.append(thumbs(t, type))
      // season tabs: every season one tap away, the last watched one open
      const tabs = Object.assign(document.createElement('div'), { className: 'seasons' })
      tabs.setAttribute('role', 'tablist')
      const list = Object.assign(document.createElement('div'), { id: 'eps', className: 'eps' })
      $('title').append(tabs, list)
      seasonTabs(tabs, list, last?.s ?? seasons[0])
    }
    status('')
    me.arm = await armP // fast (ARM answers in ~0.2 s); the player needs it to offer the anime servers
    me.anime = me.arm.length > 0
    return true
  } catch (e) { status(`Title: ${e.message}`) }
}

// season tabs over an episode list (title page, and beside the player), `open` showing
function seasonTabs (tabs, list, open) {
  tabs.replaceChildren()
  for (const n of [...new Set(cur.eps.map(v => v.season))]) {
    const t = Object.assign(document.createElement('button'), { textContent: `Season ${n}` })
    t.dataset.season = n
    t.setAttribute('role', 'tab')
    t.onclick = () => {
      for (const x of tabs.children) x.classList.toggle('on', x === t)
      renderEps(n, list)
    }
    tabs.append(t)
  }
  ;([...tabs.children].find(x => +x.dataset.season === open) || tabs.firstChild)?.onclick()
}

function renderEps (season, list = $('eps')) {
  list.innerHTML = ''
  const seen = watched(), prog = progress(), at = watchHistory().find(h => h.id === cur.imdb)
  for (const ep of cur.eps.filter(v => v.season === season)) {
    const el = document.createElement('div'), k = `${cur.imdb}:${ep.season}:${ep.episode}`
    const playing = list.id === 'peps' && cur.s === ep.season && cur.e === ep.episode
    el.className = 'ep' + (seen.has(k) ? ' seen' : '') + (playing ? ' playing' : !list.closest('#player') && at?.s === ep.season && at?.e === ep.episode ? ' now' : '')
    el.innerHTML = `
      <img loading="lazy" alt="">
      <div class="epmeta">
        <b></b>
        <span class="when">${ep.released ? new Date(ep.released).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : ''}</span>
        <p></p>
      </div>`
    el.querySelector('b').textContent = `${ep.episode}. ${ep.name || ''}`
    el.querySelector('p').textContent = ep.overview || ep.description || ''
    if (prog[k] && !seen.has(k)) { // started, not finished: how far
      const bar = Object.assign(document.createElement('span'), { className: 'bar', title: `${Math.round(prog[k][0] / 60)} of ${Math.round(prog[k][1] / 60)} min` })
      bar.style.setProperty('--p', `${Math.min(100, prog[k][0] / prog[k][1] * 100).toFixed(1)}%`)
      el.querySelector('.when').after(bar)
    }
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
  // beside the player on a wide screen the list scrolls by itself: bring the playing episode into it
  const now = list.querySelector('.playing'), box = list.closest('.pside')
  if (now && box && box.scrollHeight > box.clientHeight) box.scrollTop += now.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3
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
//   audio → VidSync `dubLang` (English name), VidStuck `dubLang` (ISO code)
//   subs  → VidSync `subtitle` (English name), Vidsrc `ds_lang` (ISO code)
// Few servers, the best ones (quality over quantity): VidStuck, Vidsrc and VidSync; Filmpalast for German.
// WebStreamr's embed pages (VOE, Firestream, Doodstream) were dropped 2026-12-13: 4 in 10 VOE links were already
// deleted, the others don't embed, and VOE brings its own video ads. Its direct HLS streams are what's used now.
//
// Aegis Shield: VidSync's anti-bot walls an embedded Electron with "Automated Browser Detected" — its
// bot-detect reads the Electron fingerprint, so a spoofed UA alone does not clear it. `?aegis=bypass`
// (read from VidSync's own bundle) makes the player set `sessionStorage.vs_aegis_bypass` and skip the
// check; the flag is sticky, so one bypassed load unlocks the host for the rest of the app session.
// shortcut: the bypass is a query flag in shipped client JS — if a VidSync redeploy drops it, the dub
// servers wall again and VidStuck is the only dub source left.
// appended to the embed path, not passed through qs(): it is a valueless flag and URLSearchParams
// would percent-encode the `=` in the key
const AEGIS = '?aegis=bypass'

const HOSTS = [
  // anime only (`anime`: the title has ARM entries and the app can fetch natively): first, they're the best for it
  { group: 'sub', name: 'Anime', anime: true, id: 'imdb', wait: 'finding the episode', url: c => animeUrl(c, 'HD-2', false) },
  { group: 'sub', name: 'Anime 2', anime: true, id: 'imdb', wait: 'finding the episode', url: c => animeUrl(c, 'HD-1', false) },
  // Vidrift (7movies' player): 1080p, no ads, resume, says when it ends or can't play: the first after anime
  { group: 'sub', name: 'Vidrift', id: 'tmdb', url: c => vidrift(c) },
  // VidStuck: best in the server test (5/5 titles, mostly 1080p)
  { group: 'sub', name: 'VidStuck', id: 'tmdb', url: c => vidstuck(c) },
  { group: 'sub', name: 'Vidsrc', id: 'imdb',
    url: c => `https://vidsrc.me/embed/${c.s ? `tv/${c.imdb}/${c.s}/${c.e}` : `movie/${c.imdb}`}${pref('subs') !== 'off' ? `?ds_lang=${pref('subs')}` : ''}` },
  { group: 'sub', name: 'VidSync', id: 'tmdb',
    url: c => qs(vidsync(c), { ...(pref('subs') !== 'off' && { subtitle: langName(pref('subs')) }) }) },
  // dubs: the audio language comes from the Language button, so these are one server each, not one per language
  // anime in English: the anime server's dub first
  { group: 'dub', name: 'Anime', anime: true, lang: 'en', id: 'imdb', wait: 'finding the episode', url: c => animeUrl(c, 'HD-2', true) },
  // Filmpalast: German only, a direct stream in our own player (no hoster page, no ads); null when there's none
  { group: 'dub', name: 'Filmpalast', id: 'imdb', lang: 'de', direct: true, url: germanStream },
  // without the language they play the original audio, so they only get the title when VidSync lists that track
  { group: 'dub', name: 'VidSync', id: 'tmdb',
    url: async c => await hasDub(c) && qs(vidsync(c), { dubLang: langName(pref('audio')), ...(pref('subs') !== 'off' && { subtitle: langName(pref('subs')) }) }) },
  { group: 'dub', name: 'VidStuck', id: 'tmdb', url: async c => await hasDub(c) && qs(vidstuck(c), { dubLang: pref('audio'), dubType: 1 }) },
]
// VidSync's datasheet lists every audio track its providers have for a title (CORS *). Codes are ISO, plus
// variants like ptbr / esla, so a prefix match. 404 = nothing there at all.
// shortcut: VidStuck is gated by the same list: its streams come from MovieBox, one of VidSync's providers;
// it may have a dub the list misses, give it its own check if that shows up
const sheets = new Map()
function dubLangs (c) {
  const p = c.s ? `tv/${c.tmdb}/${c.s}/${c.e}` : `movie/${c.tmdb}/1/1`
  if (!sheets.has(p)) {
    sheets.set(p, fetch(`https://vidsync.pro/api/v9/datasheet/${p}`, { signal: AbortSignal.timeout(20000) })
      // 404 = nothing there; any other error (VidSync down: 522) is a failed lookup, not a "no"
      .then(r => r.ok ? r.json() : r.status === 404 ? { audioTracks: [] } : null)
      .then(j => j && (j.audioTracks || []).map(a => a.language || ''), () => null))
  }
  return sheets.get(p)
}
// a failed lookup (null) doesn't hide the servers: better a dub that may be missing than none
const hasDub = c => dubLangs(c).then(langs => !langs || langs.some(l => l.startsWith(pref('audio'))))
// ---------- anime: Re:ANIME's player (flixcloud.cc) ----------
// One player for anime: 1080p, autoplay, intro/outro skip, resume, English dub. An episode's player link only comes
// from reanime.cz's own server (`/api/flix/<AniList id>/<episode>?mal=<MAL id>`), which sends no CORS header, so the
// app fetches it natively: Electron's main process, Android's bridge, the iPhone app's message handler.
// shortcut: reanime's private, undocumented API (read from its site 2026-12-14); when it changes or blocks us the
// anime servers grey out ("not found") and the others still play
// IMDb → AniList / MAL: ARM (arm.haglund.dev, CORS open), one entry per anime season with its TVDB season, which is
// how Cinemeta numbers seasons. Split seasons (two AniList entries in one TVDB season) are walked by AniList's episode
// counts; long runners without seasons there (One Piece) count episodes straight through, as AniList does.
const nativeWait = new Map()
let nativeId = 0
window.__native = (id, body) => { const w = nativeWait.get(id); nativeWait.delete(id); body ? w?.[0](body) : w?.[1](new Error('fetch failed')) }
const iosFetch = () => window.webkit?.messageHandlers?.screamFetch
const canNative = () => !!(window.scream?.fetchSub || window.ScreamAndroid || iosFetch())
function nativeText (url) {
  if (window.scream?.fetchSub) return window.scream.fetchSub(url)
  if (iosFetch()) return iosFetch().postMessage(url) // the reply comes back as the promise's value
  return new Promise((resolve, reject) => { const id = ++nativeId; nativeWait.set(id, [resolve, reject]); window.ScreamAndroid.fetch(id, url) })
}
// the ARM entries for a title; [] for anything that isn't anime
const armCache = new Map()
function armOf (imdb) {
  if (!armCache.has(imdb)) {
    armCache.set(imdb, fetch(`https://arm.haglund.dev/api/v2/imdb?id=${imdb}`, { signal: AbortSignal.timeout(8000) })
      .then(r => r.ok ? r.json() : []).then(a => Array.isArray(a) ? a.filter(x => x.anilist && x.myanimelist) : [])
      .catch(() => { armCache.delete(imdb); return [] }))
  }
  return armCache.get(imdb)
}
const alEps = new Map()
function anilistEpisodes (id) {
  if (!alEps.has(id)) {
    alEps.set(id, fetch('https://graphql.anilist.co', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ query: 'query($id:Int){Media(id:$id){episodes}}', variables: { id } }),
    }).then(r => r.json()).then(j => j.data?.Media?.episodes || 0).catch(() => { alEps.delete(id); return 0 }))
  }
  return alEps.get(id)
}
// which AniList entry and episode an IMDb movie / episode is
async function animeTarget (c) {
  const arm = c.arm || []
  const pick = (a, ep) => a && { al: a.anilist, mal: a.myanimelist, ep }
  if (!c.s) return pick(arm.find(a => a.media === 'MOVIE') || (arm.length === 1 && arm[0]), 1)
  const series = arm.filter(a => a.media !== 'MOVIE')
  const season = series.filter(a => a['thetvdb-season'] === c.s).sort((a, b) => a.anilist - b.anilist)
  let e = c.e
  for (const [i, a] of season.entries()) {
    if (i === season.length - 1) return pick(a, e)
    const n = await anilistEpisodes(a.anilist)
    if (!n || e <= n) return pick(a, e)
    e -= n
  }
  const whole = series.filter(a => a['thetvdb-season'] == null && ['TV', 'ONA'].includes(a.media))
  return whole.length === 1 ? pick(whole[0], c.eps.filter(v => v.season > 0).findIndex(v => v.season === c.s && v.episode === c.e) + 1) : null
}
const animeCache = new Map() // episode → reanime's server list
function animeServers (c) {
  const k = `${c.imdb}:${c.s}:${c.e}`
  if (!animeCache.has(k)) {
    animeCache.set(k, animeTarget(c)
      .then(t => t && t.ep > 0 ? nativeText(`https://reanime.cz/api/flix/${t.al}/${t.ep}?mal=${t.mal}`) : null)
      .then(x => x ? JSON.parse(x).servers || [] : [])
      .catch(() => { animeCache.delete(k); return [] }))
  }
  return animeCache.get(k)
}
// the player link for one of reanime's servers, as its own site builds it: autoplay, intro/outro skip (Settings),
// the saved position, `a=1` for the English dub
async function animeUrl (c, server, dub) {
  const s = (await animeServers(c)).find(x => x.serverName === server && x.dataType === (dub ? 'dub' : 'sub'))
  if (!s) return null
  const u = new URL(s.dataLink), skip = String(localStorage.pref_skipintro !== '0'), at = progress()[`${c.imdb}:${c.s}:${c.e}`]
  u.searchParams.set('autoPlay', 'true')
  u.searchParams.set('skI', skip)
  u.searchParams.set('skO', skip)
  if (at) u.searchParams.set('start_at', String(at[0]))
  if (dub) u.searchParams.set('a', '1')
  return String(u)
}

// Vidrift: the player 7movies.mn embeds (read from its site and player code, 2026-12-14). TMDB ids, settings in the #hash:
// `sub` (ISO code), `autoskip=1` skips intros, `autonext=0` leaves the next episode to our Auto Next, `hide=episodes`
// its own list (ours is beside it). Two-way messages: it posts vidrift:progress / ended / wont-play, and takes
// vidrift:resume. `?k=` makes every episode a new page: a change after the # alone doesn't reload it.
const vidrift = c => `https://embed.vidrift.net/embed2/play?k=${c.s ? `${c.tmdb}-${c.s}-${c.e}` : c.tmdb}#` + new URLSearchParams({
  type: c.s ? 'tv' : 'movie', id: c.tmdb, ...(c.s && { season: c.s, episode: c.e }),
  autonext: 0, autoskip: localStorage.pref_skipintro !== '0' ? 1 : 0, hide: 'episodes',
  ...(pref('subs') !== 'off' && { sub: pref('subs') }),
})
// the saved spot on Vidrift: a Continue button (title page, home, My media) goes straight there once it has loaded;
// otherwise "Continue from 12:34" under the player does it on a tap
let resumeAt = 0 // the saved spot of the episode on screen, while it's still on offer
function toVidrift (t) { embed.contentWindow?.postMessage({ type: 'vidrift:resume', currentTime: t }, 'https://embed.vidrift.net') }
function offerResume (torrent = false) {
  resumeAt = cur && (torrent || embed.src.startsWith('https://embed.vidrift.net/')) ? savedAt(cur.imdb, cur.s, cur.e) : 0
  $('resume').hidden = !resumeAt
  $('resume').textContent = `↻ Continue from ${clock(resumeAt)}`
}
$('resume').onclick = () => {
  if (!video.hidden) video.currentTime = resumeAt; else toVidrift(resumeAt)
  resumeAt = 0
  $('resume').hidden = true
}
embed.addEventListener('load', () => { if (resumeAt && cur.resume) $('resume').onclick() })

// VidStuck: TMDB ids; dubs by ISO code (`dubLang=de&dubType=1`)
const vidstuck = c => `https://vidstuck.cc/embed/${c.s ? `tv/${c.tmdb}/${c.s}/${c.e}` : `movie/${c.tmdb}`}`

// VidSync: TMDB ids, and the aegis flag that gets an embedded Electron past its shield
const vidsync = c => `https://vidsync.pro/embed/${c.s ? `tv/${c.tmdb}/${c.s}/${c.e}` : `movie/${c.tmdb}`}${AEGIS}`

// WebStreamr (community Stremio add-on, IMDb ids, CORS *) finds German releases on German sites. Its direct streams
// (Vidsonic, Vidara, from Filmpalast) are HLS, H.264 + AAC, audio tagged "ger", served with CORS * and no header
// checks, so hls.js plays them in #video. In a test of 18 titles: 7 of 12 films had one, 1 of 6 series.
// shortcut: one community instance (the official one shut down); swap WS for another instance when it dies
const WS = 'https://87d6a6ef6b58-webstreamrmbg-dev.baby-beamup.club/' + encodeURIComponent(JSON.stringify({ de: 'on' }))
async function germanStream (c) {
  const id = c.s ? `series/${c.imdb}:${c.s}:${c.e}` : `movie/${c.imdb}`
  const res = await fetch(`${WS}/stream/${id}.json`, { signal: AbortSignal.timeout(25000) }).catch(() => null)
  const streams = (await res?.json().catch(() => null))?.streams || []
  return streams.find(s => /🇩🇪/u.test(s.name || '') && /\.m3u8(\?|$)/.test(s.url || ''))?.url || null
}

// HLS in #video: hls.js wherever Media Source Extensions exist (Windows, Android), else the native player (iPhone)
// shortcut: hls.js comes from the CDN, pinned, on first use; vendor it if the CDN is ever a problem
const HLS_JS = 'https://cdn.jsdelivr.net/npm/hls.js@1.7.5/dist/hls.mjs'
let hls = null, directRun = 0, directOn = false // directOn: #video plays this title (a stream or a found torrent): count its progress
async function playDirect (url) {
  stopDirect()
  const run = directRun
  directOn = true
  setEmbed('about:blank')
  embed.hidden = true
  video.hidden = false
  if (window.MediaSource) {
    const { default: Hls } = await import(HLS_JS)
    if (run !== directRun) return // another server was picked while hls.js loaded
    hls = new Hls()
    hls.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) status(`Stream error: ${d.details}`) })
    hls.loadSource(url)
    hls.attachMedia(video)
  } else video.src = url
  video.play().catch(() => {})
}
function stopDirect () {
  directRun++
  directOn = false
  hls?.destroy()
  hls = null
  video.pause()
}

function qs (base, params) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== false))
  return base + (q.size ? (base.includes('?') ? '&' : '?') + q : '')
}

function play (info) {
  cur = { ...cur, resume: false, ...info }
  showEpisode()
  show('player')
  if (localStorage.source === 'p2p' && torrentEngine) { setSource('p2p'); openTorrents() } else { setSource('embed'); renderServers() }
}

// the episode on screen: title, Previous / Next, and the resume point (Continue Watching). Nothing is marked
// watched here: that waits for the player to get to 90 % (onProgress)
const epKey = () => `${cur.imdb}:${cur.s}:${cur.e}`
const epIndex = (s, e) => cur.eps.findIndex(v => v.season === s && v.episode === e)
function showEpisode () {
  const i = epIndex(cur.s, cur.e), at = cur.eps[i]
  $('ptitle').textContent = cur.name + (cur.s ? `  ${epTag(cur.s, cur.e)}${at?.name ? ' · ' + at.name : ''}` : '')
  for (const [btn, ep] of [[$('prev'), i > 0 && cur.eps[i - 1]], [$('next'), i >= 0 && cur.eps[i + 1]]]) {
    btn.hidden = !cur.s
    btn.disabled = !ep
    btn.onclick = ep ? () => play({ s: ep.season, e: ep.episode }) : null
  }
  $('next').classList.toggle('primary', watched().has(epKey())) // finished: Next is the obvious step
  const entry = { id: cur.imdb, type: cur.type, name: cur.name, poster: cur.poster, s: cur.s, e: cur.e }
  localStorage.history = JSON.stringify([entry, ...watchHistory().filter(h => h.id !== cur.imdb)])
  cancelUpNext()
  setAddress(`watch/${cur.type}/${cur.imdb}/${cur.s}/${cur.e}`)
  // the season's episodes beside the player (series)
  $('pside').hidden = !cur.s
  $('player').classList.toggle('withside', !!cur.s)
  if (cur.s) seasonTabs($('pseasons'), $('peps'), cur.s)
}

// ---------- Auto Next ----------
// At the end of an episode (6 s left as the player reports it, or our own player's ended) a countdown over the
// player, then the next episode. Once per episode and load: Cancel holds until another server or episode is picked.
// Settings can turn it off.
let upTimer = null, upFor = ''
function upNext () {
  const i = epIndex(cur.s, cur.e), next = cur.s && i >= 0 && cur.eps[i + 1]
  if (!next || localStorage.pref_autonext === '0' || upFor === epKey() || $('player').hidden) return
  upFor = epKey()
  const box = $('upnext'), go = () => { cancelUpNext(); play({ s: next.season, e: next.episode }) }
  box.querySelector('b').textContent = `${epTag(next.season, next.episode)}${next.name ? ' · ' + next.name : ''}`
  box.querySelector('.now').onclick = go
  box.hidden = false
  let n = 8
  const tick = () => {
    if (n <= 0) return go()
    box.querySelector('.count').textContent = `in ${n--} s`
    upTimer = setTimeout(tick, 1000)
  }
  tick()
}
function cancelUpNext () {
  clearTimeout(upTimer)
  upTimer = null
  $('upnext').hidden = true
}
$('upnext').querySelector('.cancel').onclick = cancelUpNext
video.addEventListener('ended', () => { if (directOn) upNext() })

// ---------- progress: what was really watched ----------
// VidStuck (VIDEO_PROGRESS) and Vidsrc (PLAYER_EVENT) post their playback to the app, with season + episode; the
// own player (#video, Filmpalast) has timeupdate. At 90 % a movie or episode is watched, and Continue moves on to
// the next episode. When the embed changes episode by itself (autoplay, its own episode list), the player follows.
// flixcloud (anime) answers { currentTime, duration } when asked (setEmbed). VidSync posts nothing (2026-12-14): there a title is only marked
// by finishing it on another server.
const WATCHED_AT = 0.9
let reported = '', savedTime = 0, savedKey = '', loadedAt = 0 // reported: the episode this embed page last said it plays
function setEmbed (url) {
  reported = ''
  loadedAt = Date.now()
  upFor = ''
  cancelUpNext()
  embed.src = url
  offerResume()
  // flixcloud (anime) reports its time and status only when asked, as reanime's own page asks: every 3 s
  clearInterval(flixPoll)
  if (url.startsWith('https://flixcloud.cc/')) {
    flixPoll = setInterval(() => {
      embed.contentWindow?.postMessage({ command: 'getTime' }, 'https://flixcloud.cc')
      embed.contentWindow?.postMessage({ command: 'getStatus' }, 'https://flixcloud.cc')
    }, 3000)
  }
}
let flixPoll = null
function onProgress (t, d) {
  if (!(d > 60) || !(t >= 0) || !cur) return // a short duration is an ad or a trailer
  if (d - t <= 6) upNext()
  const k = epKey()
  if (watched().has(k)) return
  if (t / d < WATCHED_AT) {
    if (k === savedKey && Date.now() - savedTime < 10000) return // embeds report every second: saved every 10 s
    if (resumeAt > t) return // started over with "Continue from" still on offer: the saved spot stays
    savedTime = Date.now()
    savedKey = k
    localStorage.progress = JSON.stringify({ ...progress(), [k]: [Math.round(t), Math.round(d)] })
    return
  }
  localStorage.watched = JSON.stringify([...watched().add(k)])
  const p = progress(); delete p[k]; localStorage.progress = JSON.stringify(p)
  if (cur.s) renderEps(+($('pseasons').querySelector('.on')?.dataset.season ?? cur.s), $('peps')) // its ✓
  const next = cur.s && cur.eps[epIndex(cur.s, cur.e) + 1]
  if (next) localStorage.history = JSON.stringify(watchHistory().map(h => h.id === cur.imdb ? { ...h, s: next.season, e: next.episode } : h))
  $('next').classList.add('primary')
  status(cur.s ? `${epTag(cur.s, cur.e)} watched` : `${cur.name} watched`)
}
// a frame inside the embed counts too (Vidsrc plays in a nested vidsrc.sh frame)
const fromEmbed = w => { for (let x = w, n = 0; x && n < 4; x = x.parent === x ? null : x.parent, n++) if (x === embed.contentWindow) return true }
addEventListener('message', ev => {
  if (!cur || $('player').hidden || !fromEmbed(ev.source)) return
  let m = ev.data
  if (typeof m === 'string') { try { m = JSON.parse(m) } catch { return } }
  // flixcloud (the anime servers) posts a bare { currentTime, duration }: no title or episode in it, so in the first
  // seconds after a load it may still be the last page's
  const bare = m && !m.type && typeof m.currentTime === 'number' && typeof m.duration === 'number'
  if (bare && Date.now() - loadedAt < 3000) return
  if (/ended|complete/i.test(m?.playerStatus || m?.data?.player_status || '') || m?.type === 'vidrift:ended') upNext()
  if (m?.type === 'vidrift:wont-play') return skipServer('this server can\'t play this title')
  const p = bare || m?.type === 'vidrift:progress' ? m : m?.type === 'VIDEO_PROGRESS' ? m.payload : m?.type === 'PLAYER_EVENT' ? m.data : null
  if (!p) return
  const info = p.player_info || p, id = String(info.imdb || info.tmdbId || '')
  if (id && id !== cur.imdb && id !== String(cur.tmdb)) return // the last title's page, still unloading
  const s = +info.season || 0, e = +info.episode || 0
  if (cur.s && s && e && (s !== cur.s || e !== cur.e)) {
    // the embed moved on by itself if it was playing ours before; otherwise it's the last episode's page, unloading
    if (reported !== `${cur.s}:${cur.e}` || epIndex(s, e) < 0) return
    cur = { ...cur, s, e }
    showEpisode()
  }
  if (cur.s && s) reported = `${s}:${e}`
  onProgress(+(p.currentTime ?? p.player_progress), +(p.duration ?? p.player_duration))
})
video.addEventListener('timeupdate', () => { if (directOn) onProgress(video.currentTime, video.duration) })

// the playing server says it can't play this: grey it out, on to the next one in its row
function skipServer (why) {
  const b = document.querySelector('#servers button.on')
  if (!b) return
  b.disabled = true
  b.title = why
  const next = [...b.parentElement.querySelectorAll('button')].find(x => !x.disabled)
  if (next) next.click()
  else status(`${b.textContent}: ${why}`)
}
let serverRun = 0 // every server pick (and every episode) counts up: a slow lookup for an older pick is dropped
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
    for (const h of HOSTS.filter(h => h.group === group && (!h.lang || h.lang === pref('audio')) && (!h.anime || cur.anime))) {
      const b = document.createElement('button')
      b.textContent = h.name
      if (!cur[h.id]) { b.disabled = true; b.title = `this title has no ${h.id === 'tmdb' ? 'TMDB' : 'IMDb'} id` }
      else {
        b.onclick = async () => {
          for (const x of bar.querySelectorAll('button')) x.classList.toggle('on', x === b)
          if (h.group === 'sub') localStorage.host = h.name // the sub server that worked last time is tried first next time
          const run = ++serverRun
          stopDirect()
          setEmbed('about:blank')
          // dub servers check for the language first, anime ones look the episode up: say so, and drop the answer if
          // another server or episode was picked
          const pending = h.url(cur), asked = pending instanceof Promise
          if (asked) status(`${h.name}: ${h.wait || `looking for ${langName(pref('audio'))} audio`}…`)
          const url = await pending
          if (run !== serverRun) return
          if (url) {
            if (asked) status('')
            if (h.direct) return playDirect(url)
            video.hidden = true
            embed.hidden = false
            setEmbed(url)
            return
          }
          // not here (in this language): say so on the button, move on to the next server in the row; for a dub, else
          // the original audio
          b.disabled = true
          b.title = h.anime ? 'this episode isn\'t on the anime server' : `no ${langName(pref('audio'))} audio for this title`
          const next = usable.find(([x, xb]) => x.group === h.group && !xb.disabled)
          if (next) return next[1].onclick()
          if (h.group === 'sub') return status(`${h.name}: this episode wasn't found`)
          const orig = usable.find(([x]) => x.name === localStorage.host && x.group === 'sub') || usable.find(([x]) => x.group === 'sub')
          orig?.[1].onclick()
          status(`No ${langName(pref('audio'))} dub found for this title: playing the original audio`)
        }
        usable.push([h, b])
      }
      row.append(b)
    }
    bar.append(row)
  }
  // a dub language is chosen → the dub servers first; anime → the anime server; else (or nothing for this title) the
  // remembered sub server, then any sub server
  const pick = (dubWanted && usable.find(([h]) => h.group === 'dub')) || (cur.anime && usable.find(([h]) => h.anime)) ||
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
$('resetrecs').onclick = () => {
  if (!confirm('Forget your likes, "not for me"s and hidden suggestions? Your watch history stays.')) return
  localStorage.removeItem('feedback'); localStorage.removeItem('hiddenrecs')
  status('Recommendations reset')
}
// on unless turned off
for (const k of ['autonext', 'skipintro']) {
  $('pref-' + k).checked = localStorage['pref_' + k] !== '0'
  $('pref-' + k).onchange = e => { localStorage['pref_' + k] = e.target.checked ? '1' : '0' }
}
$('pref-hideposterless').checked = hidePosterless()
$('pref-hideposterless').onchange = e => {
  localStorage.pref_hideposterless = e.target.checked ? '1' : '0'
  if (!$('home').hidden) loadHome()
  else if (!$('results').hidden) doSearch()
}

function setSource (src) {
  if (src === 'embed') stopTorrent()
  $('tab-embed').classList.toggle('on', src === 'embed')
  $('tab-p2p').classList.toggle('on', src === 'p2p')
  $('servers').hidden = src !== 'embed'
  $('p2p').hidden = src !== 'p2p'
  embed.hidden = src !== 'embed'
  video.hidden = src !== 'p2p'
  if (src === 'embed') video.pause()
}
// the tab picked is remembered: the next episode opens on Streams or Torrent again
$('tab-embed').onclick = () => { localStorage.source = 'embed'; setSource('embed'); if (embed.src === 'about:blank') renderServers() }
$('tab-p2p').onclick = () => { localStorage.source = 'p2p'; setSource('p2p'); openTorrents() }
$('back').onclick = () => cur ? openTitle(cur.type, cur.imdb) : loadHome()
$('logo').onclick = loadHome

// ---------- Torrent ----------
// Like Hayase: the torrents for the episode are found (Torrentio, the Stremio index: public trackers and Nyaa, by
// IMDb id, CORS open), the best one starts by itself, and a file the player can't decode is skipped for the next.
// Engines: Electron's main process (WebTorrent), the Android app's libtorrent (TorrentStream.java, `screamTorrent`
// in its own page only). The iPhone app has none: no Torrent tab there.
const torrentWait = new Map()
let torrentId = 0
if (window.screamTorrent) screamTorrent.onmessage = e => {
  const m = JSON.parse(e.data), w = torrentWait.get(m.id)
  torrentWait.delete(m.id)
  if (m.error) w?.[1](new Error(m.error)); else w?.[0](m)
}
const android = (cmd, x) => new Promise((resolve, reject) => {
  const id = ++torrentId
  torrentWait.set(id, [resolve, reject])
  screamTorrent.postMessage(JSON.stringify({ id, cmd, ...x }))
})
const ios = window.webkit?.messageHandlers?.screamTorrent
const torrentEngine = window.scream?.stream
  ? { stream: (magnet, idx) => scream.stream(magnet, idx).then(r => r.url), stop: () => scream.stopTorrent() }
  : window.screamTorrent
    ? { stream: (magnet, idx) => android('stream', { magnet, idx }).then(r => r.url), stop: () => android('stop').catch(() => {}), stats: () => android('stats').then(r => r.stats) }
    : ios // the iPhone's player opens MP4 only (no MKV): only those are offered
      ? { stream: (magnet, idx) => ios.postMessage({ cmd: 'stream', magnet, idx }), stop: () => ios.postMessage({ cmd: 'stop' }).catch(() => {}), stats: () => ios.postMessage({ cmd: 'stats' }).then(JSON.parse), mp4Only: true }
      : null
$('tab-p2p').hidden = !torrentEngine
const showStats = s => { $('stats').textContent = s.peers == null ? '' : `${(s.progress * 100).toFixed(0)}% downloaded · ${(s.down / 1048576).toFixed(1)} MB/s · ${s.peers} peers` }
window.scream?.onStats(showStats)
let statsPoll, torrentLive = false // statsPoll: Android is asked; Electron's main process sends them
// leaving the player or the Torrent tab: the download stops and its files go
function stopTorrent () {
  if (!torrentLive) return
  torrentLive = false
  torrentRun++
  torrentEngine.stop()
  clearInterval(statsPoll)
  $('stats').textContent = ''
}

// Torrentio's answer for the episode, best first: what the player can decode (H.264 + AAC beats HEVC, AV1 and
// Dolby/DTS sound, which Chromium can't play), what streams (≤ 1080p, no remux) and what is well seeded.
// The release that last played well comes first: a season pack keeps going.
const NO_SOUND = /\b(e-?ac-?3|ac-?3|ddp?[ .]?[257][. ]?[01]|ddp|dd\+|dts(-hd)?|truehd|atmos)\b/i
// every magnet gets these too (Torrentio's own list for most torrents is empty). The HTTP one is for networks that
// block or slow UDP, which phones often are on; checked 2026-12-17: the others answered or are in Torrentio's lists
const TRACKERS = ['http://tracker.opentrackr.org:1337/announce', 'udp://tracker.opentrackr.org:1337/announce', 'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce', 'udp://open.demonii.com:1337/announce', 'udp://exodus.desync.com:6969/announce',
  'udp://open.tracker.cl:1337/announce', 'udp://tracker.qu.ax:6969/announce']
const torrentCache = new Map()
let lastRelease = ''
function parseTorrent (s) {
  const lines = s.title.split('\n'), meta = lines.find(l => l.includes('👤')) || ''
  return {
    hash: s.infoHash, idx: s.fileIdx ?? -1, release: lines[0], file: s.behaviorHints?.filename || lines[1] || lines[0],
    group: s.behaviorHints?.bingeGroup || '', quality: (s.name.split('\n')[1] || '').trim(),
    seeders: +(meta.match(/👤 (\d+)/)?.[1] || 0), size: meta.match(/💾 ([\d.]+ [KMGT]B)/)?.[1] || '', site: meta.match(/⚙️ (.+)/)?.[1] || '',
    trackers: (s.sources || []).filter(x => x.startsWith('tracker:')).map(x => x.slice(8)),
  }
}
function torrentScore (t) {
  const text = t.release + ' ' + t.file
  let v = Math.log2(1 + t.seeders) * 10
  if (/2160p|4k/i.test(t.quality)) v -= 40
  else if (/1080p/.test(t.quality)) v += 10
  else if (/720p/.test(t.quality)) v += 5
  if (/x\.?265|h\.?265|hevc|\bav1\b/i.test(text)) v -= 10
  if (/remux/i.test(text)) v -= 30
  if (NO_SOUND.test(text)) v -= 25
  if (/\baac\b|\bopus\b/i.test(text)) v += 10
  if (/rutracker/i.test(t.site) || /[а-яё]/i.test(text)) v -= 40 // Russian audio first
  if (lastRelease && t.group === lastRelease) v += 30
  return t.seeders ? v : v - 100
}
async function findTorrents (c) {
  const key = epKey()
  if (!torrentCache.has(key)) {
    const p = fetch(`https://torrentio.strem.fun/stream/${c.type === 'movie' ? 'movie' : 'series'}/${c.imdb}${c.s ? `:${c.s}:${c.e}` : ''}.json`)
      .then(r => { if (!r.ok) throw new Error(`Torrentio HTTP ${r.status}`); return r.json() })
      .then(j => (j.streams || []).filter(s => s.infoHash).map(parseTorrent)
        .filter(t => !torrentEngine.mp4Only || /\.(mp4|m4v|mov)$/i.test(t.file) || /\b(yts|yify)\b/i.test(t.release + ' ' + t.site)))
    torrentCache.set(key, p)
    p.catch(() => torrentCache.delete(key))
  }
  return (await torrentCache.get(key)).map(t => ({ ...t, score: torrentScore(t) })).sort((a, b) => b.score - a.score)
}

let torrentRun = 0
async function openTorrents () {
  const run = ++torrentRun, c = cur, list = $('tlist')
  list.textContent = 'Looking for torrents…'
  let found
  try { found = await findTorrents(c) } catch (e) { if (run === torrentRun) list.textContent = `Torrents: ${e.message}`; return }
  if (run !== torrentRun) return
  list.replaceChildren()
  if (!found.length) return void (list.textContent = `No ${torrentEngine.mp4Only ? 'MP4 ' : ''}torrents found for this one.`)
  for (const t of found.slice(0, 15)) {
    const b = document.createElement('button')
    b.className = 'torrent'
    b.innerHTML = '<b></b><span></span>'
    b.querySelector('b').textContent = t.file
    b.querySelector('span').textContent = [t.quality, t.size, `${t.seeders} seeders`, t.site, NO_SOUND.test(t.release + t.file) && 'sound may not play'].filter(Boolean).join(' · ')
    b.onclick = () => playTorrent(t, b)
    list.append(b)
  }
  list.firstChild.click()
}

async function playTorrent (t, b) {
  const run = ++torrentRun
  for (const x of $('tlist').children) x.classList.toggle('on', x === b)
  stopDirect()
  video.removeAttribute('src')
  status(`Connecting to peers for ${t.file}…`)
  torrentLive = true
  window.__name = t.file // names the subtitles you add
  const magnet = `magnet:?xt=urn:btih:${t.hash}&dn=${enc(t.release)}` + [...new Set([...t.trackers, ...TRACKERS])].map(x => '&tr=' + enc(x)).join('')
  try {
    const url = await torrentEngine.stream(magnet, t.idx)
    if (run !== torrentRun) { if (!torrentLive) torrentEngine.stop(); return } // you left while it was connecting
    video.src = url
    directOn = true // its progress counts: ✓, Auto Next, the saved spot
    offerResume(true)
    if (resumeAt && cur.resume) video.addEventListener('loadedmetadata', () => $('resume').onclick(), { once: true })
    video.play().catch(() => {})
    status(`Streaming ${t.file}`)
    clearInterval(statsPoll)
    if (torrentEngine.stats) statsPoll = setInterval(() => torrentEngine.stats().then(showStats).catch(() => {}), 1000)
    // a file Chromium can't decode: an error, no picture after a minute, or picture without sound after 10 s of
    // playing → the next one
    const started = Date.now(), check = setInterval(() => {
      if (run !== torrentRun) return clearInterval(check)
      const why = video.error ? 'the player can\'t open this file'
        : video.readyState < 2 && Date.now() - started > 60000 ? 'no picture after a minute'
          : video.currentTime > 10 && video.webkitVideoDecodedByteCount > 0 && video.webkitAudioDecodedByteCount === 0 ? 'no sound from this file' : ''
      if (why) { clearInterval(check); skipTorrent(b, why) } else if (video.currentTime > 10) { clearInterval(check); lastRelease = t.group } // it plays
    }, 1000)
  } catch (e) {
    if (run === torrentRun) skipTorrent(b, e.message)
  }
}
// grey this one out and start the next untried one
function skipTorrent (b, why) {
  b.disabled = true
  b.title = why
  const next = [...$('tlist').children].find(x => !x.disabled && x !== b)
  status(next ? `${why}: trying the next torrent` : `${why}; no other torrent left`)
  next?.click()
}

// a magnet of your own: played as it is, its progress not counted (it may be anything)
$('play').onclick = async () => {
  const run = ++torrentRun
  try {
    stopDirect() // a German HLS stream may still hold the video element
    torrentLive = true
    const url = await torrentEngine.stream($('magnet').value.trim(), -1)
    window.__name = decodeURIComponent(url.split('/').pop())
    if (run !== torrentRun) return
    video.src = url
    setSource('p2p')
    video.play().catch(() => {})
    status('Streaming your magnet')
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

// start where the address points (a reload, or Android bringing the page back after a crash), else home
{
  const [view, type, id, se, ep] = location.hash.slice(1).split('/')
  if (view === 'watch' && id) openTitle(type, id).then(ok => ok ? play({ s: +se || 0, e: +ep || 0, resume: true }) : loadHome())
  else if (view === 'mymedia') openMyMedia()
  else if (view === 'title' && id) openTitle(type, id).then(ok => ok || loadHome())
  else loadHome()
}
