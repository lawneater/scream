import SwiftUI
import WebKit

// The iPhone app: the desktop UI (bundled in Web/) in a web view, streams only. No P2P (no Electron main process),
// no PC needed. Same ad protection as the desktop: ad-rules.json blocks the embeds' popunder scripts,
// popups are refused, and embeds can't navigate the app away from its own page.
@main
struct ScreamApp: App {
    var body: some Scene {
        WindowGroup {
            WebView()
                .ignoresSafeArea()
                .background(Color(red: 0x0b / 255, green: 0x0d / 255, blue: 0x10 / 255))
                .preferredColorScheme(.dark)
        }
    }
}

struct WebView: UIViewRepresentable {
    func makeCoordinator() -> Guard { Guard() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true          // play inside the page, not straight to fullscreen
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.isElementFullscreenEnabled = true // the embed players' own fullscreen buttons
        let dir = Bundle.main.resourceURL!.appendingPathComponent("Web")
        // drop the ad cues from subtitles the embed players download: subfilter.js in every frame, before the player's own scripts
        if let filter = try? String(contentsOf: dir.appendingPathComponent("subfilter.js"), encoding: .utf8) {
            config.userContentController.addUserScript(WKUserScript(source: filter + ";patchSubtitleDownloads()",
                                                                    injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }
        config.userContentController.addScriptMessageHandler(NativeFetch(), contentWorld: .page, name: "screamFetch")
        config.userContentController.addScriptMessageHandler(Torrents(), contentWorld: .page, name: "screamTorrent")
        let web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = context.coordinator
        web.navigationDelegate = context.coordinator
        web.isOpaque = false
        web.backgroundColor = UIColor(red: 0x0b / 255, green: 0x0d / 255, blue: 0x10 / 255, alpha: 1)
        web.scrollView.contentInsetAdjustmentBehavior = .never // the page pads itself with env(safe-area-inset-*)

        let load = { web.loadFileURL(dir.appendingPathComponent("index.html"), allowingReadAccessTo: dir) }
        // rules must be in place before the first embed loads; load the page either way if they fail to compile
        if let json = try? String(contentsOf: dir.appendingPathComponent("ad-rules.json"), encoding: .utf8) {
            WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "ads", encodedContentRuleList: json) { list, error in
                if let list { web.configuration.userContentController.add(list) }
                if let error { print("ad rules:", error) }
                load()
            }
        } else { load() }
        return web
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}

// reanime's anime episode lookup sends no CORS header, so the page asks here (like Electron's main process and the
// Android bridge): `await webkit.messageHandlers.screamFetch.postMessage(url)` gives the body. Only the app's own
// page may ask (embeds run in frames too), and only for that one API.
final class NativeFetch: NSObject, WKScriptMessageHandlerWithReply {
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let s = message.body as? String,
              s.hasPrefix("https://reanime.cz/api/flix/"), let url = URL(string: s) else { return replyHandler(nil, "not allowed") }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.setValue("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
                     forHTTPHeaderField: "User-Agent")
        URLSession.shared.dataTask(with: req) { data, response, error in
            let text = (response as? HTTPURLResponse)?.statusCode == 200 ? data.flatMap { String(data: $0, encoding: .utf8) } : nil
            DispatchQueue.main.async { text != nil ? replyHandler(text, nil) : replyHandler(nil, error?.localizedDescription ?? "HTTP error") }
        }.resume()
    }
}

// Torrent streaming (torrent/TorrentStream.mm, libtorrent, like the Android app): the page sends
// {cmd: stream|stats|stop, magnet, idx} and gets the file's http://127.0.0.1 URL, the stats as JSON, or nothing.
// Only the app's own page may ask, so an embed can't start a download.
final class Torrents: NSObject, WKScriptMessageHandlerWithReply {
    private let engine = TorrentStream(directory: FileManager.default.temporaryDirectory.appendingPathComponent("torrent").path)
    private let queue = DispatchQueue(label: "torrent", attributes: .concurrent) // stream waits up to a minute for peers

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, let m = message.body as? [String: Any], let cmd = m["cmd"] as? String
        else { return replyHandler(nil, "not allowed") }
        queue.async {
            var result: Any? = nil, failure: String? = nil
            switch cmd {
            case "stream":
                do { result = try self.engine.stream(m["magnet"] as? String ?? "", file: Int32((m["idx"] as? NSNumber)?.intValue ?? -1)) }
                catch { failure = error.localizedDescription }
            case "stats": result = self.engine.stats()
            case "stop": self.engine.stop()
            default: failure = "unknown command"
            }
            DispatchQueue.main.async { replyHandler(result, failure) }
        }
    }
}

final class Guard: NSObject, WKUIDelegate, WKNavigationDelegate {
    // window.open / target=_blank from an embed: no new window
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }

    // the app's own page is the only thing the top frame may show (embeds try top.location = ad)
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let topLevel = navigationAction.targetFrame?.isMainFrame ?? true
        decisionHandler(topLevel && navigationAction.request.url?.isFileURL != true ? .cancel : .allow)
    }
}
