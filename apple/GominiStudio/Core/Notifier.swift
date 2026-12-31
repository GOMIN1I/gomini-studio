import Foundation
import UserNotifications
import WebKit
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// Bridge between the web UI and system notifications.
/// The web side computes a plan ("remind about X at time T") and sends it here; we turn it into local
/// notifications, so reminders arrive on the phone even when the app is closed.
final class Notifier: NSObject, UNUserNotificationCenterDelegate {
    static let shared = Notifier()
    weak var web: WKWebView?

    private let center = UNUserNotificationCenter.current()
    private let prefix = "gomini.ev."
    private let maxPending = 60 // iOS keeps at most 64 pending local notifications

    private override init() {
        super.init()
        center.delegate = self
    }

    /// Call once at launch so notification taps are routed even on a cold start.
    static func boot() { _ = shared }

    // MARK: messages from JS (window.webkit.messageHandlers.gominiNative)

    func handle(_ body: Any) {
        guard let m = body as? [String: Any], let type = m["type"] as? String else { return }
        switch type {
        case "status": reportStatus(); openPending()
        case "notify": notify(m)
        case "badge": setBadge((m["count"] as? NSNumber)?.intValue ?? 0)
        case "request": requestAuthorization { _ in }
        case "schedule": schedule(items: m["items"] as? [[String: Any]] ?? [])
        case "test": test()
        case "theme": UserDefaults.standard.set(m["light"] as? Bool ?? false, forKey: "gominiLight")
            UserDefaults.standard.set(m["bar"] as? Bool ?? m["light"] as? Bool ?? false, forKey: "gominiBar")
            followSystemAppearance(web)
        case "print": printPage()
        case "haptic": haptic(m["kind"] as? String ?? "success")
        default: break
        }
    }

    /// "PDF or print" in the page menu. WKWebView ignores window.print(), so it is run natively.
    private func printPage() {
        #if os(macOS)
        guard let web, let window = web.window else { return }
        let info = NSPrintInfo.shared.copy() as! NSPrintInfo
        info.horizontalPagination = .fit
        info.isVerticallyCentered = false
        let op = web.printOperation(with: info)
        op.view?.frame = NSRect(origin: .zero, size: info.paperSize)
        op.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
        #else
        guard let web else { return }
        let c = UIPrintInteractionController.shared
        c.printFormatter = web.viewPrintFormatter()
        c.present(animated: true)
        #endif
    }

    private func reportStatus() {
        center.getNotificationSettings { s in
            self.push(status: Self.name(s.authorizationStatus))
        }
    }

    private static func name(_ s: UNAuthorizationStatus) -> String {
        switch s {
        case .authorized, .provisional, .ephemeral: return "granted"
        case .denied: return "denied"
        default: return "default"
        }
    }

    private func push(status: String) {
        DispatchQueue.main.async {
            self.web?.evaluateJavaScript("window.dispatchEvent(new CustomEvent('gomini-notify',{detail:{status:'\(status)'}}))", completionHandler: nil)
        }
    }

    private func requestAuthorization(_ done: @escaping (Bool) -> Void) {
        center.requestAuthorization(options: [.alert, .sound, .badge]) { ok, _ in
            self.push(status: ok ? "granted" : "denied")
            done(ok)
        }
    }

    private func schedule(items: [[String: Any]]) {
        center.getNotificationSettings { s in
            switch s.authorizationStatus {
            case .authorized, .provisional, .ephemeral:
                self.push(status: "granted")
                self.replacePending(with: items)
            case .notDetermined:
                // ask only once there is really something to remind about
                guard !items.isEmpty else { self.push(status: "default"); return }
                self.requestAuthorization { ok in if ok { self.replacePending(with: items) } }
            default:
                self.push(status: "denied")
            }
        }
    }

