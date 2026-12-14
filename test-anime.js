// anime servers: IMDb → AniList via ARM (split seasons walked by AniList's episode counts, long runners counted
// straight through) → reanime's episode lookup (native fetch) → flixcloud link with autoplay, intro skip, resume, dub.
// Cinemeta, ARM, AniList and reanime mocked; throwaway profile; the flixcloud pages themselves load for real.
const { _electron } = require('playwright')
const os = require('os'), path = require('path'), fs = require('fs')
const assert = require('assert')

const P = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const ep = (season, episode) => ({ season, episode, name: `Ep ${episode}`, released: '2015-01-01T00:00:00.000Z', thumbnail: P })
// season 3 = two AniList entries (12 + 10 episodes), like Attack on Titan
const AOT = { id: 'tt2560140', type: 'series', name: 'Attack on Titan', poster: P, moviedb_id: 1429, genres: ['Animation', 'Action'], country: 'Japan',
  videos: [ep(1, 1), ep(1, 2), ...Array.from({ length: 22 }, (_, i) => ep(3, i + 1))] }
// no seasons on ARM: episodes count straight through (One Piece)
const OP = { id: 'tt0388629', type: 'series', name: 'One Piece', poster: P, moviedb_id: 37854, genres: ['Animation'], country: 'Japan',
  videos: [ep(1, 1), ep(1, 2), ep(2, 1), ep(2, 2)] }
const SHOW = { id: 'tt0903747', type: 'series', name: 'Breaking Bad', poster: P, moviedb_id: 1396, genres: ['Crime'], videos: [ep(1, 1)] }
const ARM = {
  tt2560140: [{ anilist: 16498, myanimelist: 16498, media: 'TV', 'thetvdb-season': 1 }, { anilist: 18397, myanimelist: 18397, media: 'OVA', 'thetvdb-season': 0 },
    { anilist: 99147, myanimelist: 35760, media: 'TV', 'thetvdb-season': 3 }, { anilist: 104578, myanimelist: 38524, media: 'TV', 'thetvdb-season': 3 }],
  tt0388629: [{ anilist: 21, myanimelist: 21, media: 'TV', 'thetvdb-season': null }],
}

