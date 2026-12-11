// checks: audioTracks API exposed; external audio loads from mirror list (bad URL skipped) and syncs with a playing video
const fs = require('fs')
const path = require('path')
const assert = require('assert')
const { _electron } = require('playwright')

const wav = path.join(require('os').tmpdir(), 'scream-tone.wav')
const rate = 8000, n = rate * 5
const buf = Buffer.alloc(44 + n * 2)
buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8)
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22)
buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34)
buf.write('data', 36); buf.writeUInt32LE(n * 2, 40)
fs.writeFileSync(wav, buf)

;(async () => {
  const app = await _electron.launch({ executablePath: require.resolve('electron/dist/electron.exe'), args: [__dirname] })
  const win = await app.firstWindow()
  await win.waitForLoadState()
  assert.strictEqual(await win.evaluate(() => 'audioTracks' in HTMLMediaElement.prototype), true, 'audioTracks not exposed')

  // 4s webm from a canvas, as a stand-in torrent video
  await win.evaluate(() => new Promise(resolve => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64
    const ctx = c.getContext('2d')
    const rec = new MediaRecorder(c.captureStream(10), { mimeType: 'video/webm' })
    const chunks = []
    rec.ondataavailable = e => chunks.push(e.data)
    rec.onstop = () => { video.src = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' })); video.onloadedmetadata = resolve }
    const iv = setInterval(() => { ctx.fillStyle = `hsl(${Date.now() % 360},50%,50%)`; ctx.fillRect(0, 0, 64, 64) }, 50)
    rec.start(); setTimeout(() => { clearInterval(iv); rec.stop() }, 4000)
  }))

  await win.evaluate(() => show('player')) // the player view (and its P2P panel) is hidden on the home view
  await win.click('#tab-p2p')
  await win.click('details summary')
  await win.fill('#mirrors', `http://127.0.0.1:1/missing.wav\nfile:///${wav.replace(/\\/g, '/')}`)
  await win.click('#audiomirrorload')
  await win.waitForFunction(() => document.getElementById('status').textContent.startsWith('Audio:'), null, { timeout: 15000 })

  await win.evaluate(() => video.play())
  await win.waitForTimeout(1500)
  const s = await win.evaluate(() => ({ sel: audio.value, opts: [...audio.options].map(o => o.text), muted: video.muted, extPlaying: !extAudio.paused, drift: Math.abs(extAudio.currentTime - video.currentTime) }))
  console.log(s)
  assert.strictEqual(s.sel, 'ext'); assert.ok(s.muted); assert.ok(s.extPlaying); assert.ok(s.drift < 0.5)

  await win.evaluate(() => video.pause()); await win.waitForTimeout(200)
  assert.ok(await win.evaluate(() => extAudio.paused), 'ext audio did not pause with video')
  console.log('PASS')
  await app.close()
})().catch(async e => { console.error('FAIL', e.message); process.exit(1) })
