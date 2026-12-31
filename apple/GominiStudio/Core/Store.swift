import Foundation

/// Swift port of server/db.mjs — the same SQLite schema, so the database file is interchangeable with the Node version.
final class Store {
    let db: SQLiteDB
    let dataDir: URL
    let mediaDir: URL

    init(dataDir: URL) throws {
        self.dataDir = dataDir
        mediaDir = dataDir.appendingPathComponent("media", isDirectory: true)
        try FileManager.default.createDirectory(at: mediaDir, withIntermediateDirectories: true)
        db = try SQLiteDB(path: dataDir.appendingPathComponent("studio.db").path)
        db.exec("""
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS pages (
          id TEXT PRIMARY KEY, parent_id TEXT, kind TEXT NOT NULL DEFAULT 'page', db_id TEXT,
          title TEXT NOT NULL DEFAULT '', icon TEXT, cover TEXT, props TEXT NOT NULL DEFAULT '{}',
          content TEXT NOT NULL DEFAULT '[]', text TEXT NOT NULL DEFAULT '', special TEXT, hub INTEGER NOT NULL DEFAULT 0,
          sort REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, trashed_at TEXT);
        CREATE INDEX IF NOT EXISTS pages_parent ON pages(parent_id);
        CREATE INDEX IF NOT EXISTS pages_db ON pages(db_id);
        CREATE TABLE IF NOT EXISTS databases (id TEXT PRIMARY KEY, schema TEXT NOT NULL DEFAULT '[]', views TEXT NOT NULL DEFAULT '[]', settings TEXT NOT NULL DEFAULT '{}');
        CREATE TABLE IF NOT EXISTS metrics (entity_id TEXT NOT NULL, date TEXT NOT NULL, key TEXT NOT NULL, value REAL, PRIMARY KEY (entity_id, date, key));
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE IF NOT EXISTS tombstones (id TEXT PRIMARY KEY, at TEXT NOT NULL);
        """)
        for (t, c) in [("databases", "updated_at"), ("metrics", "updated_at"), ("settings", "updated_at")] {
            let cols = db.query("PRAGMA table_info(\(t))").compactMap { $0.str("name") }
            if !cols.contains(c) { db.exec("ALTER TABLE \(t) ADD COLUMN \(c) TEXT NOT NULL DEFAULT '1970-01-01T00:00:00.000Z'") }
        }
    }

    var isEmpty: Bool { (db.one("SELECT COUNT(*) c FROM pages")?["c"] as? Int ?? 0) == 0 }

    func seedFromBundle() {
        guard isEmpty, let url = Bundle.main.url(forResource: "seed-\(Lang.current)", withExtension: "json"),
              let data = try? Data(contentsOf: url), let j = JSON.obj(data) as? [String: Any] else { return }
        let t = Clock.now()
        db.transaction {
            for p in j["pages"] as? [Row] ?? [] {
                var p = p; p["created_at"] = t; p["updated_at"] = t
                insertPageRow(p)
            }
            for d in j["databases"] as? [Row] ?? [] {
                db.run("INSERT OR REPLACE INTO databases(id, schema, views, settings, updated_at) VALUES(?,?,?,?,?)", d["id"], d["schema"], d["views"], d["settings"], t)
            }
        }
        var s: [String: Any] = [:]
        for r in j["settings"] as? [Row] ?? [] { if let k = r.str("key") { s[k] = JSON.parse(r["value"]) } }
        setSettings(s)
    }

    // MARK: settings
    static let deviceLocalKeys: Set<String> = ["syncCode", "pairedMac", "deviceSync", "cloudSync", "lastSync", "lastSyncLog"]

    func settings() -> [String: Any] {
        var out: [String: Any] = ["currency": "₽", "ownerName": "", "syncHours": 6]
        for r in db.query("SELECT key, value FROM settings") { if let k = r.str("key") { out[k] = JSON.parse(r["value"]) ?? r["value"] } }
        return out
    }

    func setSettings(_ patch: [String: Any]) {
        let t = Clock.now()
        for (k, v) in patch {
            db.run("INSERT INTO settings(key, value, updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", k, JSON.string(v), t)
        }
        applyZone()
    }

    /// Every date in the app follows the zone chosen in Settings (it can also arrive from another device).
    func applyZone() {
        let s = settings()
        StudioClock.pin(s["timezone"] as? String)
        Lang.pin(s["lang"] as? String)
    }