;(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scream-test-'))
  const app = await _electron.launch({ args: [`--user-data-dir=${profile}`, '.'] })
  const page = await app.firstWindow()
  await app.evaluate(({ protocol, net, ipcMain }, { AOT, OP, SHOW, ARM }) => {
    const ok = json => new Response(JSON.stringify(json), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } })
    protocol.handle('https', async req => {
      const u = decodeURIComponent(req.url)
      if (u.includes('arm.haglund.dev')) return ok(ARM[u.match(/id=(tt\d+)/)[1]] || [])
      if (u.includes('graphql.anilist.co')) { const { variables } = await req.json(); return ok({ data: { Media: { episodes: { 99147: 12 }[variables.id] || 0 } } }) }
      if (!u.includes('v3-cinemeta.strem.io')) return net.fetch(req, { bypassCustomProtocolHandlers: true })
      const all = [AOT, OP, SHOW]
      const m = u.match(/\/meta\/\w+\/(tt\d+)\.json/)
      return ok(m ? { meta: all.find(x => x.id === m[1]) } : { metas: all })
    })
    // reanime's lookup goes through the main process: one server pair per episode, a dub only for One Piece,
    // nothing for AoT S1E2
    globalThis.asked = []
    ipcMain.removeHandler('fetch-sub')
    ipcMain.handle('fetch-sub', (_, url) => {
      asked.push(url.replace('https://reanime.cz/api/flix/', ''))
      const [, al, n] = url.match(/flix\/(\d+)\/(\d+)/)
      if (al === '16498' && n === '2') return JSON.stringify({ success: true, servers: [] })
      const link = v => `https://flixcloud.cc/e/x${al}e${n}?v=${v}`
      const servers = [{ serverName: 'HD-1', dataLink: link(1), dataType: 'sub' }, { serverName: 'HD-2', dataLink: link(2), dataType: 'sub' }]
      if (al === '21') servers.push({ serverName: 'HD-2', dataLink: link(2), dataType: 'dub' })
      return JSON.stringify({ success: true, servers })
    })
  }, { AOT, OP, SHOW, ARM })
  await page.reload()
  await page.waitForSelector('#home .row .card')

  const src = () => page.waitForFunction(() => !document.getElementById('embed').src.startsWith('about:') && document.getElementById('embed').src).then(h => h.jsonValue())
  const go = (id, s, e) => page.evaluate(([id, s, e]) => openTitle('series', id).then(ok => ok && play({ s, e })), [id, s, e])
  const asked = () => app.evaluate(() => asked.splice(0))
  const rows = () => page.$$eval('#servers .srow', r => r.map(x => x.textContent))

  await go('tt2560140', 3, 13)
  assert.strictEqual(await src(), 'https://flixcloud.cc/e/x104578e1?v=2&autoPlay=true&skI=true&skO=true')
  assert.deepStrictEqual(await asked(), ['104578/1?mal=38524'], 'S3E13 = the second AniList entry of season 3, episode 1')
  assert.deepStrictEqual(await rows(), ['Original audioAnimeAnime 2VidriftVidStuckVidsrcVidSync'])
  await go('tt2560140', 3, 12)
  assert.strictEqual(await src(), 'https://flixcloud.cc/e/x99147e12?v=2&autoPlay=true&skI=true&skO=true')
  console.log('ok — split season: S3E12 → first entry ep 12, S3E13 → second entry ep 1; the anime server plays first')

  await go('tt2560140', 1, 2) // reanime has nothing: both anime servers grey out, the next server plays
  assert.strictEqual(await src(), 'https://embed.vidrift.net/embed2/play?k=1429-1-2#type=tv&id=1429&season=1&episode=2&autonext=0&autoskip=1&hide=episodes&sub=en')
  assert.deepStrictEqual(await page.$$eval('#servers button', b => b.slice(0, 2).map(x => x.disabled)), [true, true])
  console.log('ok — an episode reanime lacks: anime servers greyed, Vidrift plays')

  await go('tt0388629', 2, 2) // One Piece: 4th episode in the list
  await src()
  assert.deepStrictEqual((await asked()).at(-1), '21/4?mal=21')
  // flixcloud's bare progress message → saved; the next load resumes there
  await page.waitForTimeout(3100) // bare messages in the first 3 s may be the last page's
  await page.evaluate(() => dispatchEvent(new MessageEvent('message', { data: { currentTime: 300, duration: 1420 }, source: document.getElementById('embed').contentWindow })))
  assert.deepStrictEqual(JSON.parse(await page.evaluate(() => localStorage.progress))['tt0388629:2:2'], [300, 1420])
  await page.evaluate(() => { localStorage.pref_skipintro = '0'; localStorage.pref_audio = 'en'; renderServers() })
  assert.deepStrictEqual(await rows(), ['Original audioAnimeAnime 2VidriftVidStuckVidsrcVidSync', 'DubbedAnimeVidSyncVidStuck'])
  await page.waitForFunction(() => embed.src.includes('a=1'))
  assert.strictEqual(await page.$eval('#embed', e => e.src), 'https://flixcloud.cc/e/x21e4?v=2&autoPlay=true&skI=false&skO=false&start_at=300&a=1')
  console.log('ok — long runner counted straight through, progress from flixcloud, resume (start_at), intro skip off, English dub')

  await go('tt0903747', 1, 1)
  await src()
  assert(!(await rows()).join().includes('Anime'), 'no anime servers for other titles')
  console.log('ok — not anime: no anime servers')
  await app.close()
  console.log('all anime tests passed')
})().catch(e => { console.error(e); process.exit(1) })
