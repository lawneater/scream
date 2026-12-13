// Subtitle ad filter, shared by the page (P2P subtitle files) and Electron's main process (the embed players' subtitles).
// Subtitle sites put whole ad cues in their files ("Support us and become VIP member…", "Watch Online Movies… www.osdb.link"):
// drop every cue that has an ad line. Cues are blank-line separated blocks, and the blank lines must survive or the cues run together.
const AD_LINE = /(https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(com|org|net|link|io|tv|xyz|to|cc)\/|subtitles?\s+(by|downloaded|provided)|downloaded\s+from|ads?\s+by|ad-?transfer|subsplash|divxstage|opensubtitles|osdb|vip\s+member|remove\s+all\s+ads|watch\s+online\s+movies/i
function stripAds (text) {
  return text.replace(/\r/g, '').split(/\n\s*\n/).filter(cue => !cue.split('\n').some(l => AD_LINE.test(l))).join('\n\n')
}

// Injected into the embed players' frames (Electron main.js, iPhone ScreamApp.swift): subtitle files they download
// through fetch or XMLHttpRequest come back with the ad cues dropped. Seek-preview .vtt files (image lists) are left alone.
function patchSubtitleDownloads () {
  if (window.__screamSubs) return
  window.__screamSubs = true
  const filter = t => typeof t === 'string' && t.includes('-->') && !/\.(jpe?g|png|webp)\b/i.test(t) ? stripAds(t) : t
  const fetch0 = window.fetch
  window.fetch = async function () {
    const res = await fetch0.apply(this, arguments)
    // only real subtitle files: a loose match ("srt" inside a video segment's random token) would hold back a whole
    // video chunk until it downloaded and read it as text, which stalls playback
    const path = (res.url || '').split(/[?#]/)[0]
    if (!/vtt|subrip/i.test(res.headers.get('content-type')) && !/\.(vtt|srt)$/i.test(path)) return res
    if (+res.headers.get('content-length') > 2e6) return res // subtitle files are kilobytes; anything this big is video
    const text = await res.clone().text()
    const out = filter(text)
    return out === text ? res : new Response(out, { status: res.status, statusText: res.statusText, headers: res.headers })
  }
  for (const prop of ['responseText', 'response']) {
    const d = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, prop)
    Object.defineProperty(XMLHttpRequest.prototype, prop, { ...d, get () { return filter(d.get.call(this)) } })
  }
}
if (typeof module !== 'undefined') module.exports = { stripAds, patchSubtitleDownloads }
