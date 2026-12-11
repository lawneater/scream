// reproduces the GUI's stream handler exactly, headless, to surface any crash stack.
// the background seed-for-test.js provides tracker + seeder on ws://127.0.0.1:8000
const main = async () => {
  const { default: WebTorrent } = await import('webtorrent')
  const client = new WebTorrent()
  const server = client.createServer()
  server.listen(0, '127.0.0.1', () => console.log('stream server listening'))
  client.add('magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df674868544a435e&tr=ws%3A%2F%2F127.0.0.1%3A8000%2Fannounce', torrent => {
    const file = torrent.files.find(f => /\.(mp4|webm|mkv|m4v|mov|avi)$/i.test(f.name)) || torrent.files[0]
    console.log('READY', file.name)
    console.log('URL:', `http://127.0.0.1:${server.address().port}/webtorrent/${torrent.infoHash}/${torrent.files.indexOf(file)}`)
    const stream = file.stream({ start: 0, end: 1023 })
    let n = 0
    stream.on('data', c => { n += c.length })
    stream.on('end', () => { console.log('READ', n, 'bytes'); console.log('PASS'); process.exit(0) })
    stream.on('error', e => { console.error('STREAM ERR:', e); process.exit(1) })
  })
  setTimeout(() => { console.error('TIMEOUT'); process.exit(1) }, 45000)
}
main()
