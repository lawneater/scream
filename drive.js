// drives the real GUI: pastes a magnet, clicks Play, polls status, screenshots
const { _electron } = require('playwright')

const METAGNT = 'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df674868544a435e&tr=ws%3A%2F%2F127.0.0.1%3A8000%2Fannounce'

;(async () => {
  const app = await _electron.launch({ executablePath: require.resolve('electron/dist/electron.exe'), args: ['c:/scream'], timeout: 30000 })
  const win = await app.firstWindow()
  win.on('close', () => console.log('EVENT: window closed'))
  app.process().once('exit', code => console.log('EVENT: app exited', code))
  await win.fill('#magnet', METAGNT)
  await win.click('#play')
  for (let i = 0; i < 20; i++) {
    await win.waitForTimeout(3000)
    const state = await win.evaluate(`(() => { const v = document.getElementById('video'); return JSON.stringify({ status: document.getElementById('status').textContent, stats: document.getElementById('stats').textContent, dur: v.duration, ready: v.readyState, t: v.currentTime, paused: v.paused }) })()`).catch(e => console.log('EVAL FAILED:', e.message))
    console.log(i, state)
    try { if (JSON.parse(state).ready >= 3 && !JSON.parse(state).paused) break } catch {}
  }
  await win.screenshot({ path: 'shot.png' })
  await app.close()
})().catch(err => { console.error('DRIVE ERROR:', err.message.slice(0, 300)); process.exit(1) })