    // MARK: pages
    private func rowToPage(_ r: Row, full: Bool = true) -> [String: Any] {
        var p: [String: Any] = [
            "id": r["id"] ?? NSNull(), "parent_id": r["parent_id"] ?? NSNull(), "kind": r["kind"] ?? "page", "db_id": r["db_id"] ?? NSNull(),
            "title": r["title"] ?? "", "icon": r["icon"] ?? NSNull(), "cover": r["cover"] ?? NSNull(),
            "props": JSON.parse(r["props"]) ?? [String: Any](), "special": r["special"] ?? NSNull(),
            "hub": (r["hub"] as? Int ?? 0) == 1, "sort": r["sort"] ?? 0,
            "created_at": r["created_at"] ?? NSNull(), "updated_at": r["updated_at"] ?? NSNull(), "trashed_at": r["trashed_at"] ?? NSNull(),
        ]
        if full { p["content"] = JSON.parse(r["content"]) ?? [Any]() }
        return p
    }

    func getPage(_ id: String, full: Bool = true) -> [String: Any]? {
        db.one("SELECT * FROM pages WHERE id = ?", id).map { rowToPage($0, full: full) }
    }

    func tree() -> [[String: Any]] {
        db.query("SELECT id, parent_id, kind, title, icon, cover, special, hub, sort, props, updated_at FROM pages WHERE kind != 'row' AND trashed_at IS NULL ORDER BY sort, created_at").map { rowToPage($0, full: false) }
    }

    func hubs() -> [[String: Any]] {
        db.query("SELECT id, parent_id, kind, title, icon, cover, special, hub, sort, props, updated_at FROM pages WHERE hub = 1 AND trashed_at IS NULL ORDER BY sort").map { rowToPage($0, full: false) }
    }

    func insertPageRow(_ p: Row) {
        db.run("""
        INSERT OR REPLACE INTO pages(id, parent_id, kind, db_id, title, icon, cover, props, content, text, special, hub, sort, created_at, updated_at, trashed_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        """, p["id"], p["parent_id"], p["kind"] ?? "page", p["db_id"], p["title"] ?? "", p["icon"], p["cover"], p["props"] ?? "{}", p["content"] ?? "[]",
               p["text"] ?? "", p["special"], p["hub"] ?? 0, p["sort"] ?? 0, p["created_at"], p["updated_at"], p["trashed_at"])
    }

