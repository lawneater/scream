# Scream

Desktop video player for direct magnet-link streaming (BitTorrent P2P, no central video server). Electron + WebTorrent.

## Run

```
npm install
npm start
```

Or double-click `Scream.lnk` on the desktop — same thing without a terminal. Icon in `icon.ico`, also set as the window icon (taskbar).

## Features

- Magnet link streaming (DHT + trackers + WebRTC peers via wss trackers)
- Subtitles: local `.srt`/`.vtt` file, URL, or mirror list (tried in order, first usable wins)
- Audio selector: language tracks inside one file (`video.audioTracks`, enabled in `main.js` via the `AudioVideoTracks` Blink flag) plus an external audio track from the mirror list, kept in sync with the video
- Mirror list (one URL per line): "Subtitles from first working mirror" / "Audio from first working mirror"
- Site: TMDB search → poster grid → embed player (vidsrc-style) by IMDb ID. Paste a v3 key in the header once (persisted). Movies only; tv needs season/episode in the embed URL.

## Known gotchas

- **webtorrent 2.8.5 local patch**: `node_modules/webtorrent/lib/torrent.js` lines 281/331 pass a hex string to `arr2hex`, which uint8-util 2.3.x rejects. Changed to `arr2hex(parsedTorrent.infoHashBuffer)`. Re-apply after `npm install`.
- Native module install scripts (electron, node-datachannel, utp-native, …) must be approved (`npm install-scripts approve <pkg>`).
- If `electron/dist` is empty after install, extract `electron-v33.4.11-win32-x64.zip` from `%LOCALAPPDATA%\electron\Cache` into it and write `path.txt` = `electron.exe`.
- `path.txt` must be exactly `electron.exe` with no newline: a CRLF (e.g. written by PowerShell `Set-Content`) makes spawn fail with ENOENT on `electron.exe\r\n`. Write with `printf 'electron.exe' > node_modules/electron/path.txt`.
- WebTorrent 2.8's HTTP bridge is per-client: `http://127.0.0.1:<port>/webtorrent/{infoHash}/{fileIndex}`.

## Tests

Legal test torrent: Sintel (Blender Foundation).

- `node test-engine.js [magnet]` — engine + swarm + server URL
- `node test-metadata.js` — magnet metadata exchange over loopback
- `node test-audio.js` — real app: audioTracks API present, external audio loads from mirrors (bad one skipped) and follows play/pause
- `node test-site.js` — search → grid → embed URL, TMDB mocked (no key needed)
