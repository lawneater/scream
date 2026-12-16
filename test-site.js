// smoke: home rows → title → play → next/prev (across a season break) → continue watching → host memory → search. Cinemeta mocked.
const { _electron } = require('playwright')
const os = require('os'), path = require('path'), fs = require('fs')
const assert = require('assert')

const BG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' // a real 1px gif
const P = BG // posters must load: titles whose poster fails are hidden by default
const MOVIE = { id: 'tt1727824', type: 'movie', name: 'Sintel', poster: P, releaseInfo: '2010', moviedb_id: 45745 }
const SHOW = { id: 'tt0903747', type: 'series', name: 'Breaking Bad', poster: P, releaseInfo: '2008–2013', moviedb_id: 1396 }
const ep = (season, episode, name) => ({ season, episode, name, released: '2008-01-20T00:00:00.000Z', thumbnail: P, overview: name })
const VIDEOS = [ep(0, 1, 'Special'), ep(1, 1, 'Pilot'), ep(1, 2, 'Cat in the Bag'),
  { ...ep(2, 1, 'Seven Thirty-Seven'), thumbnail: 'https://v3-cinemeta.strem.io/still-404.jpg' }, // still the server doesn't have
  { ...ep(2, 2, 'Unaired'), released: '2999-01-01T00:00:00.000Z' }]