    @discardableResult
    func createPage(_ b: [String: Any]) -> [String: Any] {
        let id = (b["id"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? newId()
        let kind = b.str("kind") ?? "page"
        let dbId = b["db_id"] as? String
        let parent = b["parent_id"] as? String
        var sort = b.num("sort")
        if sort == nil {
            let m = dbId != nil
                ? db.one("SELECT MAX(sort) m FROM pages WHERE db_id = ?", dbId)
                : db.one("SELECT MAX(sort) m FROM pages WHERE parent_id IS ? AND kind != 'row'", parent)
            sort = (toDouble(m?["m"]) ?? 0) + 1
        }
        let props = b["props"] as? [String: Any] ?? [:]
        let content = b["content"] as? [Any] ?? []
        let t = Clock.now()
        insertPageRow([
            "id": id, "parent_id": parent as Any, "kind": kind, "db_id": dbId as Any, "title": b.str("title") ?? "",
            "icon": b["icon"] is String ? b["icon"]! : NSNull(), "cover": b["cover"] is String ? b["cover"]! : NSNull(),
            "props": JSON.string(props), "content": JSON.string(content), "text": Store.plainText(content),
            "special": b["special"] is String ? b["special"]! : NSNull(), "hub": (b["hub"] as? Bool ?? false) ? 1 : 0, "sort": sort!,
            "created_at": t, "updated_at": t, "trashed_at": NSNull(),
        ])
        if kind == "database" { db.run("INSERT OR IGNORE INTO databases(id, updated_at) VALUES(?, ?)", id, t) }
        if let dbId { trackMetrics(dbId, id, props) }
        return getPage(id)!
    }

    func updatePage(_ id: String, _ patch: [String: Any]) -> [String: Any]? {
        guard let cur = getPage(id) else { return nil }
        var sets: [String] = [], vals: [Any?] = []
        for k in ["title", "icon", "cover", "parent_id", "sort", "special"] where patch.keys.contains(k) {
            sets.append("\(k) = ?"); let v = patch[k]; vals.append(v is NSNull ? nil : v)
        }
        if let hub = patch["hub"] { sets.append("hub = ?"); vals.append((hub as? Bool ?? false) ? 1 : 0) }
        if let pp = patch["props"] as? [String: Any] {
            var props = cur["props"] as? [String: Any] ?? [:]
            for (k, v) in pp { if v is NSNull { props.removeValue(forKey: k) } else { props[k] = v } }
            sets.append("props = ?"); vals.append(JSON.string(props))
            if let dbId = cur["db_id"] as? String { trackMetrics(dbId, id, pp) }
        }
        if let content = patch["content"] as? [Any] {
            sets.append("content = ?"); vals.append(JSON.string(content))
            sets.append("text = ?"); vals.append(Store.plainText(content))
        }
        if sets.isEmpty { return cur }
        sets.append("updated_at = ?"); vals.append(Clock.now())
        vals.append(id)
        db.runArgs("UPDATE pages SET \(sets.joined(separator: ", ")) WHERE id = ?", vals)
        return getPage(id)
    }

    private func descendants(_ id: String) -> [String] {
        var ids = [id]; var i = 0
        while i < ids.count {
            for r in db.query("SELECT id FROM pages WHERE parent_id = ? OR db_id = ?", ids[i], ids[i]) { if let x = r.str("id") { ids.append(x) } }
            i += 1
        }
        return ids
    }

    func trashPage(_ id: String) -> [String] {
        let t = Clock.now(); let ids = descendants(id)
        for i in ids { db.run("UPDATE pages SET trashed_at = ?, updated_at = ? WHERE id = ? AND trashed_at IS NULL", i == id ? t : t + "#", t, i) }
        return ids
    }

    func restorePage(_ id: String) -> [String] {
        let ids = descendants(id); let t = Clock.now()
        for i in ids { db.run("UPDATE pages SET trashed_at = NULL, updated_at = ? WHERE id = ?", t, i) }
        return ids
    }

    func deleteForever(_ id: String) -> [String] {
        let ids = descendants(id); let t = Clock.now()
        for i in ids {
            db.run("DELETE FROM pages WHERE id = ?", i)
            db.run("DELETE FROM databases WHERE id = ?", i)
            db.run("DELETE FROM metrics WHERE entity_id = ?", i)
            db.run("INSERT OR REPLACE INTO tombstones(id, at) VALUES(?, ?)", i, t)
        }
        return ids
    }

    func trashList() -> [Row] {
        db.query("SELECT id, parent_id, kind, db_id, title, icon, trashed_at FROM pages WHERE trashed_at IS NOT NULL AND trashed_at NOT LIKE '%#' ORDER BY trashed_at DESC")
    }

    func search(_ q: String) -> [Row] {
        let like = "%\(q)%"
        return db.query("""
        SELECT p.id, p.kind, p.db_id, p.title, p.icon, p.parent_id, d.title AS db_title,
          substr(p.text, max(1, instr(lower(p.text), lower(?)) - 40), 120) AS snippet
        FROM pages p LEFT JOIN pages d ON d.id = p.db_id
        WHERE p.trashed_at IS NULL AND (p.title LIKE ? OR p.text LIKE ? OR p.props LIKE ?)
        ORDER BY (p.title LIKE ?) DESC, p.updated_at DESC LIMIT 30
        """, q, like, like, like, like)
    }

    // MARK: databases
    func getDb(_ id: String) -> [String: Any]? {
        guard let r = db.one("SELECT * FROM databases WHERE id = ?", id) else { return nil }
        return ["id": id, "schema": JSON.parse(r["schema"]) ?? [Any](), "views": JSON.parse(r["views"]) ?? [Any](), "settings": JSON.parse(r["settings"]) ?? [String: Any]()]
    }

    @discardableResult
    func setDb(_ id: String, _ patch: [String: Any]) -> [String: Any]? {
        guard let cur = getDb(id) else { return nil }
        let t = Clock.now()
        db.run("UPDATE databases SET schema = ?, views = ?, settings = ?, updated_at = ? WHERE id = ?",
               JSON.string(patch["schema"] ?? cur["schema"]!), JSON.string(patch["views"] ?? cur["views"]!), JSON.string(patch["settings"] ?? cur["settings"]!), t, id)
        db.run("UPDATE pages SET updated_at = ? WHERE id = ?", t, id)
        return getDb(id)
    }

    func schema(_ dbId: String) -> [[String: Any]] { getDb(dbId)?["schema"] as? [[String: Any]] ?? [] }

    func rows(_ dbId: String) -> [[String: Any]] {
        var list = db.query("SELECT id, parent_id, kind, db_id, title, icon, cover, props, sort, created_at, updated_at, substr(text, 1, 160) AS text FROM pages WHERE db_id = ? AND trashed_at IS NULL ORDER BY sort, created_at", dbId)
            .map { r -> [String: Any] in var p = rowToPage(r, full: false); p["excerpt"] = r["text"] ?? ""; return p }
        for prop in schema(dbId) where prop.str("type") == "progress" {
            guard let other = prop.str("db"), let rel = prop.str("rel"), let done = prop.str("done"), let pid = prop.str("id") else { continue }
            let others = db.query("SELECT props FROM pages WHERE db_id = ? AND trashed_at IS NULL", other).compactMap { JSON.parse($0["props"]) as? [String: Any] }
            for i in list.indices {
                let rid = list[i]["id"] as? String ?? ""
                let linked = others.filter { ($0[rel] as? [String] ?? []).contains(rid) }
                let d = linked.filter { ($0[done] as? Bool) == true }.count
                var props = list[i]["props"] as? [String: Any] ?? [:]
                props[pid] = ["done": d, "total": linked.count]
                list[i]["props"] = props
            }
        }
        return list
    }

    func fullDatabase(_ id: String) -> [String: Any]? {
        guard var page = getPage(id), page["kind"] as? String == "database", let meta = getDb(id) else { return nil }
        for (k, v) in meta { page[k] = v }
        page["rows"] = rows(id)
        return page
    }

    func findDb(_ ref: String) -> String? {
        if let r = db.one("SELECT id FROM pages WHERE id = ? AND kind = 'database'", ref) { return r.str("id") }
        return db.one("SELECT id FROM pages WHERE kind = 'database' AND trashed_at IS NULL AND lower(title) = lower(?)", ref)?.str("id")
    }

    func special(_ name: String) -> String? { db.one("SELECT id FROM pages WHERE special = ? AND trashed_at IS NULL", name)?.str("id") }

    // MARK: metrics
    private func trackMetrics(_ dbId: String, _ rowId: String, _ props: [String: Any]) {
        let track = (getDb(dbId)?["settings"] as? [String: Any])?["track"] as? [String] ?? []
        let day = Clock.day(), t = Clock.now()
        for key in track {
            guard let v = props[key], !isEmptyValue(v), let n = toDouble(v), n.isFinite else { continue }
            db.run("INSERT INTO metrics(entity_id, date, key, value, updated_at) VALUES(?,?,?,?,?) ON CONFLICT(entity_id, date, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", rowId, day, key, n, t)
        }
    }

    func logMetric(_ entity: String, _ key: String, _ value: Double, date: String? = nil) {
        db.run("INSERT INTO metrics(entity_id, date, key, value, updated_at) VALUES(?,?,?,?,?) ON CONFLICT(entity_id, date, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
               entity, date ?? Clock.day(), key, value, Clock.now())
    }

    func metricsFor(_ ids: [String], _ key: String) -> [Row] {
        if ids.isEmpty { return [] }
        let qs = ids.map { _ in "?" }.joined(separator: ",")
        return db.queryArgs("SELECT entity_id, date, key, value FROM metrics WHERE entity_id IN (\(qs)) AND key = ? ORDER BY date", ids + [key])
    }

    // MARK: props resolution (names -> ids, auto-create options)
    func resolveRowProps(_ dbId: String, _ props: [String: Any]) -> [String: Any] {
        var schema = self.schema(dbId)
        var out: [String: Any] = [:]
        var changed = false
        let colors = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "pink", "red"]
        for (k, v) in props {
            guard let i = schema.firstIndex(where: { $0.str("id") == k }) ?? schema.firstIndex(where: { ($0.str("name") ?? "").lowercased() == k.lowercased() }) else { continue }
            let p = schema[i]; let type = p.str("type") ?? "text"; let pid = p.str("id")!
            if type == "title" { continue }
            out[pid] = v
            if (type == "select" || type == "multi_select"), !isEmptyValue(v) {
                var opts = p["options"] as? [[String: Any]] ?? []
                for val in (v as? [Any] ?? [v]) {
                    let name = "\(val)"
                    if !opts.contains(where: { $0.str("name") == name }) { opts.append(["id": name, "name": name, "color": colors[opts.count % colors.count]]); changed = true }
                }
                schema[i]["options"] = opts
            }
            if type == "number", !isEmptyValue(v) { out[pid] = toDouble(v) ?? v }
            if type == "relation", !isEmptyValue(v), !(v is [Any]) { out[pid] = [v] }
        }
        if changed { setDb(dbId, ["schema": schema]) }
        return out
    }

    // MARK: text
    static func plainText(_ blocks: [Any]) -> String {
        var parts: [String] = []
        func inline(_ c: Any?) -> String {
            guard let arr = c as? [Any] else { return (c as? String) ?? "" }
            return arr.map { item -> String in
                guard let d = item as? [String: Any] else { return "" }
                if d.str("type") == "link" { return inline(d["content"]) }
                return d.str("text") ?? ""
            }.joined()
        }
        func walk(_ bs: [Any]) {
            for b in bs {
                guard let d = b as? [String: Any] else { continue }
                let t = inline(d["content"]); if !t.isEmpty { parts.append(t) }
                walk(d["children"] as? [Any] ?? [])
            }
        }
        walk(blocks)
        return parts.joined(separator: " ")
    }
}
