# Scream

Private streaming app: TMDB catalogue → title page → watch via **embed hosts** or **P2P** (WebTorrent magnets). Electron.

## Run

```
npm install
npm start
```

Or double-click `Scream.lnk` on the desktop — same thing without a terminal. Icon in `icon.ico`, also set as the window icon (taskbar).

## Features

- **Catalogue** — home rows (Trending / Popular / Top Rated movies, Trending TV), multi-search (movies + tv)
- **Title page** — backdrop, poster, rating, genres, overview; tv: season picker + episode list
- **Streams** — embed player with a host switcher: Vidsrc (`.to`), Vidsrc.net, Vidsrc.me, 2Embed. All free, no key. Vidsrc.me takes TMDB ids; the others need an IMDb id (disabled per-title when there is none).
- **P2P** — magnet streaming (DHT + trackers + WebRTC peers), kept from the player days: subtitle file/URL/mirror list, in-file audio tracks + synced external audio
- TMDB v3 key: paste once in the header (themoviedb.org → settings → API), persisted in localStorage

## iPhone app

`ios/` wraps the same UI (`index.html`, `renderer.js`, `styles.css`) in a WKWebView: catalogue + streams, no P2P, no PC needed. Every push builds an unsigned `Scream.ipa` on GitHub Actions (`.github/workflows/ios.yml`); fetch it with `gh run download <id> -n Scream-ipa` and install with Sideloadly (free Apple ID: reinstall every 7 days).

Ad protection matches the desktop: `ad-rules.json` (WebKit content-blocker format) blocks the embeds' popunder scripts on both, popups are refused, embeds can't navigate the app away.

## Tests

- `node test-site.js` — home → title → embed → host switch → search → tv episode, TMDB mocked (no key needed)
- `node test-audio.js` — real app: audioTracks API present, external audio loads from mirrors (bad one skipped) and follows play/pause
- `node test-engine.js [magnet]` — P2P engine + swarm + server URL
- `node test-metadata.js` — magnet metadata exchange over loopback
- `node test-adrules.js` — ad rules block the seen popunder tags, spare the players' scripts, stay WebKit-compilable
- `node test-subs.js` — subtitle ad cues dropped, cue spacing kept

Legal test torrent: Sintel (Blender Foundation).

## Known gotchas

- **webtorrent 2.8.5 local patch**: `node_modules/webtorrent/lib/torrent.js` lines 281/331 pass a hex string to `arr2hex`, which uint8-util 2.3.x rejects. Changed to `arr2hex(parsedTorrent.infoHashBuffer)`. Re-apply after `npm install`.
- **random-access-file local patch** (2nd one): `node_modules/random-access-file/index.js` requires `fs-native-extensions` at the top — a prebuilt native module (Node ABI) that **segfaults electron's main on dlopen**, killing the app on the first P2P play (try/catch can't catch a segfault). Patched to skip the require when `process.versions.electron`. Plain-node tests never hit it (ABI matches). Re-apply after `npm install`.
- Native module install scripts (electron, node-datachannel, utp-native, …) must be approved (`npm install-scripts approve <pkg>`).
- If `electron/dist` is empty after install, extract `electron-v33.4.11-win32-x64.zip` from `%LOCALAPPDATA%\electron\Cache` into it and write `path.txt` = `electron.exe`.
- `path.txt` must be exactly `electron.exe` with no newline: a CRLF (e.g. written by PowerShell `Set-Content`) makes spawn fail with ENOENT on `electron.exe\r\n`. Write with `printf 'electron.exe' > node_modules/electron/path.txt`.
- WebTorrent 2.8's HTTP bridge is per-client: `http://127.0.0.1:<port>/webtorrent/{infoHash}/{fileIndex}`.
- **vidsrc.xyz is dead** (2026-12-11, from this PC — DNS/TLS timeout). `vidsrc.to` is the same family and live; the host list in `renderer.js` is one line per host.
- Next step (phase 2): resolve the m3u8 out of an embed and play it directly with hls.js (Chromium won't play m3u8 natively).

## Git

`main` — baseline commit is the phase-1 player; the catalogue app is the second commit.