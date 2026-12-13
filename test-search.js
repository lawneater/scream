// search: best match first → type / genre / German filters → suggestions while typing → empty box (recent searches,
// genre browsing). Cinemeta mocked, throwaway profile, the player is never opened (no third-party embeds load).
const { _electron } = require('playwright')
const os = require('os'), path = require('path'), fs = require('fs')
const assert = require('assert')

const P = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' // a real 1px gif
const MOVIE = { id: 'tt1727824', type: 'movie', name: 'Sintel', poster: P, releaseInfo: '2010' }
const SHOW = { id: 'tt0903747', type: 'series', name: 'Breaking Bad', poster: P, releaseInfo: '2008–2013' }
const SAUL = { ...SHOW, id: 'tt3032476', name: 'Better Call Saul' }

;(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scream-test-'))
  const app = await _electron.launch({ args: [`--user-data-dir=${profile}`, '.'] })
  const page = await app.firstWindow()
  await app.evaluate(({ protocol, net }, { MOVIE, SHOW, SAUL }) => {
    protocol.handle('https', req => {
      const u = decodeURIComponent(req.url)
      const ok = json => new Response(JSON.stringify(json), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } })
      // German: VidSync lists a German track for the series only; Filmpalast (WebStreamr) has nothing
      if (u.includes('vidsync.pro/api/v9/datasheet/')) return ok({ audioTracks: (u.includes('/tv/') ? ['en', 'de'] : ['en']).map(language => ({ language })) })
      if (u.includes('webstreamr')) return ok({ streams: [] })
      if (!u.includes('cinemeta')) return net.fetch(req, { bypassCustomProtocolHandlers: true })
      let json
      if (u.includes('/meta/series/')) json = { meta: { ...SHOW, genres: ['Crime', 'Drama'], country: 'United States', moviedb_id: 1396, videos: [] } }
      else if (u.includes('/meta/movie/')) json = { meta: { ...MOVIE, genres: ['Animation'], country: 'Netherlands' } }
      else if (u.includes('search=')) json = { metas: u.includes('/movie/') ? [MOVIE, { ...MOVIE, id: 'tt0000002', name: 'Sintel 2' }] : [SHOW] }
      else if (u.includes('genre=Crime')) json = { metas: u.includes('/series/') ? [{ ...SHOW, genres: ['Crime'], country: 'United States' }, { ...SAUL, genres: ['Crime'], country: 'United States' }] : [] }
      else json = { metas: [u.includes('/series/') ? SHOW : MOVIE] }
      return ok(json)
    })
  }, { MOVIE, SHOW, SAUL })
  await page.reload()
  await page.waitForSelector('#home .row .card')

  const caps = () => page.$$eval('#results .cap', c => c.map(x => x.firstChild.textContent))
  const until = want => page.waitForFunction(w => JSON.stringify([...document.querySelectorAll('#results .cap')].map(x => x.firstChild.textContent)) === w, JSON.stringify(want))

  await page.fill('#q', 'breaking')
  await page.click('#search')
  await until(['Breaking Bad', 'Sintel', 'Sintel 2'])
  console.log('ok — search: best match first, then movies and series alternating')

  await page.click('#f-type button[data-type="movie"]')
  await until(['Sintel', 'Sintel 2'])
  await page.click('#f-type button[data-type="all"]')
  assert.strictEqual(await page.$('#f-lang'), null, 'language filter gone')
  await page.selectOption('#f-genre', 'Crime')
  await until(['Breaking Bad'])
  await page.selectOption('#f-genre', '')
  await page.click('#f-de')
  await until(['Breaking Bad'])
  assert.strictEqual(await page.getAttribute('#f-de', 'aria-pressed'), 'true')
  await page.selectOption('#f-genre', 'Animation')
  await page.waitForFunction(() => /^No German Animation titles/.test(document.getElementById('rhead').textContent))
  await page.click('#f-clear')
  await until(['Breaking Bad', 'Sintel', 'Sintel 2'])
  // answers are remembered on the device
  const seen = await page.evaluate(() => JSON.parse(localStorage.german))
  assert.deepStrictEqual(Object.fromEntries(Object.entries(seen).map(([k, v]) => [k, v[0]])), { tt0903747: true, tt1727824: false, tt0000002: false })
  console.log('ok — filters: type, genre, German (VidSync / Filmpalast lookup, remembered), nothing-left message, clear')

  await page.fill('#q', 'sin')
  await page.waitForFunction(() => !document.getElementById('suggest').hidden && document.querySelector('#suggest .opt mark')?.textContent === 'Sin')
  assert.deepStrictEqual(await page.$$eval('#suggest .opt .name', n => n.map(x => x.textContent)), ['Sintel', 'Sintel 2', 'Breaking Bad', 'Search for “sin”'])
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('#title h1')?.textContent === 'Sintel')
  console.log('ok — suggestions while typing, best match first; arrow + Enter opens the title')

  await page.fill('#q', 'br')
  await page.waitForFunction(() => document.querySelector('#suggest .opt .name')?.textContent === 'breaking')
  console.log('ok — matching recent search offered first')

  await page.fill('#q', '')
  await page.waitForSelector('#suggest:not([hidden]) .chip')
  assert(await page.$$eval('#suggest .opt .name', n => n.some(x => x.textContent === 'breaking')), 'recent search listed')
  await page.click('#suggest .opt:has-text("breaking") .x') // forget it
  await page.waitForFunction(() => ![...document.querySelectorAll('#suggest .opt .name')].some(x => x.textContent === 'breaking'))
  await page.click('#suggest .chip >> text="Crime"')
  await page.waitForFunction(() => document.getElementById('rhead').textContent === 'Popular Crime titles')
  assert.deepStrictEqual(await caps(), ['Breaking Bad', 'Better Call Saul'])
  await page.keyboard.press('Escape')
  console.log('ok — empty box: recent searches (removable), genre chips browse the catalogue')

  await app.close()
  fs.rmSync(profile, { recursive: true, force: true })
  console.log('all search tests passed')
})().catch(e => { console.error(e); process.exit(1) })
