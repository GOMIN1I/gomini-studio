import SwiftUI
import WebKit

@main
struct GominiStudioApp: App {
    @Environment(\.scenePhase) private var phase

    init() { Studio.shared.start(); Notifier.boot() }

    var body: some Scene {
        WindowGroup {
            RootView()
                .onOpenURL { WidgetBridge.shared.open($0) }
                .onChange(of: phase) { _, p in
                    if p == .active {
                        Studio.shared.start()
                        WidgetBridge.shared.refresh(delay: 0.2)
                        Studio.shared.device?.autoSync()
                        Studio.shared.device?.autoCloudSync()
                        followSystemAppearance(Notifier.shared.web)
                    }
                }
        }
        #if os(macOS)
        .defaultSize(width: 1440, height: 920)
        .windowResizability(.contentMinSize)
        .commands {
            CommandGroup(replacing: .newItem) {}
            CommandMenu(L("Студия")) {
                Button(L("Перезагрузить интерфейс")) { NotificationCenter.default.post(name: .gominiReload, object: nil) }.keyboardShortcut("r")
                Button(L("Открыть папку данных")) { NSWorkspace.shared.open(Studio.shared.store.dataDir) }
            }
        }
        #endif
    }
}

extension Notification.Name { static let gominiReload = Notification.Name("gominiReload") }

let inkColor = Color(red: 0.086, green: 0.039, blue: 0.051)
let paperColor = Color(red: 0.969, green: 0.937, blue: 0.925)

struct RootView: View {
    @State private var loaded = false
    @State private var greeted = false
    @AppStorage("gominiLight") private var light = false   // colours of the window: the theme, or the paper of the open page
    @AppStorage("gominiBar") private var bar = false       // what lies under the iPhone status bar right now
    /// The page is ready and the opening has been played or skipped with a tap (the page loads behind it).
    private var shown: Bool { loaded && greeted }
    /// One colour from the first frame to the end of the opening. On the iPhone it is the paper of the launch screen, which iOS draws before the app runs;
    /// on the Mac it is the colour the window had last time. The page's own colour comes in with the page.
    #if os(iOS)
    private let opening = true
    #else
    @State private var opening = UserDefaults.standard.bool(forKey: "gominiLight")
    #endif
    private var paper: Bool { shown ? light : opening }
    var body: some View {
        ZStack {
            (paper ? paperColor : inkColor).ignoresSafeArea()
            WebView(loaded: $loaded)
                .ignoresSafeArea()
                .opacity(shown ? 1 : 0)
            #if os(iOS)
            VStack(spacing: 0) { StatusBarTap().frame(height: 44); Spacer(minLength: 0).allowsHitTesting(false) }.ignoresSafeArea()
            #endif
            if !shown { Splash { greeted = true }.environment(\.colorScheme, opening ? .light : .dark).transition(.opacity) }
        }
        .animation(.easeOut(duration: 0.45), value: shown)
        #if os(macOS)
        .frame(minWidth: 820, minHeight: 560)
        .background(WindowStyler(light: paper))
        .preferredColorScheme(paper ? .light : .dark)
        #else
        .preferredColorScheme((shown ? bar : opening) ? .light : .dark)
        #endif
    }
}

#if os(macOS)
/// Seamless title bar that keeps native dragging.
struct WindowStyler: NSViewRepresentable {
    var light = false
    func makeNSView(context: Context) -> NSView {
        let v = NSView()
        DispatchQueue.main.async {
            guard let w = v.window else { return }
            w.titlebarAppearsTransparent = true
            w.titleVisibility = .hidden
            w.title = "GOMINI STUDIO"
        }
        return v
    }
    func updateNSView(_ nsView: NSView, context: Context) {
        let color = NSColor(light ? paperColor : inkColor)
        DispatchQueue.main.async { nsView.window?.backgroundColor = color }
    }
}
#endif
