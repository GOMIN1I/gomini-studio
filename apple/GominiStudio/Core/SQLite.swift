import Foundation
import SQLite3

private let SQLITE_TRANSIENT = unsafeBitCast(-1, to: sqlite3_destructor_type.self)

typealias Row = [String: Any]

/// Minimal thread-safe SQLite wrapper. Every call takes the same lock, so the store can be used from any queue.
final class SQLiteDB {
    private var db: OpaquePointer?
    let lock = NSRecursiveLock()

    init(path: String) throws {
        if sqlite3_open_v2(path, &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil) != SQLITE_OK {
            throw NSError(domain: "sqlite", code: 1, userInfo: [NSLocalizedDescriptionKey: "Cannot open \(path)"])
        }
        sqlite3_busy_timeout(db, 4000)
    }
    deinit { sqlite3_close(db) }

    func exec(_ sql: String) {
        lock.lock(); defer { lock.unlock() }
        var err: UnsafeMutablePointer<CChar>?
        if sqlite3_exec(db, sql, nil, nil, &err) != SQLITE_OK {
            NSLog("sqlite exec error: \(err.map { String(cString: $0) } ?? "?") — \(sql.prefix(120))")
            sqlite3_free(err)
        }
    }

    private func prepare(_ sql: String, _ args: [Any?]) -> OpaquePointer? {
        var st: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &st, nil) == SQLITE_OK else {
            NSLog("sqlite prepare error: \(String(cString: sqlite3_errmsg(db))) — \(sql.prefix(160))")
            return nil
        }
        for (i, raw) in args.enumerated() {
            let idx = Int32(i + 1)
            let a = unwrapAny(raw)
            switch a {
            case nil, is NSNull: sqlite3_bind_null(st, idx)
            case let v as Bool: sqlite3_bind_int64(st, idx, v ? 1 : 0)
            case let v as Int: sqlite3_bind_int64(st, idx, Int64(v))
            case let v as Int64: sqlite3_bind_int64(st, idx, v)
            case let v as Double: sqlite3_bind_double(st, idx, v)
            case let v as NSNumber:
                if CFNumberIsFloatType(v) { sqlite3_bind_double(st, idx, v.doubleValue) } else { sqlite3_bind_int64(st, idx, v.int64Value) }
            case let v as String: sqlite3_bind_text(st, idx, v, -1, SQLITE_TRANSIENT)
            default: sqlite3_bind_text(st, idx, String(describing: a!), -1, SQLITE_TRANSIENT)
            }
        }
        return st
    }

    @discardableResult
    func run(_ sql: String, _ args: Any?...) -> Int { runArgs(sql, args) }

    @discardableResult
    func runArgs(_ sql: String, _ args: [Any?]) -> Int {
        lock.lock(); defer { lock.unlock() }
        guard let st = prepare(sql, args) else { return 0 }
        defer { sqlite3_finalize(st) }
        let rc = sqlite3_step(st)
        if rc != SQLITE_DONE && rc != SQLITE_ROW { NSLog("sqlite step error: \(String(cString: sqlite3_errmsg(db))) — \(sql.prefix(160))") }
        return Int(sqlite3_changes(db))
    }

    func query(_ sql: String, _ args: Any?...) -> [Row] { queryArgs(sql, args) }

    func queryArgs(_ sql: String, _ args: [Any?]) -> [Row] {
        lock.lock(); defer { lock.unlock() }
        guard let st = prepare(sql, args) else { return [] }
        defer { sqlite3_finalize(st) }
        var out: [Row] = []
        while sqlite3_step(st) == SQLITE_ROW {
            var row = Row()
            for i in 0..<sqlite3_column_count(st) {
                let name = String(cString: sqlite3_column_name(st, i))
                switch sqlite3_column_type(st, i) {
                case SQLITE_INTEGER: row[name] = Int(sqlite3_column_int64(st, i))
                case SQLITE_FLOAT: row[name] = sqlite3_column_double(st, i)
                case SQLITE_TEXT: row[name] = String(cString: sqlite3_column_text(st, i))
                case SQLITE_BLOB: row[name] = NSNull()
                default: row[name] = NSNull()
                }
            }
            out.append(row)
        }
        return out
    }

    func one(_ sql: String, _ args: Any?...) -> Row? { queryArgs(sql, args).first }

    func transaction(_ body: () -> Void) {
        lock.lock(); defer { lock.unlock() }
        exec("BEGIN")
        body()
        exec("COMMIT")
    }
}

