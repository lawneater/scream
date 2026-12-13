// recommend.js on its own (plain node, no app): profile → ranking, reasons, turned-down titles, exclusions, diversity
const assert = require('assert')
const R = require('./recommend.js')

const t = (id, name, genres, extra = {}) => ({ id, type: 'movie', name, poster: 'p', genres, imdbRating: '7.0', releaseInfo: '2010', country: 'United States', ...extra })
const BB = t('bb', 'Breaking Bad', ['Crime', 'Drama'], { type: 'series', cast: ['Bryan Cranston', 'Aaron Paul'], writer: ['Vince Gilligan'], releaseInfo: '2008' })
const INCEPTION = t('inc', 'Inception', ['Action', 'Sci-Fi'], { director: ['Christopher Nolan'], cast: ['Leonardo DiCaprio'] })
const SAW = t('saw', 'Saw', ['Horror', 'Mystery'], { director: ['James Wan'] })

const SAUL = t('saul', 'Better Call Saul', ['Crime', 'Drama'], { type: 'series', writer: ['Vince Gilligan'], cast: ['Bob Odenkirk'], releaseInfo: '2015' })
const INTERSTELLAR = t('int', 'Interstellar', ['Adventure', 'Drama', 'Sci-Fi'], { director: ['Christopher Nolan'], imdbRating: '8.7' })
const ROMCOM = t('rom', 'Love Actually', ['Comedy', 'Romance'], { country: 'United Kingdom', releaseInfo: '2003' })
const CONJURING = t('con', 'The Conjuring', ['Horror', 'Mystery'], { director: ['James Wan'], imdbRating: '7.5' })
const SEOUL = t('kor', 'Parasite', ['Comedy', 'Drama', 'Thriller'], { country: 'South Korea', imdbRating: '8.5' })

const prof = R.profile([{ meta: BB, weight: 2 }, { meta: INCEPTION, weight: 1 }, { meta: SAW, weight: -1 }])
const ranked = R.rank([ROMCOM, CONJURING, SEOUL, INTERSTELLAR, SAUL, BB], prof, { exclude: new Set(['bb']) })
const ids = ranked.map(r => r.meta.id)
console.log(ranked.map(r => `${r.meta.name} ${r.score.toFixed(3)} — ${r.why}`).join('\n'))

assert(!ids.includes('bb'), 'watched title excluded')
assert.deepStrictEqual(ids.slice(0, 2).sort(), ['int', 'saul'], 'Saul (same writer, genres) and Interstellar (same director) lead')
assert(ids.indexOf('con') > ids.indexOf('rom'), 'the turned-down horror profile pushes The Conjuring under an unrelated comedy')
assert.strictEqual(ranked.find(r => r.meta.id === 'int').why, 'Directed by Christopher Nolan')
assert.strictEqual(ranked.find(r => r.meta.id === 'saul').why, 'Written by Vince Gilligan')
console.log('ok — profile ranking, reasons, turned-down titles, exclusions')

// diversity: five near-identical crime dramas and one sci-fi that scores a little lower → the sci-fi is not last
const crime = Array.from({ length: 5 }, (_, i) => t('c' + i, 'Crime ' + i, ['Crime', 'Drama'], { imdbRating: String(8 - i * 0.1) }))
const scifi = t('sf', 'Space', ['Sci-Fi'], { imdbRating: '7.0' })
const p2 = R.profile([{ meta: t('s1', 'Seed', ['Crime', 'Drama']), weight: 3 }, { meta: t('s2', 'Seed 2', ['Sci-Fi']), weight: 1 }])
const div = R.rank([...crime, scifi], p2).map(r => r.meta.id)
assert(div.indexOf('sf') <= 2, `sci-fi breaks up the crime run: ${div}`)
console.log('ok — diversity:', div.join(' '))

const sim = R.similar(BB, [ROMCOM, SAUL, INTERSTELLAR]).map(r => r.meta.id)
assert.strictEqual(sim[0], 'saul')
assert.deepStrictEqual(R.topGenres(prof, 2), ['Crime', 'Drama'])
assert.strictEqual(R.langOf(SEOUL), 'Korean')
console.log('ok — similar titles, top genres, language from country')

assert.deepStrictEqual(R.genresOf({ genres: ['Animation', 'Action'], country: 'Japan, United States' }), ['Animation', 'Action', 'Anime'])
assert.deepStrictEqual(R.genresOf({ genres: ['Animation'], country: 'United States, France, Japan' }), ['Animation'])
assert.deepStrictEqual(R.genresOf({ genres: ['Drama'], country: 'Japan' }), ['Drama'])
console.log('ok — Anime: animation from Japan')
