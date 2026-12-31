import Foundation

/// Code shared by the app and the Calendar widget (both targets compile this file).
/// The data path is entirely inside GOMINI Studio: the app writes a snapshot of ITS OWN calendar
/// (databases «События» / «Задачи» …) into the App Group container, the widget reads it from there.
/// Taps in the widget are written to a queue in the same container, and the app applies them to its database.

enum GominiShared {
    static let group = "group.com.gomini.studio"
    static let scheme = "gomini"
    static let darwinPing = "com.gomini.studio.widget.action"

    static var directory: URL {
        let fm = FileManager.default
        if let u = fm.containerURL(forSecurityApplicationGroupIdentifier: group) {
            try? fm.createDirectory(at: u, withIntermediateDirectories: true)
            // NB: do not test with isWritableFile — on iOS it answers "false" for a perfectly writable group container
            if fm.fileExists(atPath: u.path) { return u }
        }
        // unsigned / simulator builds without the entitlement still work (app and widget just don't share data)
        let u = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("GOMINI Widget", isDirectory: true)
        try? fm.createDirectory(at: u, withIntermediateDirectories: true)
        return u
    }
}

// MARK: - The studio clock: the zone chosen in Settings, or the device's own. Every date in the app and the widget goes through it.

enum StudioClock {
    private static let lock = NSLock()
    private static var pinned: TimeZone?
    private static var cached: Calendar?

    /// IANA name from Settings; nil, empty or unknown = same as the device.
    static func pin(_ name: String?) {
        lock.lock(); defer { lock.unlock() }
        pinned = name.flatMap { $0.isEmpty ? nil : TimeZone(identifier: $0) }
        cached = nil
    }
    static var pinnedName: String? { lock.lock(); defer { lock.unlock() }; return pinned?.identifier }
    static var tz: TimeZone { cal.timeZone }
    static var cal: Calendar {
        lock.lock(); defer { lock.unlock() }
        let zone = pinned ?? TimeZone.current
        if let c = cached, c.timeZone == zone { return c }
        var c = Calendar(identifier: .gregorian)
        c.timeZone = zone
        c.firstWeekday = 2
        cached = c
        return c
    }

    static func ymd(_ d: Date) -> String {
        let c = cal.dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }
    static func today(_ now: Date = Date()) -> String { ymd(now) }

    static func parts(_ s: String) -> (y: Int, m: Int, d: Int)? {
        let p = s.prefix(10).split(separator: "-").compactMap { Int($0) }
        return p.count == 3 ? (p[0], p[1], p[2]) : nil
    }
    static func startOfDay(_ s: String) -> Date? {
        guard let p = parts(s) else { return nil }
        return cal.date(from: DateComponents(timeZone: tz, year: p.y, month: p.m, day: p.d))
    }
    static func addDays(_ s: String, _ n: Int) -> String {
        guard let d = startOfDay(s), let r = cal.date(byAdding: .day, value: n, to: d) else { return s }
        return ymd(r)
    }
    static func monthStart(_ s: String) -> String {
        guard let p = parts(s) else { return s }
        return String(format: "%04d-%02d-01", p.y, p.m)
    }
    static func addMonths(_ s: String, _ n: Int) -> String {
        guard let d = startOfDay(monthStart(s)), let r = cal.date(byAdding: .month, value: n, to: d) else { return s }
        return ymd(r)
    }
    static func daysInMonth(_ s: String) -> Int {
        guard let d = startOfDay(monthStart(s)) else { return 30 }
        return cal.range(of: .day, in: .month, for: d)?.count ?? 30
    }
    /// 0 = Monday … 6 = Sunday
    static func weekday(_ s: String) -> Int {
        guard let d = startOfDay(s) else { return 0 }
        return (cal.component(.weekday, from: d) + 5) % 7
    }
    static func hourMinute(_ d: Date) -> (h: Int, m: Int) {
        let c = cal.dateComponents([.hour, .minute], from: d)
        return (c.hour ?? 0, c.minute ?? 0)
    }
    /// "2:30 PM" / "9 AM" — the app shows 12-hour times
    static func t12(_ d: Date) -> String {
        let (h, m) = hourMinute(d)
        return "\(h % 12 == 0 ? 12 : h % 12)\(m == 0 ? "" : String(format: ":%02d", m)) \(h < 12 ? "AM" : "PM")"
    }

