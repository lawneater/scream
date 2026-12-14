# Scream

Private streaming app: Cinemeta catalogue (no key) → title page → watch via **embed hosts** or **P2P** (WebTorrent magnets). Electron + iPhone.

## Run

```
npm install
npm start
```

Or double-click `Scream.lnk` on the desktop — same thing without a terminal. Icon in `icon.ico`, also set as the window icon (taskbar).

## Features

- **Catalogue** — [Cinemeta](https://v3-cinemeta.strem.io) (Stremio's public IMDb catalogue, no key): rows for popular movies/series + genres, search across movies and series
- **Search** — best match first (exact, starts with, word start, contains), movies and series alternating on ties. Filters: Movies/Series, genre, language. Cinemeta's search ignores `genre=` and carries neither genres nor a language, so the full metas are fetched (8 at a time, cached) and filtered here; Anime and K-Drama are our own genres (`Recommend.genresOf`: Animation whose first country is Japan; a scripted series whose first country is South Korea), so catalogue requests ask for Animation / Romance (a quarter of Cinemeta's Romance series are Korean) and filter the rest here; the language is the first production country's (`COUNTRY_LANG` in `renderer.js`, unknown → Other). With no words, the filters browse the popular catalogues (genre server-side, Show more pages on). The search box suggests as you type: matching recent searches, the top 6 titles (Enter or click opens one), "Search for …"; empty, it offers recent searches (removable), genre chips and 4 picks from Recommended for You (else popular). Arrow keys + Enter + Esc work
- **Tabs** — Home · Discover · Movies · Series in the header. Catalogue requests are cached for 15 minutes (`cm()`), so the tabs share what they fetched
- **Netflix** — the 5th tab: what's trending on Netflix + Netflix Kids (~370 titles) from the keyless [Streaming Catalogs](https://7a82163c306e-stremio-netflix-catalog-addon.baby-beamup.club/manifest.json) Stremio add-on. No paging there, so type, genre and German filter here; the box matches title, tags and language (`kdrama`, `anime`, `korean comedy`). Not Netflix's whole library: no keyless source has it
- **Discover** — a hero carousel (6 titles with a backdrop: your top picks, else trending; dots, 8 s, pauses on hover), mood chips (Feel-good, Edge of your seat, Mind-bending, Dark & gritty, Epic adventures, True stories, Love stories → a grid of their genres ranked by your taste), 🎲 Surprise me, then rows: Top Picks for You (with the reason on each card, × = not interested), Because you watched X (your 3 latest titles), New Releases, Trending Now, Critically Acclaimed (8+), Hidden Gems (7.3+ from deeper in the popular list), Short & Sweet (60–100 min), Binge-Worthy Series (8.2+) and two daily "Explore <genre>" rows from genres you don't usually watch
- **German filter** — a toggle on Search, Movies / Series and Netflix (it replaced the production-language dropdown): only titles that play in German here, by the player's own sources: a German track in VidSync's datasheet, else a Filmpalast stream (series by S1E1). Six lookups at a time, answers kept on the device (yes 3 days, no 1); on Movies / Series it checks what's loaded and loads on, 3 pages a go. Live 2026-12-13: ~27 of the first 150 popular films, 38 of the 368 Netflix titles
- **Movies / Series pages** — the whole catalogue with endless scroll (50 a page, loads on until 24 more pass the filters). Sort: Popular, Top rated, Newest (walks back one year catalogue at a time). Filters: genre (server-side for Popular/Top rated, here for year-based lists), year (the year catalogue), German and minimum rating (here). Count shows "N+" until the end is reached
- **Recommendations** (`recommend.js`, pure functions, unit-tested in node) — a taste profile from the last 15 titles you played (newer counts more, a series more the more episodes you saw), Like (×1.8, or a seed on its own) and Not for me / dismissed (a negative profile). Features: genres (1/√n each), director ×2.2, writer ×1.2, lead cast ×1.1, language (from the country) ×0.9, decade ×0.4, type ×0.5. Score = 0.78·cosine(profile) − 0.45·cosine(not-for-me) + 0.22·quality (rating, popularity), then maximal marginal relevance against the last 6 picks so one genre doesn't fill a row. The strongest shared feature is the reason ("Directed by …", "With …", "Because you watched …"). Candidates: popular, top rated and this/last year's titles of both types plus the profile's top 3 genres. Like / Not for me on every title page; Settings → Reset likes and hidden suggestions. Everything stays on the device
- **Title page** — backdrop, poster, rating, genres, plot; series: season picker + episodes with thumbnails, ✓ on watched ones, a progress bar on started ones, the resume point marked, "Continue SxxEyy"
- **Streams** — embed player with **SUB** servers (original audio + subtitles: VidStuck first, then Vidsrc and VidSync; few servers, the best ones) and **DUB** servers (**Filmpalast** for German: WebStreamr's direct HLS streams from Filmpalast (Vidsonic, Vidara; H.264 + AAC, audio tagged German, CORS open) played in the app's own `<video>` with hls.js from jsDelivr, no hoster page and no ads; about 7 in 12 films and 1 in 6 series have one, else the button greys out and the next server plays. Then VidSync, VidStuck, but only when VidSync's datasheet (`/api/v9/datasheet/…`, every audio track its providers have) lists the language: without it they play the original audio. No dub server with the language → they grey out and the original audio plays with a note. On the top 15 (2026-12-13), German existed for 5 films and 7 series across Filmpalast + VidSync; new releases mostly have no German dub anywhere yet. WebStreamr's embed pages were dropped: dead VOE links, VOE's own video ads), shown only when a dub language is picked. The 🌐 Language button sets the audio language (Native + 14 languages with a dub track) and the subtitle language (Off + 32), stored on the device; a chosen dub plays the DUB servers first, Native plays the SUB server you used last. Ad lines in the players' subtitles are removed (`subfilter.js`, injected into every player frame)
- **Aegis Shield** — VidSync's anti-bot walls an embedded Electron with "Automated Browser Detected". Its bot-detect reads the Electron fingerprint, so the spoofed Chrome UA in `main.js` alone does not clear it; the embeds carry the escape hatch, `?aegis=bypass` (read from VidSync's own bundle), which sets `sessionStorage.vs_aegis_bypass` and skips the check. The flag is sticky, so one bypassed load unlocks the host for the session
- **Look** — aubergine night palette, Bricolage Grotesque titles, amber only for play. Home opens on a hero (last watched, else the most popular movie); season tabs; ⚙ Settings sheet: audio and subtitle language, "Hide titles without a poster" (on by default), and watch history (× on a poster removes one title, "Clear watch history" removes all, after a confirmation)
- **Player** — Prev/Next episode (crosses seasons, skips unaired), episode name in the bar, Continue Watching row on home (localStorage)
- **Anime servers** ("Anime", "Anime 2"; "Anime" in the Dubbed row for English) — Re:ANIME's player (flixcloud.cc): 1080p, autoplay, intro/outro skip (Settings), resume (`start_at`), English dub (`a=1`). Shown for Animation titles that ARM (`arm.haglund.dev`, IMDb → AniList / MAL, with TVDB seasons as Cinemeta numbers them) knows; split seasons are walked by AniList's episode counts, long runners without seasons (One Piece) count straight through. The episode link comes from reanime.cz's private `/api/flix/<AniList>/<ep>?mal=<MAL>`, which sends no CORS header: Electron fetches it in main (`fetch-sub`), Android through a bridge (`ScreamAndroid.fetch`, that URL only); the iPhone app has no anime servers. Its time comes on request (`{command:'getTime'}` every 3 s, as reanime's page asks). When the API changes or blocks us, the anime servers grey out and the others play
- **Auto Next** — 6 s before the end (or when the player says it ended) a countdown over the video: Play now, Cancel, else the next episode in 8 s. Off in Settings
- **Episodes beside the player** — the season tabs and episodes (✓, progress bars, the playing one marked) to the right of the player on wide screens, under it on phones
- **Address per episode** — `#watch/<type>/<imdb>/<s>/<e>` (`#title/…` on a title page), replaced, never pushed, so Back stays player → title → home; a reload, or Android restarting a crashed page, comes back to that episode
- **Watched = really watched** — opening an episode marks nothing. VidStuck (`VIDEO_PROGRESS`) and Vidsrc (`PLAYER_EVENT`) post their playback to the app (checked: the message comes from the embed's frame and names this title), our own player has `timeupdate`. At 90 % a title gets its ✓, Continue moves to the next episode and Next lights up; progress is saved every 10 s until then. When the embed changes episode itself (autoplay, its own episode list) the player follows: title, Prev/Next, resume point. VidSync posts nothing, so on it nothing is marked. A one-time cleanup removed the old open-equals-watched ✓ from each show's resume point on
- **P2P** (desktop only) — magnet streaming (DHT + trackers + WebRTC peers): subtitle file/URL/mirror list, in-file audio tracks + synced external audio

## iPhone app

`ios/` wraps the same UI (`index.html`, `renderer.js`, `styles.css`) in a WKWebView: catalogue + streams, no P2P, no PC needed. Every push builds an unsigned `Scream.ipa` on GitHub Actions (`.github/workflows/ios.yml`); fetch it with `gh run download <id> -n Scream-ipa` and install with Sideloadly (free Apple ID: reinstall every 7 days).

Ad protection matches the desktop: `ad-rules.json` (WebKit content-blocker format) blocks the embeds' popunder scripts on both, popups are refused, embeds can't navigate the app away.

## Android app

`android/` is the same shell for Android 7+: a WebView serving the bundled UI from `https://appassets.androidplatform.net`, with the same protection (ad rules, no popups, no top-frame redirects, subtitle filter in every frame), embed fullscreen in landscape, and the Back button going player → title → home. Every push builds `Scream.apk` (`.github/workflows/android.yml`); fetch it with `gh run download <id> -n Scream-apk`, copy it to the phone and open it (allow installing unknown apps). No expiry. It is signed with the fixed key `android/debug.keystore`, so new builds install over the old one and keep the watch history.

## Tests

- `node test-site.js` — home rows → episode → next/prev → progress messages (watched at 90 %, following the embed, stale pages ignored) → episodes beside the player + Auto Next + address restore → continue watching + remembered host → search → movie; Cinemeta mocked, throwaway profile
- `node test-anime.js` — anime servers: split season and straight-through numbering, an episode reanime lacks (greyed, next server), flixcloud progress + resume + intro skip off + English dub, none for other titles; Cinemeta, ARM, AniList and reanime mocked
- `node test-search.js` — search ranking → type/genre/German filters → suggestions while typing (arrow + Enter) → recent searches + genre chips; Cinemeta mocked, never opens the player
- `node test-recommend.js` — plain node: ranking, reasons, the not-for-me profile, exclusions, diversity, similar titles
- `node test-discover.js` — Discover rows and mood grid, Movies page filters + endless scroll to the end, Series page, Top Picks / Because you watched, dismiss, a Like feeding the picks; generated catalogue mocked
- `node test-audio.js` — real app: audioTracks API present, external audio loads from mirrors (bad one skipped) and follows play/pause
- `node test-engine.js [magnet]` — P2P engine + swarm + server URL
- `node test-metadata.js` — magnet metadata exchange over loopback
- `node test-adrules.js` — ad rules block the seen popunder tags, spare the players' scripts, stay WebKit-compilable
- `node test-subs.js` — subtitle ad cues dropped, cue spacing kept; the injected copy filters fetch and XHR downloads

Legal test torrent: Sintel (Blender Foundation).

## Known gotchas

- **webtorrent 2.8.5 local patch**: `node_modules/webtorrent/lib/torrent.js` lines 281/331 pass a hex string to `arr2hex`, which uint8-util 2.3.x rejects. Changed to `arr2hex(parsedTorrent.infoHashBuffer)`. Re-apply after `npm install`.
- **random-access-file local patch** (2nd one): `node_modules/random-access-file/index.js` requires `fs-native-extensions` at the top — a prebuilt native module (Node ABI) that **segfaults electron's main on dlopen**, killing the app on the first P2P play (try/catch can't catch a segfault). Patched to skip the require when `process.versions.electron`. Plain-node tests never hit it (ABI matches). Re-apply after `npm install`.
- Native module install scripts (electron, node-datachannel, utp-native, …) must be approved (`npm install-scripts approve <pkg>`).
- If `electron/dist` is empty after install, extract `electron-v33.4.11-win32-x64.zip` from `%LOCALAPPDATA%\electron\Cache` into it and write `path.txt` = `electron.exe`.
- `path.txt` must be exactly `electron.exe` with no newline: a CRLF (e.g. written by PowerShell `Set-Content`) makes spawn fail with ENOENT on `electron.exe\r\n`. Write with `printf 'electron.exe' > node_modules/electron/path.txt`.
- WebTorrent 2.8's HTTP bridge is per-client: `http://127.0.0.1:<port>/webtorrent/{infoHash}/{fileIndex}`.
- **Host survey, 2026-12-12, from this PC** (Electron probe, Inception/Breaking Bad): live = Vidsrc (`vidsrc.me`→`vidsrc.sh`), VidSync, 2Embed, AnyEmbed (`anyembed.xyz`, reached via `embed.smashystream.com`), VidLink, VidStuck. Dead or broken = vidsrc.cc (Cloudflare 522), vidsrc.xyz/.net/.is/.pro/.fun, 2embed.to/.pub, vidlink.to, superembed, autoembed, vidbolt, vidstreaming, vidhub, filelions→vidhidepro (404), embed.su, embed.ru, ridomovie (404), multiembed (wrong content + captcha). The host list in `renderer.js` is one line per host.
- **VidLink's TV route is `/tv/{tmdb}/{season}/{episode}`** — the IMDb form 404s. VidSync accepts either the ISO code or the English name and comma-separates `dubLang` for a fallback chain (`?dubLang=hindi,english`).
- Next step (phase 2): resolve the m3u8 out of an embed and play it directly with hls.js (Chromium won't play m3u8 natively).

## Git

`main` — baseline commit is the phase-1 player; the catalogue app is the second commit.