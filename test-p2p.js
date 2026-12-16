// the Torrent tab: Torrentio's list ranked (playable codecs, seeders, ≤ 1080p, no Russian audio first), the best started,
// a torrent that finds no peers or a file the player can't open skipped for the next, the tab remembered for the next
// episode with the same release first, and the download stopped on leaving. Cinemeta and Torrentio mocked; the
// engine replaced by a fake (test-torrent.js tests the Android one, test-engine.js WebTorrent).
const { _electron } = require('playwright')
const os = require('os'), path = require('path'), fs = require('fs')
const assert = require('assert')

const P = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
const ep = (season, episode) => ({ season, episode, name: `Ep ${episode}`, released: '2008-01-01T00:00:00.000Z', thumbnail: P })
const SHOW = { id: 'tt0903747', type: 'series', name: 'Breaking Bad', poster: P, moviedb_id: 1396, genres: ['Crime'], videos: [ep(1, 1), ep(1, 2)] }
const t = (name, title, hash, fileIdx, group) => ({ name: 'Torrentio\n' + name, title, infoHash: hash, fileIdx, behaviorHints: { bingeGroup: group, filename: title.split('\n')[1] } })
const TORRENTIO = {
  'tt0903747:1:1': [
    t('4k', 'BB.S01.2160p.REMUX.TrueHD\nBB.S01E01.2160p.mkv\n👤 900 💾 40 GB ⚙️ ThePirateBay', 'a1', 0, 'g4k'),
    t('1080p', 'BB.S01.1080p.x264.DDP5.1\nBB.S01E01.1080p.DDP.mkv\n👤 300 💾 3 GB ⚙️ 1337x', 'b1', 0, 'gddp'),
    t('1080p', 'BB.S01.1080p.x264.AAC-GRP\nBB.S01E01.1080p.AAC.mkv\n👤 200 💾 2 GB ⚙️ ThePirateBay', 'c1', 3, 'gaac'),
    t('720p', 'BB.S01E01.720p.x264.AAC\nBB.S01E01.720p.mp4\n👤 150 💾 700 MB ⚙️ YTS', 'd1', 0, 'g720'),
    t('1080p', 'Во все тяжкие S01 1080p\nBB.S01E01.rus.mkv\n👤 500 💾 3 GB ⚙️ Rutracker', 'e1', 0, 'grus'),
    t('1080p', 'Dead.S01E01.1080p\nDead.mkv\n👤 0 💾 2 GB ⚙️ ThePirateBay', 'f1', 0, 'gdead'),
  ],
  'tt0903747:1:2': [
    t('720p', 'BB.S01E02.720p.x264.AAC\nBB.S01E02.720p.mp4\n👤 400 💾 700 MB ⚙️ YTS', 'd2', 0, 'g720'),
    t('1080p', 'BB.S01.1080p.x264.AAC-GRP\nBB.S01E02.1080p.AAC.mkv\n👤 200 💾 2 GB ⚙️ ThePirateBay', 'c1', 4, 'gaac'),
  ],
}

;(async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'scream-test-'))
  const app = await _electron.launch({ args: [`--user-data-dir=${profile}`, '.'] })
  const page = await app.firstWindow()
  await app.evaluate(({ protocol, net }, { SHOW, TORRENTIO }) => {
    const ok = json => new Response(JSON.stringify(json), { headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } })
    protocol.handle('https', req => {
      const u = decodeURIComponent(req.url)
      const tio = u.match(/torrentio\.strem\.fun\/stream\/series\/(.+)\.json/)
      if (tio) return ok({ streams: TORRENTIO[tio[1]] || [] })
      if (u.startsWith('https://stream.test/')) return new Response('not a video', { status: 404 })
      if (u.includes('embed.')) return new Response('<p>embed</p>', { headers: { 'content-type': 'text/html' } })
      if (!u.includes('v3-cinemeta.strem.io')) return net.fetch(req, { bypassCustomProtocolHandlers: true })
      return ok(u.includes('/meta/') ? { meta: SHOW } : { metas: [SHOW] })
    })
  }, { SHOW, TORRENTIO })
  await page.reload()
  await page.waitForSelector('#home .row .card')
  // the fake engine: the AAC release finds no peers, the others give a URL the player can't open
  await page.evaluate(() => {
    window.calls = []
    torrentEngine.stream = async (magnet, idx) => {
      const hash = magnet.match(/btih:(\w+)/)[1]
      calls.push(`${hash}/${idx}`)
      if (hash === 'c1' && idx === 3) throw new Error('no peers sent the torrent\'s details')
      return `https://stream.test/${hash}.mkv`
    }
    torrentEngine.stop = () => calls.push('stop')
  })

  await page.evaluate(() => openTitle('series', 'tt0903747').then(ok => ok && play({ s: 1, e: 1 })))
  await page.click('#tab-p2p')
  await page.waitForSelector('#tlist .torrent')
  const order = await page.$$eval('#tlist .torrent b', b => b.map(x => x.textContent))
  assert.deepStrictEqual(order.slice(0, 3), ['BB.S01E01.1080p.AAC.mkv', 'BB.S01E01.720p.mp4', 'BB.S01E01.1080p.DDP.mkv'], 'playable and well seeded first')
  assert.deepStrictEqual(order.slice(-3), ['BB.S01E01.rus.mkv', 'BB.S01E01.2160p.mkv', 'Dead.mkv'], 'Russian audio, 4K remux and no seeders last')
  assert.match(await page.textContent('#tlist .torrent:nth-child(3) span'), /sound may not play/)
  // the best finds no peers → the 720p one, which the player can't open → the next
  await page.waitForFunction(() => calls.length >= 3, null, { timeout: 15000 })
  assert.deepStrictEqual(await page.evaluate(() => calls.slice(0, 3)), ['c1/3', 'd1/0', 'b1/0'], 'each file asked for by its index in the pack')
  assert.deepStrictEqual(await page.$$eval('#tlist .torrent:disabled', b => b.map(x => x.title)), ['no peers sent the torrent\'s details', 'the player can\'t open this file'])
  console.log('ok — Torrentio list ranked, the best started, a dead torrent and an unplayable file skipped')

  // Next: still on Torrent, and the release of the last one that played comes first (a season pack keeps going)
  await page.evaluate(() => { lastRelease = 'gaac' }) // as if the AAC release had played (no real video here)
  await page.evaluate(() => { calls.length = 0; torrentEngine.stream = async (magnet, idx) => { calls.push(`${magnet.match(/btih:(\w+)/)[1]}/${idx}`); return new Promise(() => {}) } })
  await page.click('#next')
  await page.waitForFunction(() => calls.some(c => c !== 'stop'))
  assert.deepStrictEqual(await page.evaluate(() => calls.filter(c => c !== 'stop')), ['c1/4'], 'same release first, its next file')
  assert(!(await page.$eval('#p2p', e => e.hidden)), 'Torrent tab remembered')
  console.log('ok — Next stays on Torrent, the same release first')

  // leaving the player stops the download
  await page.evaluate(() => { calls.length = 0; show('home') })
  assert.deepStrictEqual(await page.evaluate(() => calls), ['stop'])
  console.log('ok — leaving the player stops the torrent')
  await app.close()
  console.log('all torrent tab tests passed')
})().catch(e => { console.error(e); process.exit(1) })
