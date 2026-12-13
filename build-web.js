// Web version: the same UI, copied into dist-web/ for Cloudflare Pages. Run: npm run deploy:web
// (streams only: no P2P bridge; the players' popups/ads can't be blocked on a website, Safari's popup blocker is all there is)
const fs = require('fs'), path = require('path')
const out = path.join(__dirname, 'dist-web')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out)
for (const f of ['index.html', 'recommend.js', 'renderer.js', 'subfilter.js', 'styles.css', 'manifest.webmanifest']) fs.copyFileSync(path.join(__dirname, f), path.join(out, f))
fs.cpSync(path.join(__dirname, 'web-icons'), path.join(out, 'web-icons'), { recursive: true })
console.log('dist-web ready:', fs.readdirSync(out).join(', '))
