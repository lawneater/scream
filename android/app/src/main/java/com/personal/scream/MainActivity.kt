package com.personal.scream

import android.app.Activity
import android.content.pm.ActivityInfo
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

// The Android app: the desktop UI (copied into assets/ by the build) in a WebView, streams only, like the iPhone app.
// Same protection: ad-rules.json blocks the embeds' popunder scripts, popups are refused, embeds can't navigate
// the app away from its page, and subfilter.js strips ad lines from the players' subtitles in every frame.
class MainActivity : Activity() {
    private lateinit var web: WebView
    private var fullscreen: View? = null
    private var fullscreenDone: WebChromeClient.CustomViewCallback? = null

    // served from a fixed https origin instead of file://, so localStorage (watch history) and fetches behave normally
    private val host = "appassets.androidplatform.net"
    private val assetLoader by lazy { WebViewAssetLoader.Builder().addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this)).build() }
    private val adRules by lazy {
        val rules = JSONArray(readAsset("ad-rules.json"))
        // shortcut: WebView doesn't say which requests are scripts, so a match blocks any resource type; the patterns only hit ad hosts
        (0 until rules.length()).map { Regex(rules.getJSONObject(it).getJSONObject("trigger").getString("url-filter"), RegexOption.IGNORE_CASE) }
    }

    private val chrome = Chrome()
    private val torrents by lazy { TorrentStream(java.io.File(cacheDir, "torrent")) }

    private fun readAsset(name: String) = assets.open(name).bufferedReader().use { it.readText() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = 0xff0b0d10.toInt()
        window.navigationBarColor = 0xff0b0d10.toInt()
        openPage()
    }

    // url: the page to open, with its #address (after a crash: the episode that was playing)
    private fun openPage(url: String = "https://$host/assets/index.html") {
        web = WebView(this).apply {
            setBackgroundColor(0xff0b0d10.toInt())
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.setSupportMultipleWindows(true) // window.open then goes to onCreateWindow, which refuses it
            settings.javaScriptCanOpenWindowsAutomatically = false
            webViewClient = Guard()
            webChromeClient = chrome
            addJavascriptInterface(Native(), "ScreamAndroid")
        }
        // torrent streaming: `screamTorrent` exists only in the app's own page (not in the embeds' frames), so only
        // Scream itself can start a download. Messages: {id, cmd: stream|stats|stop, magnet, idx} → {id, url|stats|error}
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))
            WebViewCompat.addWebMessageListener(web, "screamTorrent", setOf("https://$host")) { _, message, _, isMainFrame, reply ->
                val m = message.data?.takeIf { isMainFrame }?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return@addWebMessageListener
                Thread {
                    val answer = JSONObject().put("id", m.optInt("id"))
                    try {
                        when (m.optString("cmd")) {
                            "stream" -> answer.put("url", torrents.stream(m.getString("magnet"), m.optInt("idx", -1)))
                            "stats" -> answer.put("stats", JSONObject(torrents.stats()))
                            "stop" -> torrents.stop()
                        }
                    } catch (e: Throwable) { // LinkageError too: a phone the native library doesn't fit
                        answer.put("error", e.message ?: e.toString())
                    }
                    runOnUiThread { reply.postMessage(answer.toString()) }
                }.start()
            }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT))
            WebViewCompat.addDocumentStartJavaScript(web, readAsset("subfilter.js") + ";patchSubtitleDownloads()", setOf("*"))
        setContentView(web)
        web.loadUrl(url)
    }

    // reanime's anime episode lookup sends no CORS header, so the page asks here (like Electron's main process).
    // Every frame sees this object, embeds included, so it fetches that one API and nothing else.
    inner class Native {
        @JavascriptInterface
        fun fetch(id: Int, url: String) {
            if (!url.startsWith("https://reanime.cz/api/flix/")) return answer(id, null)
            Thread {
                val body = runCatching {
                    (URL(url).openConnection() as HttpURLConnection).run {
                        connectTimeout = 15000
                        readTimeout = 15000
                        setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36")
                        if (responseCode != 200) null else inputStream.bufferedReader().use { it.readText() }
                    }
                }.getOrNull()
                answer(id, body)
            }.start()
        }

        private fun answer(id: Int, body: String?) = runOnUiThread {
            web.evaluateJavascript("window.__native && window.__native($id, ${JSONObject.quote(body ?: "")})", null)
        }
    }

    inner class Guard : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url.toString()
            if (adRules.any { it.containsMatchIn(url) }) return WebResourceResponse("text/javascript", "utf-8", "".byteInputStream())
            return assetLoader.shouldInterceptRequest(request.url)
        }

        // the app's own page is the only thing the top frame may show (embeds try top.location = ad)
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
            request.isForMainFrame && request.url.host != host

        // The page's process died (out of memory after a long browse, or killed in the background). Unhandled, Android
        // kills the whole app with it: drop the dead WebView and start the page again instead (history is in localStorage).
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            if (fullscreen != null) chrome.onHideCustomView()
            val last = view.url?.takeIf { it.startsWith("https://$host/") }
            (view.parent as? ViewGroup)?.removeView(view)
            view.destroy()
            if (!isFinishing) if (last != null) openPage(last) else openPage()
            return true
        }
    }

    inner class Chrome : WebChromeClient() {
        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: android.os.Message) = false

        // the embed players' fullscreen button: their video view over everything, landscape, no system bars
        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (fullscreen != null) return callback.onCustomViewHidden()
            fullscreen = view
            fullscreenDone = callback
            (window.decorView as FrameLayout).addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_FULLSCREEN or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }

        override fun onHideCustomView() {
            (window.decorView as FrameLayout).removeView(fullscreen ?: return)
            fullscreen = null
            fullscreenDone?.onCustomViewHidden()
            @Suppress("DEPRECATION")
            window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
    }

    // Back: leave fullscreen, then player → title → home, then exit (the page is one document, so no WebView history)
    @Deprecated("system back still arrives here without enableOnBackInvokedCallback")
    override fun onBackPressed() {
        if (fullscreen != null) return chrome.onHideCustomView()
        web.evaluateJavascript(
            "(() => { if (!$('player').hidden) { $('back').click(); return 1 } if ($('home').hidden) { loadHome(); return 1 } return 0 })()"
        ) { handled -> if (handled != "1") finish() }
    }
}
