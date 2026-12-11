// subtitle ad filter: ad cues dropped, real cues kept with blank lines between them. Run: node test-subs.js
const assert = require('assert')
const src = require('fs').readFileSync(__dirname + '/renderer.js', 'utf8')
const { stripAds } = new Function(src.match(/const AD_LINE[\s\S]*?\n}\n/)[0] + 'return { stripAds }')()

const srt = [
  '1', '00:00:01,000 --> 00:00:03,000', 'Support us and become VIP member', 'to remove all ads from www.OpenSubtitles.org', '',
  '2', '00:00:04,000 --> 00:00:06,000', 'Hello there.', '',
  '3', '00:00:07,000 --> 00:00:09,000', 'www.example.com', '',
  '4', '00:00:10,000 --> 00:00:12,000', 'Two lines', 'of dialogue.', ''
].join('\r\n')

const out = stripAds(srt)
assert(!/VIP|OpenSubtitles|example\.com/.test(out), 'ad cues dropped')
assert.strictEqual(out.trim(), '2\n00:00:04,000 --> 00:00:06,000\nHello there.\n\n4\n00:00:10,000 --> 00:00:12,000\nTwo lines\nof dialogue.')
assert.strictEqual(stripAds('WEBVTT\n\n00:01.000 --> 00:02.000\nHi'), 'WEBVTT\n\n00:01.000 --> 00:02.000\nHi', 'clean VTT untouched')
console.log('ok — subtitle ad filter')
