import SwiftUI
import WebKit

final class WebCoordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, WKDownloadDelegate {
    var loaded: Binding<Bool>
    weak var web: WKWebView?
    private var retries = 0
    init(loaded: Binding<Bool>) {
        self.loaded = loaded
        super.init()
        NotificationCenter.default.addObserver(forName: .gominiReload, object: nil, queue: .main) { [weak self] _ in self?.web?.reload() }
    }

    // JS → native bridge (reminders, haptics)
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        Notifier.shared.handle(message.body)
    }

    static let home = URL(string: "http://127.0.0.1:\(Studio.port)/")!

    func load() {
        guard let web else { return }
        if Studio.shared.ready { web.load(URLRequest(url: Self.home)) }
        else { Studio.shared.onReady = { [weak self] in self?.web?.load(URLRequest(url: Self.home)) } }
    }

    // The live-update stream (SSE) can keep the load event pending, so reveal on commit instead of didFinish.
    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        retries = 0
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { self.loaded.wrappedValue = true }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        retries = 0
        DispatchQueue.main.async { self.loaded.wrappedValue = true }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.9) { WidgetBridge.shared.flushOpen(on: webView) }   // a widget link that cold-started the app
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard retries < 20 else { return }
        retries += 1
        Studio.shared.start()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { webView.load(URLRequest(url: Self.home)) }
    }
    #if os(iOS)
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
    #endif

    // Links that leave the studio open in the system browser; embeds (iframes) stay inside.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload { return decisionHandler(.download) }   // exported pages are blob: links
        let url = action.request.url
        let isMain = action.targetFrame?.isMainFrame ?? true
        if let url, isMain, url.host != "127.0.0.1", ["http", "https", "mailto", "tel"].contains(url.scheme ?? "") {
            openExternal(url); return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { openExternal(url) }
        return nil
    }
    // Exports: ask where to save on Mac; on iPhone put the file into the app's Documents and offer to share it.
    private var savedFile: URL?
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        #if os(macOS)
        let p = NSSavePanel()
        p.nameFieldStringValue = suggestedFilename
        p.begin { r in
            guard r == .OK, let url = p.url else { return completionHandler(nil) }
            try? FileManager.default.removeItem(at: url)   // the panel already asked about replacing
            completionHandler(url)
        }
        #else
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(suggestedFilename)
        try? FileManager.default.removeItem(at: url)
        savedFile = url
        completionHandler(url)
        #endif
    }
    func downloadDidFinish(_ download: WKDownload) {
        #if os(iOS)
        guard let url = savedFile, let web, let root = web.window?.rootViewController else { return }
        let share = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        share.popoverPresentationController?.sourceView = web
        root.present(share, animated: true)
        #endif
    }
    private func openExternal(_ url: URL) {
        #if os(macOS)
        NSWorkspace.shared.open(url)
        #else
        UIApplication.shared.open(url)
        #endif
    }

    #if os(macOS)
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let p = NSOpenPanel()
        p.allowsMultipleSelection = parameters.allowsMultipleSelection
        p.canChooseDirectories = false
        p.begin { r in completionHandler(r == .OK ? p.urls : nil) }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = message; a.addButton(withTitle: L("Да")); a.addButton(withTitle: L("Отмена"))
        completionHandler(a.runModal() == .alertFirstButtonReturn)
    }
    #else
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: L("Отмена"), style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: L("Да"), style: .destructive) { _ in completionHandler(true) })
        webView.window?.rootViewController?.present(a, animated: true)
    }
    #endif
}

/// The window is dark or light by the theme chosen in the studio; the page itself must still see the system setting, or «Как в системе» would only see its own choice.
func followSystemAppearance(_ web: WKWebView?) {
    #if os(iOS)
    web?.overrideUserInterfaceStyle = web?.window?.windowScene?.traitCollection.userInterfaceStyle ?? .unspecified
    #else
    web?.appearance = NSApp.effectiveAppearance
    #endif
}

#if os(iOS)
/// iOS scrolls to the top only a native scroll view, and the studio scrolls inside the page. This strip under the status bar catches the tap and passes it on.
struct StatusBarTap: UIViewRepresentable {
    func makeCoordinator() -> Catcher { Catcher() }
    func makeUIView(context: Context) -> UIScrollView {
        let v = Strip()
        v.delegate = context.coordinator
        v.scrollsToTop = true; v.showsVerticalScrollIndicator = false; v.contentInsetAdjustmentBehavior = .never; v.backgroundColor = .clear
        v.addGestureRecognizer(UITapGestureRecognizer(target: context.coordinator, action: #selector(Catcher.up)))   // when iOS hands the tap to the app itself
        v.panGestureRecognizer.isEnabled = false; v.isAccessibilityElement = false; v.accessibilityElementsHidden = true
        return v
    }
    func updateUIView(_ v: UIScrollView, context: Context) {}
    final class Strip: UIScrollView {
        override func layoutSubviews() {
            super.layoutSubviews()
            let size = CGSize(width: bounds.width, height: bounds.height + 100)
            if contentSize != size { contentSize = size; contentOffset = CGPoint(x: 0, y: 50) }
        }
    }
    final class Catcher: NSObject, UIScrollViewDelegate {
        func scrollViewShouldScrollToTop(_ v: UIScrollView) -> Bool {
            up()
            return false
        }
        @objc func up() { Notifier.shared.web?.evaluateJavaScript("window.__toTop && window.__toTop()") }
    }
}
#endif

private func makeWebView(_ c: WebCoordinator) -> WKWebView {
    let cfg = WKWebViewConfiguration()
    cfg.mediaTypesRequiringUserActionForPlayback = []
    #if os(iOS)
    cfg.allowsInlineMediaPlayback = true
    #endif
    let platform = Studio.platform
    let js = "document.documentElement.classList.add('native','native-\(platform)'); window.GOMINI_NATIVE = { platform: '\(platform)', lang: '\(Lang.system)' };"
    cfg.userContentController.add(c, name: "gominiNative")
    cfg.userContentController.addUserScript(WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    let w = WKWebView(frame: .zero, configuration: cfg)
    w.navigationDelegate = c
    w.uiDelegate = c
    #if os(macOS)
    w.setValue(false, forKey: "drawsBackground")
    w.allowsMagnification = false
    #else
    w.isOpaque = false
    w.backgroundColor = .clear   // the window colour lies underneath; a dark one greyed the page while it faded in
    w.scrollView.backgroundColor = w.backgroundColor
    w.scrollView.contentInsetAdjustmentBehavior = .never
    w.scrollView.scrollsToTop = false   // StatusBarTap answers for the whole screen; two candidates would cancel each other
    w.allowsBackForwardNavigationGestures = false
    #endif
    #if DEBUG
    if #available(macOS 13.3, iOS 16.4, *) { w.isInspectable = true }
    #endif
    c.web = w
    Notifier.shared.web = w
    c.load()
    return w
}

#if os(macOS)
struct WebView: NSViewRepresentable {
    @Binding var loaded: Bool
    func makeCoordinator() -> WebCoordinator { WebCoordinator(loaded: $loaded) }
    func makeNSView(context: Context) -> WKWebView { makeWebView(context.coordinator) }
    func updateNSView(_ v: WKWebView, context: Context) {}
}
#else
struct WebView: UIViewRepresentable {
    @Binding var loaded: Bool
    func makeCoordinator() -> WebCoordinator { WebCoordinator(loaded: $loaded) }
    func makeUIView(context: Context) -> WKWebView { makeWebView(context.coordinator) }
    func updateUIView(_ v: WKWebView, context: Context) {}
}
#endif
