// smoke: home rows → poster → title page → play → embed URL, host switch, search, TV episode (TMDB mocked, no key needed)
const { _electron } = require('playwright')

const MOVIE = { id: 496243, media_type: 'movie', title: 'Sintel', poster_path: '/p.jpg', release_date: '2010-06-16' }
const TV = { id: 1396, media_type: 'tv', name: 'Breaking Bad', poster_path: '/p.jpg', first_air_date: '2008-01-20' }

;(async () => {
  const app = await _electron.launch({ args: ['.'] })
  const page = await app.firstWindow()
  await page.route('**/api.themoviedb.org/**', route => {
    const u = route.request().url()
    let json
    if (u.includes('search/multi')) json = { results: [MOVIE, TV] }
    else if (/\/tv\/\d+\/season\//.test(u)) json = { episodes: [{ episode_number: 1, name: 'Pilot', air_date: '2008-01-20', runtime: 58, overview: 'x', still_path: '/s.jpg' }] }
    else if (/\/tv\/\d+/.test(u)) json = { imdb_id: 'tt0944946', name: 'Breaking Bad', first_air_date: '2008-01-20', seasons: [{ season_number: 1, name: 'Season 1', episode_count: 1 }], number_of_seasons: 1, vote_average: 9, genres: [], overview: '' }
    else if (/\/movie\/\d+/.test(u)) json = { imdb_id: 'tt1727824', title: 'Sintel', release_date: '2010-06-16', overview: 'o', vote_average: 7, genres: [{ name: 'Animation' }] }
    else json = { results: [MOVIE] } // rows
    route.fulfill({ json })
  })

  await page.fill('#tmdbkey', 'test')
  await page.click('#logo') // reload home now that a key is set
  await page.waitForSelector('#home .card img')
  console.log('ok — home rows rendered')

  await page.click('#home .card img')
  await page.waitForSelector('#title .play')
  await page.click('#title .play')
  await page.waitForFunction(() => document.getElementById('embed').src === 'https://vidsrc.to/embed/movie/tt1727824')
  console.log('ok — title → player, embed:', await page.$eval('#embed', e => e.src))

  await page.click('#servers button:nth-child(3)') // Vidsrc.me (TMDB-id based)
  await page.waitForFunction(() => document.getElementById('embed').src.includes('vidsrc.me/embed/movie?tmdb=496243'))
  console.log('ok — host switch:', await page.$eval('#embed', e => e.src))

  await page.click('#back')
  await page.fill('#q', 'sintel')
  await page.click('#search')
  await page.waitForSelector('#results .card:nth-child(2) img')
  console.log('ok — search results')

  await page.click('#results .card:nth-child(2) img') // TV
  await page.waitForSelector('#eps .ep')
  await page.click('#eps .ep')
  await page.waitForFunction(() => document.getElementById('embed').src === 'https://vidsrc.to/embed/tv/tt0944946/1/1')
  console.log('ok — TV episode → embed:', await page.$eval('#embed', e => e.src))

  await app.close()
})().catch(e => { console.error('FAIL:', e.message); process.exit(1) })