;(async () => {
  // throwaway profile: the test must never touch your real watch history
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scream-test-'))
  // launch on that profile with Cinemeta mocked; called again later to check what survives a restart
  async function start () {
    const app = await _electron.launch({ args: [`--user-data-dir=${profile}`, '.'] })
    const page = await app.firstWindow()
    // mock at Electron's network layer: Playwright's page.route fakes come back as status 0 to a file:// page
    await app.evaluate(({ protocol, net }, { MOVIE, SHOW, VIDEOS, BG }) => {
      protocol.handle('https', req => {
        const u = decodeURIComponent(req.url)
        // WebStreamr: a German HLS stream for Breaking Bad S1E1, nothing for anything else
        if (u.includes('baby-beamup.club')) {
          const streams = u.includes('tt0903747:1:1.json') ? [{ name: 'WebStreamrMBG\n🇩🇪\n720p', url: 'https://stream.test/hls/master.m3u8?t=1' }] : []
          return new Response(JSON.stringify({ streams }), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } })
        }
        // VidSync's audio tracks: German + English for Breaking Bad, English only for Sintel
        if (u.includes('vidsync.pro/api/v9/datasheet/')) {
          const audioTracks = (u.includes('/tv/') ? ['en', 'de'] : ['en']).map(language => ({ language }))
          return new Response(JSON.stringify({ audioTracks }), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } })
        }
        if (!u.includes('v3-cinemeta.strem.io')) return net.fetch(req, { bypassCustomProtocolHandlers: true })
        if (u.includes('-404.jpg')) return new Response('', { status: 404 })
        let json
        if (u.includes('/meta/series/')) json = { meta: { ...SHOW, description: 'chemistry', genres: ['Crime'], country: 'United States', imdbRating: '9.5', background: BG, videos: VIDEOS } }
        else if (u.includes('/meta/movie/')) json = { meta: { ...MOVIE, description: 'dragon', genres: ['Animation'], country: 'Netherlands' } }
        else if (u.includes('search=')) json = { metas: u.includes('/movie/') ? [MOVIE, { ...MOVIE, id: 'tt0000002', name: 'Sintel 2' }, { ...MOVIE, id: 'tt0000003', name: 'No Cover', poster: 'https://v3-cinemeta.strem.io/poster-404.jpg' }] : [SHOW] }
        else if (u.includes('genre=Crime')) json = { metas: [SHOW, { ...SHOW, id: 'tt0000003', name: 'Better Call Saul' }] }
        else json = { metas: [u.includes('/series/') ? SHOW : MOVIE] }
        return new Response(JSON.stringify(json), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } })
      })
    }, { MOVIE, SHOW, VIDEOS, BG })
    await page.reload()
    return { app, page }
  }
  let { app, page } = await start()
  const ptitle = () => page.textContent('#ptitle')
  const src = async () => { await page.waitForFunction(() => document.getElementById('embed').src !== 'about:blank'); return page.$eval('#embed', e => e.src) }

  await page.waitForSelector('#home .row .card')
  assert.strictEqual(await page.$$eval('#home .row h2', h => h.map(x => x.firstChild.textContent)).then(t => t[0]), 'Popular Movies')
  console.log('ok — home rows:', (await page.$$('#home .row')).length)

  await page.click('#home .row:nth-child(2) .card') // Popular Series
  await page.waitForSelector('#eps .ep')
  assert.strictEqual(await page.$$eval('#title .seasons button', o => o.length), 2, 'specials dropped')
  await page.click('#title .seasons button[data-season="2"]')
  await page.waitForFunction(bg => { const i = document.querySelector('#eps .ep img'); return i && i.src === bg && i.naturalWidth > 0 }, BG)
  console.log('ok — missing still (404) falls back to the show backdrop')
  await page.click('#title .seasons button[data-season="1"]')
  const server = name => page.click(`#servers >> text="${name}"`)
  const prefs = async (audio, subs) => { await page.click('#settingsbtn'); await page.selectOption('#pref-audio', audio); await page.selectOption('#pref-subs', subs); await page.click('#settings .primary') }

  await page.click('#eps .ep:nth-child(2)') // S01E02 — fresh profile: native audio, English subs → first SUB server
  // fresh profile: native audio, English subs → Vidrift first, with our settings in its #hash
  await page.waitForFunction(() => document.getElementById('embed').src === 'https://embed.vidrift.net/embed2/play?k=1396-1-2#type=tv&id=1396&season=1&episode=2&autonext=0&autoskip=1&hide=episodes&sub=en')
  // Vidrift's own messages: progress (as it posts it), then "can't play" → greyed, on to the next server, which is remembered
  const postV = data => page.evaluate(d => dispatchEvent(new MessageEvent('message', { data: d, source: document.getElementById('embed').contentWindow })), data)
  await postV({ type: 'vidrift:progress', tmdbId: '1396', mediaType: 'tv', season: 1, episode: 2, anilist: null, currentTime: 300, duration: 2900 })
  assert.deepStrictEqual(JSON.parse(await page.evaluate(() => localStorage.progress))['tt0903747:1:2'], [300, 2900])
  await postV({ type: 'vidrift:wont-play' })
  await page.waitForFunction(() => document.getElementById('embed').src === 'https://vidstuck.cc/embed/tv/1396/1/2')
  assert(await page.$eval('#servers button', b => b.textContent === 'Vidrift' && b.disabled), 'Vidrift greyed out')
  await page.evaluate(() => localStorage.removeItem('progress'))
  assert.match(await ptitle(), /S01E02 · Cat in the Bag/)
  assert.deepStrictEqual(await page.$$eval('#servers .srow', r => r.map(x => x.textContent)), ['Original audioVidriftVidStuckVidsrcVidSync'], 'no Dubbed row on Original audio')
  assert.strictEqual(await page.$$eval('#pref-audio option', o => o.length), 15, 'audio: Native + 14 dubbed languages')
  assert.strictEqual(await page.$$eval('#pref-subs option', o => o.length), 33, 'subtitles: Off + all 32 languages')
  console.log('ok — episode plays on Vidrift (our settings in its hash, its progress counted); it can\'t play → VidStuck:', await src())

  await page.click('#next')
  await page.waitForFunction(() => document.getElementById('embed').src.endsWith('/tv/1396/2/1'))
  assert(await page.$eval('#next', b => b.disabled), 'no next: S02E02 has not aired')
  await page.click('#prev'); await page.click('#prev')
  assert.match(await ptitle(), /S01E01/)
  assert(await page.$eval('#prev', b => b.disabled), 'no prev before S01E01')
  console.log('ok — next/prev across seasons, unaired skipped')

  // progress, as the embeds post it (VidStuck's message shape); nothing was marked watched by opening episodes
  const post = data => page.evaluate(d => dispatchEvent(new MessageEvent('message', { data: d, source: document.getElementById('embed').contentWindow })), data)
  const vs = (season, episode, currentTime, duration = 2900) => post({ type: 'VIDEO_PROGRESS', payload: { currentTime, duration, tmdbId: '1396', media_type: 'tv', season, episode } })
  const store = k => page.evaluate(k => JSON.parse(localStorage[k] || 'null'), k)
  assert.deepStrictEqual(await store('watched'), [], 'opening episodes marks nothing')
  await vs(1, 1, 600)
  assert.deepStrictEqual(await store('progress'), { 'tt0903747:1:1': [600, 2900] })
  await vs(1, 1, 2700) // 93 %
  assert.deepStrictEqual(await store('watched'), ['tt0903747:1:1'])
  assert.strictEqual(await page.textContent('#status'), 'S01E01 watched')
  assert(await page.$eval('#next', b => b.classList.contains('primary')), 'Next stands out once it is watched')
  assert.deepStrictEqual((await store('history'))[0].e, 2, 'Continue moves on to S01E02')
  await vs(1, 2, 5) // the embed went on to the next episode by itself: the player follows
  assert.match(await ptitle(), /S01E02/)
  assert(!(await page.$eval('#prev', b => b.disabled)) && !(await page.$eval('#next', b => b.disabled)))
  await page.click('#next')
  await page.waitForFunction(() => document.getElementById('embed').src.endsWith('/tv/1396/2/1'))
  await vs(1, 2, 6) // the old page, still unloading: ignored
  assert.match(await ptitle(), /S02E01/)
  await vs(2, 1, 1200)
  assert.deepStrictEqual((await store('progress'))['tt0903747:2:1'], [1200, 2900])
  await post({ type: 'VIDEO_PROGRESS', payload: { currentTime: 2800, duration: 2900, tmdbId: '999', season: 2, episode: 1 } }) // another title's page
  assert.deepStrictEqual(await store('watched'), ['tt0903747:1:1'])
  await page.click('#prev'); await page.click('#prev')
  assert.match(await ptitle(), /S01E01/)
  console.log('ok — watched at 90 % of real progress, Continue moves on, the player follows the embed, stale pages ignored')

  // the season's episodes beside the player, the playing one marked; the address names the episode
  assert(!(await page.$eval('#pside', e => e.hidden)), 'episode list beside the player')
  assert.strictEqual(await page.$eval('#peps .ep.playing b', b => b.firstChild.textContent), '1. Pilot')
  assert.strictEqual(await page.evaluate(() => location.hash), '#watch/series/tt0903747/1/1')
  // Auto Next: 6 s before the end a countdown; Cancel holds it for this episode
  await vs(1, 1, 2896)
  await page.waitForSelector('#upnext:not([hidden])')
  assert.strictEqual(await page.textContent('#upnext b'), 'S01E02 · Cat in the Bag')
  await page.click('#upnext .cancel')
  await vs(1, 1, 2898)
  assert(await page.$eval('#upnext', e => e.hidden), 'cancelled: not again for this episode')
  await page.click('#peps .ep:nth-child(2)') // an episode from the list beside the player
  assert.match(await ptitle(), /S01E02/)
  await page.waitForFunction(() => document.getElementById('embed').src.endsWith('/tv/1396/1/2'))
  await vs(1, 2, 2896) // no Cancel: the countdown runs out and the next episode plays
  await page.waitForFunction(() => /S02E01/.test(document.getElementById('ptitle').textContent), null, { timeout: 12000 })
  await page.waitForFunction(() => document.getElementById('embed').src.endsWith('/tv/1396/2/1'))
  await page.click('#prev'); await page.click('#prev')
  assert.match(await ptitle(), /S01E01/)
  console.log('ok — episode list beside the player, address per episode, Auto Next (cancel, then counting down to the next)')

  await server('VidSync') // remembered as the SUB server
  await prefs('de', 'de') // German: Filmpalast first, its direct stream in our own video element, the iframe hidden
  assert.deepStrictEqual(await page.$$eval('#servers .srow', r => r.map(x => x.textContent)), ['Original audioVidriftVidStuckVidsrcVidSync', 'DubbedFilmpalastVidSyncVidStuck'])
  await page.waitForFunction(() => !document.getElementById('video').hidden && document.getElementById('embed').hidden)
  await page.click('#servers .srow:nth-child(2) >> text="VidSync"') // the DUB row's VidSync: back to the iframe
  assert.strictEqual(await src(), 'https://vidsync.pro/embed/tv/1396/1/1?aegis=bypass&dubLang=German&subtitle=German')
  assert(await page.$eval('#video', v => v.hidden && v.paused), 'the direct stream stops')
  await page.click('#servers .srow:nth-child(2) >> text="VidStuck"') // the DUB row's VidStuck
  assert.strictEqual(await src(), 'https://vidstuck.cc/embed/tv/1396/1/1?dubLang=de&dubType=1')
  await prefs('en', 'off')
  assert.strictEqual(await src(), 'https://vidsync.pro/embed/tv/1396/1/1?aegis=bypass&dubLang=English')
  await prefs('native', 'de') // back to the remembered SUB server
  assert.strictEqual(await src(), 'https://vidsync.pro/embed/tv/1396/1/1?aegis=bypass&subtitle=German')
  await server('Vidsrc')
  assert.strictEqual(await src(), 'https://vidsrc.me/embed/tv/tt0903747/1/1?ds_lang=de')
  console.log('ok — language preferences: dub (Filmpalast German stream, VidSync, VidStuck), native → remembered SUB server')

  await page.click('#back')
  await page.waitForSelector('#eps .ep.seen')
  assert.strictEqual(await page.$$eval('#eps .ep.seen', e => e.length), 2, 'S01E01 + S01E02, played to 90 %')
  assert.match(await page.textContent('#title .play'), /Continue S01E01/)
  assert(await page.$eval('#eps .ep:nth-child(1)', e => e.classList.contains('now')), 'the resume point is marked')
  await page.click('#title .seasons button[data-season="2"]')
  assert.strictEqual(await page.$eval('#eps .ep .bar', b => b.style.getPropertyValue('--p')), '41.4%', 'S02E01 shows how far it got')
  await page.click('#title .seasons button[data-season="1"]')
  await page.click('#logo')
  await page.waitForSelector('#home .row .card')
  assert.strictEqual(await page.textContent('#home .row h2'), 'Continue Watching')
  await page.click('#home .row:first-child .card')
  await page.waitForFunction(() => document.getElementById('embed').src === 'https://vidsrc.me/embed/tv/tt0903747/1/1?ds_lang=de')
  assert.match(await src(), /ds_lang=de/, 'the remembered sub server keeps the new language')
  console.log('ok — continue watching resumes S01E01 on the remembered server:', await src())

  await page.fill('#q', 'breaking')
  await page.click('#search')
  await page.waitForSelector('#results .card:nth-child(3)')
  await page.waitForFunction(() => document.querySelectorAll('#results .card').length === 3) // the cover-less one drops out
  assert.deepStrictEqual(await page.$$eval('#results .cap', c => c.map(x => x.firstChild.textContent)), ['Breaking Bad', 'Sintel', 'Sintel 2'])
  console.log('ok — search: best match first, then movies and series alternate, titles without a poster hidden')
  await page.click('#settingsbtn'); await page.click('#pref-hideposterless'); await page.click('#settings .primary')
  await page.waitForSelector('#results .card .ph')
  assert.strictEqual(await page.textContent('#results .card .ph'), 'No Cover', 'setting off → title tile instead')
  await page.click('#settingsbtn'); await page.click('#pref-hideposterless'); await page.click('#settings .primary')
  await page.waitForFunction(() => document.querySelectorAll('#results .card').length === 3)
  console.log('ok — "Hide titles without a poster" setting switches between hidden and a title tile')

  await page.click('#results .card:nth-child(2)') // Sintel
  await page.waitForSelector('#title .play')
  await page.click('#title .play')
  assert(await page.$eval('#next', b => b.hidden), 'no prev/next for movies')
  await server('VidSync')
  assert.strictEqual(await src(), 'https://vidsync.pro/embed/movie/45745?aegis=bypass&subtitle=German')
  await prefs('de', 'de') // no German anywhere for this one: every dub server greys out, the original audio plays
  await page.waitForFunction(() => document.getElementById('status').textContent === 'No German dub found for this title: playing the original audio')
  assert.strictEqual(await src(), 'https://vidsync.pro/embed/movie/45745?aegis=bypass&subtitle=German')
  assert.deepStrictEqual(await page.$$eval('#servers .srow:nth-child(2) button', b => b.map(x => x.disabled)), [true, true, true], 'dub servers marked empty')
  await prefs('en', 'off') // English is in VidSync's list → its dub server plays it
  assert.strictEqual(await src(), 'https://vidsync.pro/embed/movie/45745?aegis=bypass&dubLang=English')
  await prefs('native', 'de')
  await server('Vidsrc')
  await src()
  // Vidsrc's message shape: at half nothing, at 95 % the movie is watched
  const vsrc = t => post({ type: 'PLAYER_EVENT', data: { player_info: { imdb: 'tt1727824', tmdb: null, mediaType: 'movie' }, player_status: 'playing', player_progress: t, player_duration: 888 } })
  await vsrc(444)
  assert(!(await store('watched')).includes('tt1727824:0:0'))
  await vsrc(850)
  assert((await store('watched')).includes('tt1727824:0:0'), 'movie watched at 95 %')
  console.log('ok — movie plays on every server:', await src())

  // close and reopen the app on the same profile: what was watched is still there, with no network sync
  await app.close();
  ({ app, page } = await start())
  await page.waitForSelector('#home .row .card')
  assert.deepStrictEqual((await page.$$eval('#home .row h2', h => h.map(x => x.firstChild.textContent))).slice(0, 2), ['Continue Watching', 'Watched Movies'])
  assert(await page.$eval('#home .row:nth-child(2) .card', c => c.classList.contains('seen')), 'watched badge on the movie')
  // Recommended: the watched show's genre (Crime) → its top titles, minus the ones already watched
  assert.strictEqual(await page.$eval('#home .row:nth-child(3) h2', h => h.firstChild.textContent), 'Recommended for You')
  assert.deepStrictEqual(await page.$$eval('#home .row:nth-child(3) .cap', c => c.map(x => x.firstChild.textContent)), ['Better Call Saul'])
  assert(await page.$eval('#home .row:nth-child(4) .card', c => c.classList.contains('seen')), 'badge in catalogue rows too')
  await page.click('#home .row:nth-child(2) .card')
  await page.waitForSelector('#title .play')
  assert.strictEqual(await page.textContent('#title .play'), '▶ Watch again')
  console.log('ok — after a restart: Watched Movies + Recommended rows, ✓ badges, "Watch again"')

  // My media: everything played, in progress (with the saved spot) and finished
  await page.evaluate(() => {
    const h = JSON.parse(localStorage.history), bb = h.find(x => x.id === 'tt0903747')
    Object.assign(bb, { s: 1, e: 2 })
    localStorage.history = JSON.stringify(h)
    localStorage.progress = JSON.stringify({ 'tt0903747:1:2': [754, 2900] })
    localStorage.host = 'Vidrift' // one embed per episode: quick frame swaps trip Playwright's frame tracking
  })
  await page.click('#tabs [data-tab="mymedia"]')
  assert.deepStrictEqual(await page.$$eval('#mymedia .row h2', h => h.map(x => x.firstChild.textContent)), ['In progress', 'Finished'])
  assert.deepStrictEqual(await page.$$eval('#mymedia .cap', c => c.map(x => x.textContent)), ['Breaking BadS01E02 · 12:34', 'Sintel✓ Watched'])
  // its Continue goes straight to the saved spot on Vidrift, once the player has loaded
  await page.evaluate(() => { window.__got = []; window.toVidrift = t => __got.push(t) })
  await page.click('#mymedia .card[data-id="tt0903747"]')
  await page.waitForFunction(() => __got[0] === 754 && document.getElementById('resume').hidden)
  // the episode opened any other way: "Continue from 12:34" under the player, on a tap
  await page.evaluate(() => { __got.length = 0; play({ s: 1, e: 2 }) })
  assert.strictEqual(await page.textContent('#resume:not([hidden])'), '↻ Continue from 12:34')
  await page.evaluate(() => dispatchEvent(new MessageEvent('message', { data: { type: 'vidrift:progress', currentTime: 20, duration: 2900 }, source: document.getElementById('embed').contentWindow })))
  assert.deepStrictEqual(JSON.parse(await page.evaluate(() => localStorage.progress))['tt0903747:1:2'], [754, 2900], 'starting over keeps the saved spot while it is offered')
  await page.click('#resume')
  assert.deepStrictEqual(await page.evaluate(() => __got), [754])
  assert(await page.$eval('#resume', b => b.hidden))
  await page.click('#logo')
  console.log('ok — My media (in progress with the saved spot, finished), Continue resumes Vidrift, "Continue from" on a tap')

  await page.click('#logo')
  await page.waitForSelector('#home .row .card .remove')
  await page.hover('#home .row:nth-child(2) .card')
  await page.click('#home .row:nth-child(2) .card .remove') // Watched Movies: Sintel's ×
  assert.deepStrictEqual((await page.$$eval('#home .row h2', h => h.map(x => x.firstChild.textContent))).slice(0, 2), ['Continue Watching', 'Recommended for You'], 'Watched Movies row gone')
  assert(!(await page.$eval('#home .row:nth-child(2) .card', c => c.classList.contains('seen'))), 'its ✓ is gone too')
  assert.match(await page.textContent('#status'), /^Removed Sintel/)
  await page.waitForSelector('#status.fade', { state: 'attached', timeout: 7000 }) // the message fades on its own
  page.once('dialog', d => d.accept())
  await page.click('#settingsbtn'); await page.click('#clearhistory'); await page.click('#settings .primary')
  await page.waitForFunction(() => document.querySelector('#home .row h2')?.textContent === 'Popular Movies')
  assert.deepStrictEqual(JSON.parse(await page.evaluate(() => localStorage.history)), [], 'history cleared')
  console.log('ok — remove one title from history, then clear it all')

  // a reload (Android restarts a crashed page the same way) comes back to the episode in the address
  await page.evaluate(() => { location.hash = '#watch/series/tt0903747/1/2' })
  await page.reload()
  await page.waitForFunction(() => !document.getElementById('player').hidden && /S01E02/.test(document.getElementById('ptitle').textContent), null, { timeout: 20000 })
  console.log('ok — a reload comes back to the episode in the address')

  await app.close()
  fs.rmSync(profile, { recursive: true, force: true })
})().catch(e => { console.error(e); process.exit(1) })
