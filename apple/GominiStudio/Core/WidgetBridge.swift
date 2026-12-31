import Foundation
#if os(iOS)
import WidgetKit
import WebKit

/// Feeds the iPhone Calendar widget from the app's own calendar (the «События» database and dated rows of other
/// databases, exactly the layers the in-app calendar shows). Nothing leaves the phone: the snapshot goes into
/// the App Group container; ticks made in the widget come back through a queue and are written into the database here,
/// so they sync to the Mac like any other edit.
final class WidgetBridge {
    static let shared = WidgetBridge()
    private let q = DispatchQueue(label: "gomini.widget", qos: .utility)
    private var scheduled: DispatchWorkItem?
    private var started = false
    private var reloadedOnce = false   // the first snapshot of every launch always refreshes the widget, even if unchanged
    /// gomini://calendar?day=…&new=1 received before the web UI was ready
    private var pendingOpen: (day: String?, new: Bool)?

    // the in-app calendar's own layers (see Calendar.jsx): events + dated rows whose date property is a deadline / "when" / publication
    private let calColors: [String: String] = ["Личное": "blue", "Работа": "orange", "Проекты": "red", "Семья": "purple", "Спорт": "green", "Учёба": "yellow", "Здоровье": "pink", "Дела": "gray"]
    private let layerColors = ["teal", "pink", "yellow", "green", "purple", "orange", "blue"]

    func start() {
        guard !started else { return }
        started = true
        CFNotificationCenterAddObserver(CFNotificationCenterGetDarwinNotifyCenter(), nil, { _, _, _, _, _ in
            WidgetBridge.shared.refresh(delay: 0.05)
        }, GominiShared.darwinPing as CFString, nil, .deliverImmediately)
        refresh(delay: 1.5)
    }

    /// Rebuild soon (changes arrive in bursts while syncing, so they are merged).
    func refresh(delay: TimeInterval = 0.8) {
        q.async {
            self.scheduled?.cancel()
            let w = DispatchWorkItem { self.rebuild() }
            self.scheduled = w
            self.q.asyncAfter(deadline: .now() + delay, execute: w)
        }
    }

    // MARK: ticks made in the widget → database
    private func drain() {
        guard let studio = Optional(Studio.shared), let store = studio.store else { return }
        let actions = WStore.pending()
        guard !actions.isEmpty else { return }
        var done = Set<String>(), touched: [String] = []
        for a in actions {
            guard store.getPage(a.row, full: false) != nil else { done.insert(a.id); continue }   // row was deleted meanwhile
            _ = store.updatePage(a.row, ["props": [a.prop: a.done]])
            done.insert(a.id); touched += [a.row, a.db]
        }
        WStore.removeActions(done)
        if !touched.isEmpty { studio.broadcast(Array(Set(touched)), origin: "widget") }
    }

