// self-check 2: ut_metadata exchange over the loopback protocol path
// seeder = client with the .torrent content; leech = client with the magnet only
const main = async () => {
  const WebTorrent = (await import('webtorrent')).default
  const seeder = new WebTorrent({ utp: false })
  const leech = new WebTorrent({ utp: false })
  seeder.on('error', e => console.log('SEEDER ERROR:', e.message))
  leech.on('error', e => console.log('LEECH ERROR:', e.message))

  seeder.add('https://webtorrent.io/torrents/sintel.torrent', seed => {
    const magnet = `magnet:?xt=urn:btih:${seed.infoHash}`
    leech.add(magnet, magnetTorrent => {
      console.log('LEECH READY files:', magnetTorrent.files.map(f => f.name).join(', '))
      console.log('PASS')
      seeder.destroy(() => leech.destroy(() => process.exit(0)))
    })
    leech.on('listening', () => {
      // connect leech to the seeder over TCP once the seeder's listening port is known
      const port = seeder.torrents[0]?.client?.listening ?? 0
      if (port) leech.torrents[0]?._addPeer(`127.0.0.1:${port}`, 'tcp', 'manual')
    })
  })
  setTimeout(() => { console.error('TIMEOUT'); seeder.destroy(() => leech.destroy(() => process.exit(1))) }, 45000)
}
main()