    private func replacePending(with items: [[String: Any]]) {
        center.getPendingNotificationRequests { pending in
            let old = pending.map(\.identifier).filter { $0.hasPrefix(self.prefix) }
            self.center.removePendingNotificationRequests(withIdentifiers: old)
            let now = Date().timeIntervalSince1970
            let upcoming = items.compactMap { it -> (String, String, String, Double, String)? in
                guard let id = it["id"] as? String, let at = (it["at"] as? NSNumber)?.doubleValue, at > now + 1 else { return nil }
                return (id, it["title"] as? String ?? L("Событие"), it["body"] as? String ?? "", at, it["route"] as? String ?? "#/p/calendar")
            }.sorted { $0.3 < $1.3 }.prefix(self.maxPending)
            for (id, title, body, at, route) in upcoming {
                self.add(id: self.prefix + id, title: title, body: body, in: at - now, info: ["eventId": id, "route": route])
            }
        }
    }

    private func add(id: String, title: String, body: String, in seconds: TimeInterval, info: [String: Any]) {
        let c = UNMutableNotificationContent()
        c.title = title
        c.body = body
        c.sound = .default
        c.threadIdentifier = "gomini.calendar"
        c.userInfo = info
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: max(1, seconds), repeats: false)
        center.add(UNNotificationRequest(identifier: id, content: c, trigger: trigger))
    }

    /// Something that happened just now: a message, a friend request. A newer one from the same chat replaces the older.
    private func notify(_ m: [String: Any]) {
        guard let title = m["title"] as? String, !title.isEmpty else { return }
        let id = (m["id"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? UUID().uuidString
        let show = {
            let c = UNMutableNotificationContent()
            c.title = title
            c.body = m["body"] as? String ?? ""
            c.sound = .default
            c.threadIdentifier = "gomini.people"
            c.userInfo = ["route": m["route"] as? String ?? "#/people"]
            self.center.add(UNNotificationRequest(identifier: "gomini.now." + id, content: c, trigger: nil))
        }
        center.getNotificationSettings { s in
            switch s.authorizationStatus {
            case .authorized, .provisional, .ephemeral: show()
            case .notDetermined: self.requestAuthorization { ok in if ok { show() } }
            default: self.push(status: "denied")
            }
        }
    }

    private func setBadge(_ n: Int) {
        #if os(macOS)
        DispatchQueue.main.async { NSApp.dockTile.badgeLabel = n > 0 ? String(n) : nil }
        #else
        center.setBadgeCount(max(0, n)) { _ in }
        #endif
    }

    private func test() {
        center.getNotificationSettings { s in
            let go = {
                self.add(id: "gomini.test", title: "GOMINI STUDIO", body: L("Уведомления работают ✦ Так будут приходить напоминания о задачах."), in: 5, info: [:])
            }
            switch s.authorizationStatus {
            case .authorized, .provisional, .ephemeral: go()
            case .notDetermined: self.requestAuthorization { ok in if ok { go() } }
            default: self.push(status: "denied")
            }
        }
    }

    // MARK: haptics

    private func haptic(_ kind: String) {
        DispatchQueue.main.async {
            #if os(iOS)
            let g = UINotificationFeedbackGenerator()
            g.prepare()
            g.notificationOccurred(kind == "warning" ? .warning : .success)
            #else
            NSHapticFeedbackManager.defaultPerformer.perform(.levelChange, performanceTime: .now)
            #endif
        }
    }

    // MARK: UNUserNotificationCenterDelegate

    /// Show banners even while the app is in front.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list, .sound])
    }

    /// A tap opens the place the notification is about. If the page is still loading, it opens once the page says hello.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        let raw = response.notification.request.content.userInfo["route"] as? String ?? "#/p/calendar"
        let route = raw.range(of: "^#/[A-Za-z0-9_/-]{1,120}$", options: .regularExpression) != nil ? raw : "#/p/calendar"
        DispatchQueue.main.async {
            self.pending = route
            #if os(macOS)
            NSApp.activate(ignoringOtherApps: true)
            #endif
            if let web = self.web, !web.isLoading, web.url != nil { self.openPending() }
        }
        completionHandler()
    }

    private var pending: String?
    private func openPending() {
        DispatchQueue.main.async {
            guard let route = self.pending, let web = self.web else { return }
            self.pending = nil
            web.evaluateJavaScript("location.hash = '\(route)'", completionHandler: nil)
        }
    }
}