    /// Stored value → (instant, allDay). "YYYY-MM-DD" = all day; ISO with zone = absolute instant;
    /// a timed value WITHOUT a zone ("2026-12-12T15:00") is wall-clock time on the studio clock.
    static func parse(_ raw: String) -> (date: Date, allDay: Bool)? {
        let s = raw.trimmingCharacters(in: .whitespaces)
        if s.count < 10 { return nil }
        if s.count == 10 { return startOfDay(s).map { ($0, true) } }
        let timePart = s.dropFirst(10)
        let zoned = timePart.hasSuffix("Z") || timePart.hasSuffix("z") || timePart.range(of: #"[+-]\d{2}(:?\d{2})?$"#, options: .regularExpression) != nil
        if zoned {
            let f = ISO8601DateFormatter()
            f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            if let d = f.date(from: s) { return (d, false) }
            f.formatOptions = [.withInternetDateTime]
            return f.date(from: s).map { ($0, false) }
        }
        guard let p = parts(s) else { return nil }
        let t = timePart.dropFirst().split(whereSeparator: { ":.".contains($0) }).compactMap { Int($0) }
        let c = DateComponents(timeZone: tz, year: p.y, month: p.m, day: p.d, hour: t.first ?? 0, minute: t.count > 1 ? t[1] : 0, second: t.count > 2 ? t[2] : 0)
        return cal.date(from: c).map { ($0, false) }
    }

    /// "December" / "31 December" / "Thu", written the way the language does it
    static func month(_ s: String) -> String { startOfDay(s).map { let t = Lang.date("LLLL", $0); return t.prefix(1).uppercased() + t.dropFirst() } ?? s }
    static func dayMonth(_ s: String) -> String { startOfDay(s).map { Lang.date("dMMMM", $0) } ?? s }
    static func weekdayShort(_ s: String) -> String { startOfDay(s).map { Lang.date("EEE", $0) } ?? s }
    static func weekdayLong(_ s: String) -> String { startOfDay(s).map { Lang.date("EEEE", $0) } ?? s }
}

// MARK: - Model

/// One calendar entry (an event, or a dated row of another database such as a task).
struct WItem: Codable, Hashable, Identifiable {
    var db: String          // database id: "events", "tasks", …
    var row: String         // row id
    var title: String
    var day: String         // first day, YYYY-MM-DD on the studio clock
    var endDay: String      // last day (multi-day all-day events)
    var allDay: Bool
    var start: Double       // epoch seconds
    var end: Double
    var cal: String         // calendar / layer name
    var color: String       // colour key, see Pal
    var done: Bool
    var doneProp: String?   // checkbox property that "done" writes to; nil = cannot be ticked

    var id: String { db + ":" + row }
    var canDone: Bool { doneProp != nil }
    var startDate: Date { Date(timeIntervalSince1970: start) }
    var endDate: Date { Date(timeIntervalSince1970: end) }
    func covers(_ d: String) -> Bool { allDay ? (d >= day && d <= endDay) : d == day }
}

struct WSnapshot: Codable, Equatable {
    var items: [WItem]
    var from: String
    var to: String
    var zone: String?       // zone pinned in Settings, nil = the device's own
    var lang: String?       // language of the app
}

/// What the widget remembers between taps (selected day, month shown in the large widget).
struct WState: Codable {
    var selected: String
    var month: String
    var setAt: Double
}

/// A tick made in the widget, waiting for the app to write it into the real database.
struct WAction: Codable, Identifiable {
    var id: String
    var db: String
    var row: String
    var prop: String
    var done: Bool
    var at: Double
}

// MARK: - Storage in the App Group container (guarded by flock: the app and the widget are separate processes)

enum WStore {
    private static func url(_ n: String) -> URL { GominiShared.directory.appendingPathComponent(n) }

    static func locked<T>(_ body: () -> T) -> T {
        let fd = open(url(".lock").path, O_CREAT | O_RDWR, 0o644)
        if fd >= 0 { flock(fd, LOCK_EX) }
        defer { if fd >= 0 { flock(fd, LOCK_UN); close(fd) } }
        return body()
    }

    private static func read<T: Decodable>(_ n: String, _ t: T.Type) -> T? {
        guard let d = try? Data(contentsOf: url(n)) else { return nil }
        return try? JSONDecoder().decode(t, from: d)
    }
    private static func write<T: Encodable>(_ n: String, _ v: T) {
        if let d = try? JSONEncoder().encode(v) { try? d.write(to: url(n), options: .atomic) }
    }

    static func snapshot() -> WSnapshot? { locked { read("calendar.json", WSnapshot.self) } }
    @discardableResult
    static func saveSnapshot(_ s: WSnapshot) -> Bool {
        locked {
            if read("calendar.json", WSnapshot.self) == s { return false }
            write("calendar.json", s); return true
        }
    }
    /// Optimistic tick: the widget shows the new state at once, the real write follows in the app.
    static func setDone(_ key: String, _ done: Bool) {
        locked {
            guard var s = read("calendar.json", WSnapshot.self), let i = s.items.firstIndex(where: { $0.id == key }) else { return }
            s.items[i].done = done
            write("calendar.json", s)
        }
    }

    static func state() -> WState? { locked { read("state.json", WState.self) } }
    static func saveState(_ s: WState) { locked { write("state.json", s) } }

    static func enqueue(_ a: WAction) {
        locked {
            var q = read("queue.json", [WAction].self) ?? []
            q.removeAll { $0.db == a.db && $0.row == a.row && $0.prop == a.prop }   // the last tick wins
            q.append(a)
            write("queue.json", q)
        }
    }
    static func pending() -> [WAction] { locked { read("queue.json", [WAction].self) ?? [] } }
    static func removeActions(_ ids: Set<String>) {
        locked {
            let q = (read("queue.json", [WAction].self) ?? []).filter { !ids.contains($0.id) }
            write("queue.json", q)
        }
    }

    /// Wakes the app if it is running (instant write-through); otherwise it picks the queue up on the next launch.
    static func pingApp() {
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName(GominiShared.darwinPing as CFString), nil, nil, true)
    }
}
