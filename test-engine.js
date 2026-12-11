// self-check: resolve and start streaming a legal torrent (Sintel, Blender Foundation, CC-BY)
const main = async () => {
  // webtorrent ships as ESM with top-level await, so it must be imported dynamically
  const WebTorrent = (await import('webtorrent')).default
  const client = new WebTorrent({ utp: false }) // force plain TCP peers; uTP support is flaky here
  const magnet = process.argv[2] || 'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df674868544a435e'
  client.add(magnet, torrent => {
    console.log('READY files:', torrent.files.map(f => f.name).join(', '))
    const server = client.createServer()
    server.listen(0, '127.0.0.1', () => {
      console.log('SERVER url: http://127.0.0.1:%s/webtorrent/%s/0', server.address().port, torrent.files[0] && torrent.infoHash)
      client.destroy(() => console.log('PASS'))
    })
  })
  const t = client.torrents[0]
  if (t) {
    t.on('wire', w => console.log('WIRE connected, wires:', t.numPeers))
    t.on('metadata', () => console.log('METADATA received from wire'))
    t.on('error', e => console.log('TORRENT ERROR:', e.message))
    const iv = setInterval(() => console.log(`tick: peers=${t.numPeers} wires=${t._wires?.length ?? 'n/a'}`), 5000)
    t.once('close', () => clearInterval(iv))
  }
  setTimeout(() => { console.error('TIMEOUT: no swarm response in 60s'); client.destroy(() => process.exit(1)) }, 60000)
}
main()
