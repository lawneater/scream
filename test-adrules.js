// ad-rules.json: blocks the popunder tags seen on the embed hosts, spares the players' own scripts. Run: node test-adrules.js
const assert = require('assert')
const rules = require('./ad-rules.json').map(r => new RegExp(r.trigger['url-filter'], 'i'))
const blocked = u => rules.some(r => r.test(u))

for (const u of [
  'https://acscdn.com/script/aclib.js',
  'https://tagivi.com/1/9f1c268d58f04723465fe5c884b4cea2',
  'https://createlouisville.org/14/ca0843f2a5e7d293c826930890ccf5f5',
  'https://96uey9opqeyi8.9veh1n9iv2yzyuof18vjkoj.cfd/kFEJcHfFfTN8r8tK29tK/VvMrO',
  'https://9i4oy.n5eni8hqrzv99cv3zm5xw2cpq.rest/kzx3qh7hUeeePrMQTp87Z6fk/VvMrO'
]) assert(blocked(u), 'should block ' + u)

for (const u of [
  'https://vidsrc.sh/assets/adcheck.js?v=1795647930',
  'https://stellarconductornexus.com/embed/iframe_player/assets/player.js?v=1797023150',
  'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js',
  'https://2vcdn.skin/player/jw8/vast.js?v=32',
  'https://streamsrcs.2embed.cc/w3jmjkqu5vam',
  'https://2vcdn.skin/cdn-cgi/challenge-platform/h/b/scripts/jsd/9bc446e81c12/main.js'
]) assert(!blocked(u), 'should allow ' + u)

// WebKit's content-blocker regex subset: no alternation, no {n}, no \d, no negated classes
for (const r of rules) assert(!/\||\{|\\d|\[\^/.test(r.source), 'WebKit cannot compile ' + r.source)
console.log('ok — ad rules')
