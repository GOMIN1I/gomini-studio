import AppIntents
import WidgetKit

/// Buttons inside the widget. They run in the widget process, change what the widget shows at once and,
/// for ticks, leave a note in the shared queue that the app writes into its database.

private func update(_ change: (inout WState, String) -> Void) {
    let snap = WStore.snapshot()
    StudioClock.pin(snap?.zone); Lang.pin(snap?.lang)
    let today = StudioClock.today()
    var s = WStore.state() ?? WState(selected: today, month: StudioClock.monthStart(today), setAt: 0)
    if Date().timeIntervalSince1970 - s.setAt > stateLifetime { s = WState(selected: today, month: StudioClock.monthStart(today), setAt: 0) }
    change(&s, today)
    s.setAt = Date().timeIntervalSince1970
    WStore.saveState(s)
    WidgetCenter.shared.reloadTimelines(ofKind: GominiCalendarWidget.kind)
}

/// After this long without a tap the widget falls back to today.
let stateLifetime: TimeInterval = 4 * 3600

struct SelectDayIntent: AppIntent {
    static var title: LocalizedStringResource = "Choose a day"
    static var isDiscoverable: Bool { false }
    @Parameter(title: "Day") var day: String
    init() { day = "" }
    init(day: String) { self.day = day }
    func perform() async throws -> some IntentResult {
        update { s, _ in
            s.selected = day
            if StudioClock.monthStart(day) != s.month { s.month = StudioClock.monthStart(day) }
        }
        return .result()
    }
}

struct ShiftDayIntent: AppIntent {
    static var title: LocalizedStringResource = "Another day"
    static var isDiscoverable: Bool { false }
    @Parameter(title: "Shift") var delta: Int
    init() { delta = 1 }
    init(delta: Int) { self.delta = delta }
    func perform() async throws -> some IntentResult {
        update { s, _ in
            s.selected = StudioClock.addDays(s.selected, delta)
            s.month = StudioClock.monthStart(s.selected)
        }
        return .result()
    }
}

struct ShiftMonthIntent: AppIntent {
    static var title: LocalizedStringResource = "Another month"
    static var isDiscoverable: Bool { false }
    @Parameter(title: "Shift") var delta: Int
    init() { delta = 1 }
    init(delta: Int) { self.delta = delta }
    func perform() async throws -> some IntentResult {
        update { s, today in
            s.month = StudioClock.addMonths(s.month, delta)
            // the agenda follows the month: today if it is in it, otherwise the 1st
            s.selected = StudioClock.monthStart(today) == s.month ? today : s.month
        }
        return .result()
    }
}

struct TodayIntent: AppIntent {
    static var title: LocalizedStringResource = "Today"
    static var isDiscoverable: Bool { false }
    func perform() async throws -> some IntentResult {
        update { s, today in s.selected = today; s.month = StudioClock.monthStart(today) }
        return .result()
    }
}

struct ToggleDoneIntent: AppIntent {
    static var title: LocalizedStringResource = "Mark as done"
    static var isDiscoverable: Bool { false }
    @Parameter(title: "Item") var key: String
    init() { key = "" }
    init(key: String) { self.key = key }
    func perform() async throws -> some IntentResult {
        guard let it = WStore.snapshot()?.items.first(where: { $0.id == key }), let prop = it.doneProp else { return .result() }
        let next = !it.done
        WStore.setDone(key, next)
        WStore.enqueue(WAction(id: UUID().uuidString, db: it.db, row: it.row, prop: prop, done: next, at: Date().timeIntervalSince1970))
        WStore.pingApp()
        WidgetCenter.shared.reloadTimelines(ofKind: GominiCalendarWidget.kind)
        return .result()
    }
}
