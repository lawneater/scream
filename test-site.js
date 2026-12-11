// smoke: search renders the poster grid, a click builds the embed URL (TMDB mocked, no key needed)
const { _electron } = require('playwright')

;(async () => {
  const app = await _electron.launch({ args: ['.'] })
  const page = await app.firstWindow()
  await page.route('**/api.themoviedb.org/**', route => route.fulfill({
    json: route.request().url().includes('/search/movie')
      ? { results: [{ id: 496243, title: 'Sintel', poster_path: '/p.jpg', release_date: '2010-06-16' }] }
      : { imdb_id: 'tt1727824', title: 'Sintel', release_date: '2010-06-16' }
  }))
  await page.fill('#tmdbkey', 'test')
  await page.fill('#q', 'sintel')
  await page.click('#search')
  await page.waitForSelector('#grid img')
  await page.click('#grid img')
  await page.waitForFunction(() => document.getElementById('embed').src === 'https://vidsrc.xyz/embed/movie/tt1727824')
  console.log('ok — grid rendered, embed:', await page.$eval('#embed', e => e.src))
  await app.close()
})().catch(e => { console.error('FAIL:', e.message); process.exit(1) })