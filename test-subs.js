// subtitle ad filter: ad cues dropped, real cues kept with blank lines between them. Run: node test-subs.js
const assert = require('assert')
const { stripAds, patchSubtitleDownloads } = require('./subfilter.js')

const srt = [
  '1', '00:00:01,000 --> 00:00:03,000', 'Support us and become VIP member', 'to remove all ads from www.OpenSubtitles.org', '',
  '2', '00:00:04,000 --> 00:00:06,000', 'Hello there.', '',
  '3', '00:00:07,000 --> 00:00:09,000', 'www.example.com', '',
  '4', '00:00:10,000 --> 00:00:12,000', 'Two lines', 'of dialogue.', ''
].join('\r\n')

const out = stripAds(srt)
assert(!/VIP|OpenSubtitles|example\.com/.test(out), 'ad cues dropped')
assert.strictEqual(out.trim(), '2\n00:00:04,000 --> 00:00:06,000\nHello there.\n\n4\n00:00:10,000 --> 00:00:12,000\nTwo lines\nof dialogue.')
// the vidsrc player's OpenSubtitles files (English and German) open with these ads
const vtt = 'WEBVTT\n\n1\n00:00:06.000 --> 00:00:12.074\nWatch Online Movies and Series for FREE\nwww.osdb.link/lm\n\n2\n00:01:52.840 --> 00:01:55.308\n- Der Drilling ist komplett.'
assert.strictEqual(stripAds(vtt), 'WEBVTT\n\n2\n00:01:52.840 --> 00:01:55.308\n- Der Drilling ist komplett.')
assert.strictEqual(stripAds('1\n00:00:01,000 --> 00:00:02,000\nCheck osdb.link/xyz now'), '', 'domain inside a line')
assert.strictEqual(stripAds('1\n00:00:01,000 --> 00:00:02,000\nI need a link to the net. Over.'), '1\n00:00:01,000 --> 00:00:02,000\nI need a link to the net. Over.', 'ordinary dialogue stays')
assert.strictEqual(stripAds('WEBVTT\n\n00:01.000 --> 00:02.000\nHi'), 'WEBVTT\n\n00:01.000 --> 00:02.000\nHi', 'clean VTT untouched')
console.log('ok — subtitle ad filter')

// the copy injected into embed players: filters what their fetch / XMLHttpRequest downloads
global.window = globalThis
class XMLHttpRequest { constructor (t) { this.t = t } }
for (const p of ['responseText', 'response']) Object.defineProperty(XMLHttpRequest.prototype, p, { get () { return this.t }, configurable: true })
global.XMLHttpRequest = XMLHttpRequest
const thumbs = 'WEBVTT\n\n00:00:00 --> 00:00:30\nhttps://cdn.example.com/img1.jpg#xywh=0,0,160,67'
const video = 'WEBVTT\n\n1\n00:00:01,000 --> 00:00:02,000\nwww.example.com' // stands in for a video chunk whose bytes happen to match
global.fetch = async u => u.includes('segment')
  ? new Response(video, { headers: { 'content-type': 'video/mp2t' } }) // a segment whose random token contains "srt"
  : new Response(u.includes('thumb') ? thumbs : srt, { headers: { 'content-type': 'text/vtt' } })
patchSubtitleDownloads(); patchSubtitleDownloads() // a second injection must not wrap twice
;(async () => {
  assert.strictEqual(new XMLHttpRequest(srt).responseText.trim(), out.trim(), 'XHR text filtered')
  assert.deepStrictEqual(new XMLHttpRequest({ a: 1 }).response, { a: 1 }, 'JSON responses untouched')
  assert.strictEqual((await (await fetch('https://x/subs.vtt')).text()).trim(), out.trim(), 'fetch filtered')
  assert.strictEqual(await (await fetch('https://x/thumbnails.vtt')).text(), thumbs, 'seek-preview images untouched')
  assert.strictEqual(await (await fetch('https://cdn/seg-aXsrtQ/segment7.ts?t=vtt9')).text(), video, 'video segments pass straight through')
  console.log('ok — injected filter (fetch + XHR)')
})()
