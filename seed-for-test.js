// local seeder + tracker: gives the GUI app's magnet a peer to stream from on loopback
const main = async () => {
  const http = (await import('http')).default
  const [{ Server: Tracker }, { default: WebTorrent }] =
    await Promise.all([import('bittorrent-tracker'), import('webtorrent')])

  const httpServer = http.createServer()
  const tracker = new Tracker({ server: httpServer, udp: false, http: false, ws: true, interval: 3000 })
  httpServer.listen(8000, '127.0.0.1', () => console.log('ws tracker on ws://127.0.0.1:8000/announce'))

  const client = new WebTorrent()
  client.add('https://webtorrent.io/torrents/sintel.torrent', { announce: ['ws://127.0.0.1:8000/announce'] }, torrent => {
    console.log('SEEDING:', torrent.name, 'port:', torrent.client.listening)
  })
}
main()
