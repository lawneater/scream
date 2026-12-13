// Discover + Movies/Series pages + recommendations with feedback. Cinemeta mocked with a generated catalogue,
// throwaway profile, the player is never opened.
const { _electron } = require('playwright')
const os = require('os'), path = require('path'), fs = require('fs')
const assert = require('assert')

const P = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

;(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scream-test-'))
  const app = await _electron.launch({ args: [`--user-data-dir=${profile}`, '.'] })
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  // a generated catalogue: 120 titles per type, three pages of 50 (the last one 20), every list derived from it
  await app.evaluate(({ protocol, net }, P) => {
    const G = ['Action', 'Comedy', 'Crime', 'Drama', 'Horror', 'Sci-Fi', 'Romance', 'Thriller']
    const C = ['United States', 'South Korea', 'France', 'Japan']
    const all = {}
    for (const type of ['movie', 'series']) {
      all[type] = Array.from({ length: 120 }, (_, i) => ({
        id: `${type[0]}${i}`, type, name: `${type === 'movie' ? 'Film' : 'Show'} ${i}`, poster: P, background: P,
        genres: [G[i % 8], G[(i * 3 + 1) % 8]], country: C[i % 4], imdbRating: String(5 + (i % 40) / 10),
        releaseInfo: String(2026 - (i % 6)), released: '2020-01-01T00:00:00.000Z', runtime: `${70 + (i % 60)} min`,
        director: [`Director ${i % 7}`], cast: [`Actor ${i % 11}`, `Actor ${(i + 3) % 11}`], popularity: 120 - i,
      }))
    }
    protocol.handle('https', req => {
      const u = decodeURIComponent(req.url)
      if (u.includes('webstreamr')) { // German: a Filmpalast stream for every 3rd title
        const i = +u.match(/\/stream\/\w+\/[ms](\d+)/)[1]
        return new Response(JSON.stringify({ streams: i % 3 ? [] : [{ name: 'WebStreamrMBG\n🇩🇪', url: 'https://stream.test/a.m3u8' }] }), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } })
      }
      if (u.includes('baby-beamup')) { // the Netflix lists: 20 of each type, Kids 10 more (the same 2 overlap)
        const type = u.includes('/series/') ? 'series' : 'movie', kids = u.includes('/nfk')
        return new Response(JSON.stringify({ metas: all[type].slice(kids ? 18 : 0, kids ? 30 : 20) }), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } })
      }
      if (!u.includes('cinemeta')) return net.fetch(req, { bypassCustomProtocolHandlers: true })
      const type = u.includes('/series/') ? 'series' : 'movie'
      let json
      const m = u.match(/\/meta\/\w+\/(\w+)\.json/)
      if (m) json = { meta: { ...all[type].find(x => x.id === m[1]), videos: [] } }
      else {
        const skip = +(u.match(/skip=(\d+)/)?.[1] || 0), genre = u.match(/genre=([^&.]+)/)?.[1]
        let list = all[type]
        if (u.includes('/year/')) list = list.filter(x => x.releaseInfo === genre)
        else if (genre) list = list.filter(x => x.genres.includes(genre))
        if (u.includes('/imdbRating')) list = [...list].sort((a, b) => b.imdbRating - a.imdbRating)
        if (u.includes('search=')) list = list.slice(0, 5)
        json = { metas: list.slice(skip, skip + 50) }
      }
      return new Response(JSON.stringify(json), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } })
    })
  }, P)
  await page.reload()
  await page.waitForSelector('#home .row .card')

  // no history: Discover still has a hero (trending) and the general rows, no personal ones
  await page.click('#tabs button[data-tab="discover"]')
  await page.waitForSelector('#discover .hero .dots button')
  await page.waitForFunction(() => document.querySelectorAll('#discover .row').length >= 5)
  const rows0 = await page.$$eval('#discover .row h2', h => h.map(x => x.firstChild.textContent))
  assert(rows0.includes('Trending Now') && rows0.includes('New Releases') && rows0.includes('Critically Acclaimed'), rows0.join())
  assert(!rows0.some(r => r.startsWith('Top Picks') || r.startsWith('Because')), 'nothing personal without a history')
  assert.strictEqual(await page.getAttribute('#tabs button.on', 'data-tab'), 'discover')
  await page.click('#discover .moods .chip >> text="Mind-bending"')
  await page.waitForSelector('#discover .moodgrid .card')
  console.log('ok — Discover without history: hero carousel, rows', rows0.length, ', mood grid')

  // scroll the list to its end (the page loads on as you scroll), then return the count
  const total = async () => {
    for (let i = 0; i < 12 && !(await page.textContent('#bnote')).startsWith('That') && !(await page.textContent('#bnote')).startsWith('Nothing'); i++) {
      await page.mouse.wheel(0, 30000); await page.waitForTimeout(300)
    }
    return page.textContent('#bcount')
  }
  // Movies page: count, server genre, our German + rating, year catalogue, endless scroll to the end
  await page.click('#tabs button[data-tab="movie"]')
  await page.waitForFunction(() => parseInt(document.getElementById('bcount').textContent) >= 50)
  await page.selectOption('#b-genre', 'Crime')
  assert.strictEqual(await total(), '30 movies') // 120 / 8 * 2 genres
  assert(await page.$$eval('#bcards .card', c => c.length) === 30)
  await page.click('#b-clear')
  await page.waitForSelector('#b-clear', { state: 'hidden' })
  await page.click('#b-de')
  assert.strictEqual(await total(), '40 movies') // every 3rd
  const german = await page.$$eval('#bcards .cap', c => c.map(x => +x.firstChild.textContent.split(' ')[1]))
  assert(german.every((n, j) => n === j * 3), 'German = every 3rd, in catalogue order: ' + german)
  await page.click('#b-clear')
  await page.waitForSelector('#b-clear', { state: 'hidden' })
  await page.selectOption('#b-rating', '8')
  assert.strictEqual(await total(), '30 movies') // rating 8.0–8.9: 10 in 40
  await page.click('#b-clear')
  await page.selectOption('#b-year', '2025')
  assert.strictEqual(await total(), '20 movies')
  await page.click('#b-clear')
  await page.click('#b-sort button[data-sort="new"]')
  await page.waitForFunction(() => document.querySelector('#bcards .cap span')?.textContent === '2026')
  await page.click('#b-sort button[data-sort="top"]')
  await page.waitForFunction(() => parseInt(document.getElementById('bcount').textContent) >= 50)
  assert.strictEqual(await total(), '120 movies')
  assert.strictEqual(await page.textContent('#bnote'), 'That’s everything.')
  console.log('ok — Movies page: genre (server), German + rating (here), year, newest, endless scroll to the end')

  await page.click('#tabs button[data-tab="series"]')
  await page.waitForFunction(() => document.getElementById('btitle').textContent === 'Series' && document.querySelector('#bcards .cap')?.firstChild.textContent.startsWith('Show'))
  console.log('ok — Series page')

  // Netflix tab: both lists merged without repeats; type, tag and German filters; the box searches tags too
  await page.click('#tabs button[data-tab="netflix"]')
  await page.waitForFunction(() => document.getElementById('ncount').textContent === '60 titles')
  await page.click('#n-type button[data-type="series"]')
  assert.strictEqual(await page.textContent('#ncount'), '30 of 60')
  await page.fill('#n-q', 'kdrama') // series from South Korea (country index 1), all scripted in the mock
  const kd = await page.$$eval('#ncards .cap', c => c.map(x => x.firstChild.textContent))
  assert(kd.length && kd.every(n => n.startsWith('Show') && +n.split(' ')[1] % 4 === 1), 'kdrama: ' + kd)
  await page.click('#n-clear')
  assert.strictEqual(await page.textContent('#ncount'), '60 titles')
  await page.selectOption('#n-genre', 'Crime')
  assert(await page.$$eval('#ncards .card', c => c.length) > 0)
  const crime = await page.$$eval('#ncards .cap', c => c.map(x => +x.firstChild.textContent.split(' ')[1]))
  await page.click('#n-de') // the Crime titles were checked before (Movies page) or now
  await page.waitForFunction(() => !document.getElementById('nnote').textContent.startsWith('Checking'))
  const de = await page.$$eval('#ncards .cap', c => c.map(x => +x.firstChild.textContent.split(' ')[1]))
  assert.deepStrictEqual(de, crime.filter(i => i % 3 === 0), 'German Crime: ' + de)
  await page.click('#n-clear')
  await page.click('#ncards .card')
  await page.waitForSelector('#title .thumbs')
  console.log('ok — Netflix tab: merged lists, type, tag search (kdrama), genre + German, opens a title')

  // a history → Top Picks + Because you watched; a like and a dismiss change them
  await page.evaluate(() => {
    localStorage.history = JSON.stringify([{ id: 'm2', type: 'movie', name: 'Film 2 (2024)', poster: 'x', s: 0, e: 0 }])
    localStorage.watched = JSON.stringify(['m2:0:0'])
  })
  await page.click('#tabs button[data-tab="discover"]')
  await page.waitForFunction(() => [...document.querySelectorAll('#discover .row h2')].some(h => h.firstChild.textContent === 'Top Picks for You'))
  const picksRow = () => page.$$eval('#discover .row', rs => {
    const r = rs.find(x => x.querySelector('h2').firstChild.textContent === 'Top Picks for You')
    return [...r.querySelectorAll('.card')].map(c => [c.dataset.id, c.querySelector('.why')?.textContent || ''])
  })
  const picks = await picksRow()
  assert(!picks.some(([id]) => id === 'm2'), 'the watched title is not suggested')
  assert(picks.every(([, why]) => why), 'every pick has a reason')
  assert(await page.$('#discover .row h2 >> text="Because you watched Film 2"'))
  console.log('ok — Top Picks (with reasons) and Because you watched:', picks.slice(0, 3).map(p => p.join(' — ')).join(' | '))

  const first = picks[0][0]
  await page.hover(`#discover .row .card[data-id="${first}"]`)
  await page.click(`#discover .row .card[data-id="${first}"] .remove`)
  await page.waitForFunction(id => !document.querySelector(`#discover .card[data-id="${id}"]`), first)
  await page.click('#tabs button[data-tab="home"]')
  await page.waitForFunction(() => [...document.querySelectorAll('#home .row h2')].some(h => h.firstChild.textContent === 'Recommended for You'))
  assert(!(await page.$(`#home .card[data-id="${first}"]`)), 'dismissed pick stays gone')
  console.log('ok — dismissing a pick hides it everywhere')

  // 👍 on a title: it becomes a seed, so titles sharing its director rise
  await page.click('#tabs button[data-tab="movie"]')
  await page.waitForSelector('#bcards .card[data-id="m5"]')
  await page.click('#bcards .card[data-id="m5"]')
  await page.waitForSelector('#title .thumbs')
  await page.click('#title .thumb:not(.down)')
  assert.strictEqual(await page.getAttribute('#title .thumb:not(.down)', 'aria-pressed'), 'true')
  await page.click('#tabs button[data-tab="discover"]')
  await page.waitForFunction(() => [...document.querySelectorAll('#discover .row h2')].some(h => h.firstChild.textContent === 'Top Picks for You'))
  const after = await picksRow()
  assert(!after.some(([id]) => id === 'm5'), 'a liked title is not suggested back')
  assert(after.slice(0, 10).some(([, why]) => /Director 5|Actor|Because you watched Film 5/.test(why)), 'the like shows in the reasons: ' + after.slice(0, 10).map(a => a[1]))
  console.log('ok — a like feeds the picks:', after.slice(0, 3).map(p => p.join(' — ')).join(' | '))

  assert.deepStrictEqual(errors, [], 'no page errors')
  await app.close()
  fs.rmSync(profile, { recursive: true, force: true })
  console.log('all discover tests passed')
})().catch(e => { console.error(e); process.exit(1) })
