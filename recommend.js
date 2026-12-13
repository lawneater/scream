// Recommendations, all on the device: a taste profile from what you watched, liked and turned down, matched against
// catalogue entries (Cinemeta catalogue metas carry genres, cast, director, writer, country, year, rating, popularity).
//
//   profile   every seed title adds its features (genres, director, lead cast, writer, language, decade, type), weighted
//             by how recent it is (0.88^rank), how much of it you watched (episodes) and your thumbs (👍 ×1.8);
//             titles you turned down build a separate negative profile
//   score     cosine similarity to the profile (directors and writers count more than a genre), minus similarity to
//             the negative profile, plus a little quality (IMDb rating, popularity) so ties go to the better title
//   diversify maximal marginal relevance: each next pick is penalised for sharing genres with the picks before it, so
//             one genre doesn't fill the row
//   why       the feature that contributed most becomes the reason shown on the card
//
// Pure functions, no DOM and no network: renderer.js fetches, this ranks. Loaded as a script (window.Recommend) and by
// node for test-recommend.js.
;(function (root) {
  const COUNTRY_LANG = {
    'United States': 'English', 'United Kingdom': 'English', Canada: 'English', Australia: 'English', Ireland: 'English',
    'New Zealand': 'English', 'South Africa': 'English', Nigeria: 'English', 'South Korea': 'Korean', Japan: 'Japanese',
    China: 'Chinese', 'Hong Kong': 'Chinese', Taiwan: 'Chinese', India: 'Hindi', France: 'French', Belgium: 'French',
    Germany: 'German', Austria: 'German', Switzerland: 'German', 'West Germany': 'German', Spain: 'Spanish', Mexico: 'Spanish',
    Argentina: 'Spanish', Colombia: 'Spanish', Chile: 'Spanish', Peru: 'Spanish', Italy: 'Italian', Turkey: 'Turkish',
    'Türkiye': 'Turkish', Brazil: 'Portuguese', Portugal: 'Portuguese', Russia: 'Russian', 'Soviet Union': 'Russian',
    Ukraine: 'Ukrainian', Poland: 'Polish', Sweden: 'Swedish', Denmark: 'Danish', Norway: 'Norwegian', Finland: 'Finnish',
    Iceland: 'Icelandic', Netherlands: 'Dutch', Greece: 'Greek', 'Czech Republic': 'Czech', Czechia: 'Czech', Hungary: 'Hungarian',
    Romania: 'Romanian', Thailand: 'Thai', Vietnam: 'Vietnamese', Indonesia: 'Indonesian', Philippines: 'Filipino',
    Malaysia: 'Malay', Iran: 'Persian', Israel: 'Hebrew', Egypt: 'Arabic', 'Saudi Arabia': 'Arabic', Lebanon: 'Arabic',
    'United Arab Emirates': 'Arabic', Pakistan: 'Urdu', Bangladesh: 'Bengali',
  }
  // the language of a title = its first production country's (Cinemeta has no language field); unknown → Other
  const langOf = m => { const c = String(m?.country || '').split(',')[0].trim(); return c ? COUNTRY_LANG[c] || 'Other' : '' }
  // Cinemeta has neither Anime nor K-Drama: animation whose first country is Japan counts as anime (co-productions like
  // The Grinch don't), a scripted series whose first country is South Korea as a K-drama
  const UNSCRIPTED = ['Animation', 'Documentary', 'Reality-TV', 'Talk-Show', 'Game-Show']
  const genresOf = m => {
    const g = m?.genres || m?.genre || [], l = langOf(m)
    if (g.includes('Animation') && l === 'Japanese' && !g.includes('Anime')) return [...g, 'Anime']
    if (g.length && l === 'Korean' && m.type === 'series' && !g.some(x => UNSCRIPTED.includes(x) || x === 'K-Drama')) return [...g, 'K-Drama']
    return g
  }
  const yearOf = m => parseInt(String(m?.releaseInfo || m?.year || '').slice(0, 4), 10) || 0
  const ratingOf = m => parseFloat(m?.imdbRating) || 0
  const list = v => Array.isArray(v) ? v : v ? String(v).split(',').map(s => s.trim()).filter(Boolean) : []

  // how much one shared feature of each kind says about taste
  const KIND = { g: 1, d: 2.2, w: 1.2, c: 1.1, l: 0.9, y: 0.4, t: 0.5 }

  // a title's features with their weights (before KIND)
  function features (m) {
    const f = new Map()
    const add = (k, w) => f.set(k, (f.get(k) || 0) + w)
    const g = genresOf(m)
    for (const x of g) add('g:' + x, 1 / Math.sqrt(g.length)) // a title with 4 genres says less about each one
    list(m.director).slice(0, 2).forEach(x => add('d:' + x, 1))
    list(m.writer).slice(0, 2).forEach(x => add('w:' + x, 1))
    list(m.cast).slice(0, 4).forEach((x, i) => add('c:' + x, i < 2 ? 1 : 0.6))
    const l = langOf(m); if (l && l !== 'Other') add('l:' + l, 1)
    const y = yearOf(m); if (y) add('y:' + Math.floor(y / 10) * 10, 1)
    if (m.type) add('t:' + m.type, 1)
    return f
  }

  // seeds: [{ meta, weight }] — positive weights build the taste, negative ones the "not for me" profile
  function profile (seeds) {
    const pos = new Map(), neg = new Map(), names = new Map()
    for (const { meta, weight } of seeds) {
      if (!meta || !weight) continue
      const into = weight > 0 ? pos : neg
      for (const [k, v] of features(meta)) {
        const w = Math.abs(weight) * v * KIND[k[0]]
        into.set(k, (into.get(k) || 0) + w)
        if (weight > 0) { // remember which seed gave a feature most, for "because you watched"
          const best = names.get(k)
          if (!best || best.w < w) names.set(k, { w, name: (meta.name || '').replace(/ \(\d{4}\)$/, '') })
        }
      }
    }
    return { pos, neg, names, posNorm: norm(pos), negNorm: norm(neg) }
  }
  const norm = m => Math.sqrt([...m.values()].reduce((s, v) => s + v * v, 0)) || 1

  // cosine similarity of a title against one side of the profile, with the feature that contributed most
  function similarity (m, side, sideNorm) {
    const f = features(m)
    let dot = 0, own = 0, top = null, topV = 0
    for (const [k, v] of f) {
      const kv = v * KIND[k[0]]
      own += kv * kv
      const c = (side.get(k) || 0) * kv
      dot += c
      // the reason: anything but the type, and a language only when it isn't English (that says nothing)
      if (c > topV && k[0] !== 't' && k !== 'l:English') { topV = c; top = k }
    }
    return { sim: dot / (sideNorm * (Math.sqrt(own) || 1)), top }
  }

  function quality (m) {
    const r = ratingOf(m), pop = m.popularities?.moviedb ?? m.popularity ?? 0
    return Math.min(1, Math.max(0, (r - 5) / 4)) * 0.7 + Math.min(1, Math.log10(1 + pop) / 3) * 0.3
  }

  // the reason shown on a card, from the strongest shared feature
  function why (top, names) {
    if (!top) return ''
    const [kind, ...rest] = top.split(':'), v = rest.join(':')
    switch (kind) {
      case 'd': return `Directed by ${v}`
      case 'w': return `Written by ${v}`
      case 'c': return `With ${v}`
      case 'g': return names.get(top) ? `Because you watched ${names.get(top).name}` : `Because you like ${v}`
      case 'l': return `More in ${v}`
      case 'y': return `More from the ${v}s`
      default: return ''
    }
  }

  // genre overlap of two titles (Jaccard), for diversity
  function genreSim (a, b) {
    const x = new Set(genresOf(a)), y = genresOf(b)
    if (!x.size || !y.length) return 0
    const inter = y.filter(g => x.has(g)).length
    return inter / (x.size + y.length - inter)
  }

  // greedy maximal marginal relevance: score − λ·(most similar already picked)
  function diversify (scored, n, lambda = 0.35) {
    const left = [...scored], out = [], scale = Math.abs(scored[0]?.score) || 1
    while (out.length < n && left.length) {
      let bi = 0, bv = -Infinity
      for (let i = 0; i < left.length; i++) {
        // against the last 6 picks only: a row may come back to a genre after a while
        const pen = out.length ? Math.max(...out.slice(-6).map(o => genreSim(o.meta, left[i].meta))) : 0
        const v = left[i].score - lambda * pen * scale
        if (v > bv) { bv = v; bi = i }
      }
      out.push(left.splice(bi, 1)[0])
    }
    return out
  }

  // rank candidates for a profile. exclude: Set of ids (watched, turned down, hidden). Returns [{ meta, score, why }]
  function rank (candidates, prof, { exclude = new Set(), n = 40 } = {}) {
    const seen = new Set()
    const scored = []
    for (const m of candidates) {
      if (!m?.id || !m.poster || exclude.has(m.id) || seen.has(m.id)) continue
      seen.add(m.id)
      const p = similarity(m, prof.pos, prof.posNorm)
      const q = prof.neg.size ? similarity(m, prof.neg, prof.negNorm).sim : 0
      const score = 0.78 * p.sim - 0.45 * q + 0.22 * quality(m)
      scored.push({ meta: m, score, why: why(p.top, prof.names) })
    }
    scored.sort((a, b) => b.score - a.score)
    return diversify(scored.slice(0, n * 3), n)
  }

  // titles like one seed (for "Because you watched X"): its own profile, no diversity, quality as tie-break
  function similar (seed, candidates, { exclude = new Set(), n = 20 } = {}) {
    const prof = profile([{ meta: seed, weight: 1 }])
    return candidates
      .filter(m => m?.id && m.poster && m.id !== seed.id && !exclude.has(m.id))
      .filter((m, i, a) => a.findIndex(x => x.id === m.id) === i)
      .map(m => ({ meta: m, score: similarity(m, prof.pos, prof.posNorm).sim * 0.85 + quality(m) * 0.15 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, n)
  }

  // the profile's strongest genres, per type: what to fetch candidates for
  function topGenres (prof, n = 5) {
    return [...prof.pos].filter(([k]) => k.startsWith('g:')).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k]) => k.slice(2))
  }

  const api = { COUNTRY_LANG, langOf, genresOf, yearOf, ratingOf, features, profile, rank, similar, topGenres, diversify, quality }
  if (typeof module === 'object' && module.exports) module.exports = api
  else root.Recommend = api
})(typeof window !== 'undefined' ? window : globalThis)