/// Flattens Optional values that were boxed into Any (e.g. `String? as Any`).
func unwrapAny(_ v: Any?) -> Any? {
    guard let v else { return nil }
    let m = Mirror(reflecting: v)
    if m.displayStyle == .optional { return m.children.first.flatMap { unwrapAny($0.value) } }
    return v
}

// MARK: - JSON helpers

enum JSON {
    static func parse(_ s: Any?) -> Any? {
        guard let s = s as? String, let d = s.data(using: .utf8) else { return nil }
        return try? JSONSerialization.jsonObject(with: d, options: [.fragmentsAllowed])
    }
    static func data(_ v: Any) -> Data {
        (try? JSONSerialization.data(withJSONObject: v, options: [.fragmentsAllowed, .withoutEscapingSlashes])) ?? Data("null".utf8)
    }
    static func string(_ v: Any) -> String { String(data: data(v), encoding: .utf8) ?? "null" }
    static func obj(_ d: Data) -> Any? { try? JSONSerialization.jsonObject(with: d, options: [.fragmentsAllowed]) }
}

extension Dictionary where Key == String, Value == Any {
    func str(_ k: String) -> String? { self[k] as? String }
    func num(_ k: String) -> Double? {
        switch self[k] {
        case let v as Double: return v
        case let v as Int: return Double(v)
        case let v as NSNumber: return v.doubleValue
        case let v as String: return Double(v)
        default: return nil
        }
    }
}

func isEmptyValue(_ v: Any?) -> Bool {
    guard let v else { return true }
    if v is NSNull { return true }
    if let s = v as? String { return s.isEmpty }
    if let a = v as? [Any] { return a.isEmpty }
    return false
}

func toDouble(_ v: Any?) -> Double? {
    switch v {
    case let d as Double: return d
    case let i as Int: return Double(i)
    case let n as NSNumber: return n.doubleValue
    case let s as String: return Double(s.replacingOccurrences(of: ",", with: "."))
    default: return nil
    }
}

// MARK: - time

enum Clock {
    private static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        f.timeZone = TimeZone(identifier: "UTC")
        return f
    }()
    static func now() -> String { iso.string(from: Date()) }
    static func parse(_ s: String) -> Date? {
        if let d = iso.date(from: s) { return d }
        let f = ISO8601DateFormatter()
        return f.date(from: s)
    }
    static func day(_ d: Date = Date()) -> String {
        StudioClock.ymd(d)
    }
    static func shift(_ day: String, _ n: Int) -> String {
        let p = day.split(separator: "-").compactMap { Int($0) }
        var comps = DateComponents(); comps.year = p[0]; comps.month = p[1]; comps.day = p[2]; comps.hour = 12
        let cal = Calendar(identifier: .gregorian)
        let d = cal.date(from: comps)!
        let r = cal.date(byAdding: .day, value: n, to: d)!
        let c = cal.dateComponents([.year, .month, .day], from: r)
        return String(format: "%04d-%02d-%02d", c.year!, c.month!, c.day!)
    }
    static func shiftMonth(_ ym: String, _ n: Int) -> String {
        let p = ym.split(separator: "-").compactMap { Int($0) }
        var total = p[0] * 12 + (p[1] - 1) + n
        if total < 0 { total = 0 }
        return String(format: "%04d-%02d", total / 12, total % 12 + 1)
    }
}

func newId() -> String { String(UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased().prefix(16)) }