    // MARK: snapshot
    private func rebuild() {
        guard let store = Studio.shared.store else { return }
        drain()
        let today = StudioClock.today()
        let from = StudioClock.addDays(today, -62), to = StudioClock.addDays(today, 125)   // ± a few months for the month grid
        var items: [WItem] = []

        func add(db: String, rows: [[String: Any]], dateProp: String, doneProp: String?, endProp: String?, calFor: ([String: Any]) -> (String, String)) {
            for r in rows {
                guard let id = r["id"] as? String else { continue }
                let props = r["props"] as? [String: Any] ?? [:]
                guard let raw = props[dateProp] as? String, let s = StudioClock.parse(raw) else { continue }
                let flagged = (props["allday"] as? Bool) == true
                let allDay = flagged || s.allDay
                var start = s.date, end: Date
                var day = StudioClock.ymd(start), endDay = day
                if allDay {
                    start = StudioClock.startOfDay(day) ?? start
                    end = start
                    if let e = endProp.flatMap({ props[$0] as? String }).flatMap(StudioClock.parse) {
                        let ed = StudioClock.ymd(e.date)
                        if ed > day { endDay = ed }
                    }
                } else {
                    if let e = endProp.flatMap({ props[$0] as? String }).flatMap(StudioClock.parse), e.date > start { end = e.date }
                    else { end = start.addingTimeInterval(db == "events" ? 3600 : 2700) }
                    day = StudioClock.ymd(start); endDay = day
                }
                if endDay < from || day > to { continue }
                let (cal, color) = calFor(props)
                let title = (r["title"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? L("Без названия")
                items.append(WItem(db: db, row: id, title: title, day: day, endDay: endDay, allDay: allDay, start: start.timeIntervalSince1970, end: end.timeIntervalSince1970,
                                   cal: cal, color: color, done: (doneProp.flatMap { props[$0] as? Bool }) ?? false, doneProp: doneProp))
            }
        }

        // events
        if store.getPage("events", full: false) != nil {
            add(db: "events", rows: store.rows("events"), dateProp: "start", doneProp: "done", endProp: "end") { p in
                let name = p["cal"] as? String ?? L("Личное")
                return (name, calColors.first { Lang.isWord($0.key, name) }?.value ?? "blue")
            }
        }
        // layers: every other database whose first date property is a deadline / "when" / publication date
        var li = 0
        for page in store.tree() where page["kind"] as? String == "database" && page["id"] as? String != "events" {
            guard let id = page["id"] as? String else { continue }
            let schema = store.schema(id)
            guard let dp = schema.first(where: { $0.str("type") == "date" && $0.str("id") != "synced" }),
                  let dpId = dp.str("id"), let dpName = dp.str("name"),
                  dpName.range(of: Lang.due, options: [.regularExpression, .caseInsensitive]) != nil else { continue }
            let done = schema.first(where: { $0.str("type") == "checkbox" && ($0.str("id") == "done" || ($0.str("name") ?? "").range(of: Lang.finished, options: [.regularExpression, .caseInsensitive]) != nil) })?.str("id")
            let color = layerColors[li % layerColors.count]; li += 1
            let name = page["title"] as? String ?? L("База")
            add(db: id, rows: store.rows(id), dateProp: dpId, doneProp: done, endProp: nil) { _ in (name, color) }
        }
        items.sort { ($0.start, $0.id) < ($1.start, $1.id) }
        if items.count > 700 { items = Array(items.prefix(700)) }

        if items.isEmpty, store.getPage("events", full: false) == nil, WStore.snapshot() == nil { return }   // fresh install: nothing synced yet
        let changed = WStore.saveSnapshot(WSnapshot(items: items, from: from, to: to, zone: StudioClock.pinnedName, lang: Lang.current))
        if changed || !reloadedOnce {
            reloadedOnce = true
            WidgetCenter.shared.reloadAllTimelines()
        }
    }

    // MARK: deep links from the widget  (gomini://calendar?day=2026-12-21&new=1)
    func open(_ url: URL) {
        guard url.scheme == GominiShared.scheme else { return }
        let c = URLComponents(url: url, resolvingAgainstBaseURL: false)
        let day = c?.queryItems?.first { $0.name == "day" }?.value
        pendingOpen = (day, c?.queryItems?.contains { $0.name == "new" } ?? false)
        flushOpen()
    }

    /// Hands a pending link to the web UI; called again when the page has finished loading.
    func flushOpen(on web: WKWebView? = Notifier.shared.web) {
        guard let o = pendingOpen, let web, Studio.shared.ready else { return }
        let safeDay = (o.day ?? "").range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil ? "'\(o.day!)'" : "null"
        let js = "location.hash = '#/p/calendar'; window.__gominiOpen = { day: \(safeDay), new: \(o.new) }; window.dispatchEvent(new Event('gomini-open'));"
        web.evaluateJavaScript(js) { [weak self] _, err in if err == nil { self?.pendingOpen = nil } }
    }
}
#else
final class WidgetBridge {
    static let shared = WidgetBridge()
    func start() {}
    func refresh(delay: TimeInterval = 0.8) {}
    func open(_ url: URL) {}
    func flushOpen(on web: Any? = nil) {}
}
#endif
