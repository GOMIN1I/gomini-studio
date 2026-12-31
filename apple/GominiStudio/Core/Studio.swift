import Foundation
import Network
#if os(macOS)
import AppKit
#endif

/// The app's engine: local data store + HTTP API on 127.0.0.1:4745 (same API as the Node server,
/// so the web UI and the Claude MCP server work unchanged) + device sync.
final class Studio {
    static let shared = Studio()
    #if os(macOS)
    static let port: UInt16 = 4745
    #else
    static let port: UInt16 = 4746   // own port, so the simulator can run next to the Mac app
    #endif
    static let syncPort: UInt16 = 4747
    static let bonjourType = "_gomini-sync._tcp"

    private(set) var store: Store!
    private(set) var stats: StatsSync!
    private(set) var device: DeviceSync!
    private var http: HTTPServer!
    private var lan: HTTPServer?
    private var clients: [HTTPResponder] = []
    private let clientsLock = NSLock()
    private let webRoot = Bundle.main.url(forResource: "WebUI", withExtension: nil)
    private var timer: Timer?
    private var cloudTimer: Timer?
    private(set) var ready = false
    var onReady: (() -> Void)?

    #if os(macOS)
    static let platform = "mac"
    static var deviceName: String { Host.current().localizedName ?? "Mac" }
    #else
    static let platform = "ios"
    static var deviceName: String { "iPhone" }
    #endif

    static func dataDirectory() -> URL {
        let fm = FileManager.default
        if let custom = UserDefaults.standard.string(forKey: "dataDir"), !custom.isEmpty { return URL(fileURLWithPath: custom) }
        let support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("GOMINI Studio", isDirectory: true)
        try? fm.createDirectory(at: support, withIntermediateDirectories: true)
        return support
    }

    func start() {
        if store != nil { restartIfNeeded(); return }
        do { store = try Store(dataDir: Self.dataDirectory()) } catch { NSLog("store: \(error)"); return }
        store.applyZone()
        #if os(macOS)
        store.seedFromBundle()
        if (store.settings()["syncCode"] as? String ?? "").isEmpty { store.setSettings(["syncCode": Self.makeCode()]) }
        #endif
        stats = StatsSync(store: store)
        device = DeviceSync(studio: self)
        http = HTTPServer { [weak self] req, res in self?.route(req, res, lan: false) }
        http.uploadTarget = { [weak self] req in
            guard let self, req.method == "POST", req.path == "/api/upload" else { return nil }
            let name = Self.safeName(req.header("x-filename").flatMap { $0.removingPercentEncoding } ?? "file")
            return self.store.mediaDir.appendingPathComponent("\(newId().prefix(10))-\(name)")
        }
        startHTTP(retry: true)
        #if os(macOS)
        startLAN()
        #endif
        timer = Timer.scheduledTimer(withTimeInterval: 30 * 60, repeats: true) { [weak self] _ in self?.maybeStatsSync() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self] in self?.maybeStatsSync() }
        WidgetBridge.shared.start()
        cloudTimer = Timer.scheduledTimer(withTimeInterval: 90, repeats: true) { [weak self] _ in self?.device?.autoCloudSync() }
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in self?.device?.autoCloudSync() }
    }

    private func startHTTP(retry: Bool) {
        http.start(port: Self.port, loopbackOnly: true, onReady: { [weak self] _ in
            DispatchQueue.main.async { self?.ready = true; self?.onReady?() }
        }, onFail: { [weak self] err in
            NSLog("http: \(err)")
            guard retry else { return }
            #if os(macOS)
            // The Node version of this studio may hold the port: stop it and take over. Anything else on the port is left alone.
            let p = Process(); p.executableURL = URL(fileURLWithPath: "/bin/sh")
            p.arguments = ["-c", "/usr/bin/curl -s -m 2 http://127.0.0.1:\(Self.port)/api/health | /usr/bin/grep -q 'GOMINI Studio.*node' || exit 0; for p in $(/usr/sbin/lsof -ti tcp:\(Self.port) -sTCP:LISTEN); do /bin/ps -p $p -o comm= | /usr/bin/grep -q node && kill $p; done"]
            try? p.run(); p.waitUntilExit()
            #endif
            DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { self?.startHTTP(retry: false) }
        })
    }

    #if os(macOS)
    private func startLAN() {
        let s = HTTPServer { [weak self] req, res in self?.route(req, res, lan: true) }
        s.uploadTarget = { [weak self] req in
            guard let self, req.method == "PUT", req.path.hasPrefix("/sync/media/"), self.authorized(req) else { return nil }
            return self.store.mediaDir.appendingPathComponent(Self.safeName(String(req.path.dropFirst("/sync/media/".count))))
        }
        let name = Studio.deviceName
        s.start(port: Self.syncPort, loopbackOnly: false, bonjour: NWListener.Service(name: "GOMINI Studio · \(name)", type: Self.bonjourType))
        lan = s
    }
    #endif

    /// iOS suspends listeners in the background; bring them back when the app returns.
    func restartIfNeeded() {
        guard let http else { return }
        var req = URLRequest(url: URL(string: "http://127.0.0.1:\(Self.port)/api/health")!, timeoutInterval: 1.5)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: req) { [weak self] _, resp, _ in
            if (resp as? HTTPURLResponse)?.statusCode == 200 { return }
            http.stop()
            self?.startHTTP(retry: false)
        }.resume()
    }

    static func makeCode() -> String { String(format: "%06d", Int.random(in: 0...999_999)) }
    static func safeName(_ n: String) -> String {
        let base = (n as NSString).lastPathComponent
        let cleaned = base.unicodeScalars.map { CharacterSet.alphanumerics.contains($0) || ".-_".unicodeScalars.contains($0) ? Character($0) : "-" }
        let s = String(String(cleaned).suffix(80))
        return s.isEmpty ? "file" : s
    }

    // MARK: events
    func broadcast(_ ids: [String], origin: String? = nil) {
        let payload: [String: Any] = ["kind": "change", "ids": ids, "origin": origin ?? NSNull(), "at": Int(Date().timeIntervalSince1970 * 1000)]
        let msg = "data: \(JSON.string(payload))\n\n"
        clientsLock.lock()
        clients.removeAll { $0.isClosed }
        let list = clients
        clientsLock.unlock()
        for c in list { c.event(msg) }
        if origin != "widget" { WidgetBridge.shared.refresh() }   // keep the iPhone widget in step with the calendar
    }

    private func maybeStatsSync() {
        let s = store.settings()
        let hours = toDouble(s["syncHours"]) ?? 6
        if let last = s["lastSync"] as? String, let d = Clock.parse(last), Date().timeIntervalSince(d) < hours * 3600 { return }
        Task { _ = await stats.syncAll(); broadcast(["channels", "content"]) }
    }

    // MARK: routing
    private func authorized(_ req: HTTPRequest) -> Bool {
        let code = store.settings()["syncCode"] as? String ?? ""
        return !code.isEmpty && req.header("x-gomini-key") == code
    }

    private func pageResponse(_ id: String) -> [String: Any]? {
        guard var p = store.getPage(id) else { return nil }
        let kind = p["kind"] as? String
        if kind == "database", let meta = store.getDb(id) { for (k, v) in meta { p[k] = v }; p["rows"] = store.rows(id) }
        if kind == "row", let dbId = p["db_id"] as? String, var d = store.getPage(dbId, full: false), let meta = store.getDb(dbId) {
            for (k, v) in meta { d[k] = v }
            p["database"] = d
        }
        return p
    }

    private func route(_ req: HTTPRequest, _ res: HTTPResponder, lan: Bool) {
        if lan { return routeLAN(req, res) }
        let path = req.path
        // another website open in the browser must not be able to write to the studio
        if let origin = req.header("origin"), !["127.0.0.1", "localhost"].contains(URL(string: origin)?.host ?? "") { return res.json(["error": "forbidden origin"], status: 403) }
        if path.hasPrefix("/api/") { return api(req, res) }
        if path.hasPrefix("/media/") {
            let file = store.mediaDir.appendingPathComponent(Self.safeName(String(path.dropFirst(7))))
            guard FileManager.default.fileExists(atPath: file.path) else { return res.text("not found", status: 404) }
            return res.file(file, range: req.header("range"), type: mimeType(file.path), cache: "public, max-age=31536000, immutable")
        }
        guard let root = webRoot else { return res.text(L("Интерфейс не собран"), status: 503) }
        var file = root.appendingPathComponent(String(path.drop(while: { $0 == "/" })))
        var isDir: ObjCBool = false
        if path == "/" || !FileManager.default.fileExists(atPath: file.path, isDirectory: &isDir) || isDir.boolValue { file = root.appendingPathComponent("index.html") }
        res.file(file, range: nil, type: mimeType(file.path), cache: file.path.contains("/assets/") ? "public, max-age=31536000, immutable" : "no-cache")
    }

    private func routeLAN(_ req: HTTPRequest, _ res: HTTPResponder) {
        guard authorized(req) else { return res.json(["error": "wrong code"], status: 401) }
        if req.path == "/sync/ping" { return res.json(["ok": true, "name": Studio.deviceName]) }
        if req.path == "/sync" && req.method == "POST" {
            let b = req.json
            let now = Clock.now()
            let out = store.changes(since: b["since"] as? String ?? "0")
            let ids = store.apply(b["changes"] as? [String: Any] ?? [:])
            if !ids.isEmpty { broadcast(ids + ["settings"]) }
            store.setSettings(["deviceSync": ["lastAt": now, "device": b["device"] ?? "iPhone"]])
            return res.json(["now": now, "changes": out, "media": store.mediaList(), "name": Studio.deviceName])
        }
        if req.path.hasPrefix("/sync/media/") {
            let name = Self.safeName(String(req.path.dropFirst("/sync/media/".count)))
            if req.method == "PUT" { broadcast([]); return res.json(["ok": req.bodyFile != nil]) }
            let f = store.mediaDir.appendingPathComponent(name)
            return res.file(f, range: req.header("range"), type: mimeType(name), cache: "no-store")
        }
        res.json(["error": "unknown"], status: 404)
    }

    private func api(_ req: HTTPRequest, _ res: HTTPResponder) {
        let parts = req.path.split(separator: "/").map(String.init).dropFirst()
        let a = parts.first ?? "", b = parts.dropFirst().first, c = parts.dropFirst(2).first
        let M = req.method
        let origin = req.header("x-client")

        switch a {
        case "health":
            return res.json(["ok": true, "name": "GOMINI Studio", "engine": "swift", "platform": Self.platform])
        case "events":
            res.startEvents()
            clientsLock.lock(); clients.append(res); clientsLock.unlock()
            return
        case "tree":
            return res.json(["pages": store.tree(), "hubs": store.hubs()])
        case "search":
            return res.json(store.search(req.query["q"] ?? ""))
        case "trash":
            return res.json(store.trashList())
        case "device":
            return device.handle(sub: b, req: req, res: res)
        default: break
        }

        if a == "pages" {
            if b == nil && M == "POST" {
                var body = req.json
                if let ref = body["db_id"] as? String {
                    let dbId = store.findDb(ref) ?? ref
                    body["db_id"] = dbId; body["kind"] = "row"
                    body["props"] = store.resolveRowProps(dbId, body["props"] as? [String: Any] ?? [:])
                }
                if body["parent_id"] as? String == "root" { body["parent_id"] = NSNull() }
                let page = store.createPage(body)
                let id = page["id"] as! String
                if body["kind"] as? String == "database" {
                    store.setDb(id, [
                        "schema": body["schema"] ?? [["id": "title", "name": L("Название"), "type": "title"], ["id": "tags", "name": L("Теги"), "type": "multi_select", "options": [Any]()]],
                        "views": body["views"] ?? [["id": "table", "name": L("Таблица"), "type": "table"]],
                    ])
                }
                broadcast([id, page["parent_id"] as? String, page["db_id"] as? String].compactMap { $0 }, origin: origin)
                return res.json(pageResponse(id) ?? page)
            }
            guard let id = b else { return res.json(["error": "bad request"], status: 400) }
            if M == "GET" { return pageResponse(id).map { res.json($0) } ?? res.json(["error": "not found"], status: 404) }
            if c == "restore" && M == "POST" { broadcast(store.restorePage(id), origin: origin); return res.json(["ok": true]) }
            if c == "duplicate" && M == "POST" {
                guard var p = store.getPage(id) else { return res.json(["error": "not found"], status: 404) }
                p["id"] = NSNull(); p["title"] = L("{0} (копия)", p["title"] as? String ?? ""); p["sort"] = (toDouble(p["sort"]) ?? 0) + 0.01; p["hub"] = false; p["special"] = NSNull()
                let copy = store.createPage(p)
                if p["kind"] as? String == "database", let meta = store.getDb(id) { store.setDb(copy["id"] as! String, meta) }
                broadcast([copy["id"] as! String], origin: origin)
                return res.json(copy)
            }
            if M == "PATCH" {
                var body = req.json
                guard let cur = store.getPage(id, full: false) else { return res.json(["error": "not found"], status: 404) }
                if let props = body["props"] as? [String: Any], let dbId = cur["db_id"] as? String { body["props"] = store.resolveRowProps(dbId, props) }
                guard let page = store.updatePage(id, body) else { return res.json(["error": "not found"], status: 404) }
                broadcast([id, page["parent_id"] as? String, page["db_id"] as? String].compactMap { $0 }, origin: origin)
                return res.json(pageResponse(id) ?? page)
            }
            if M == "DELETE" {
                let ids = req.query["hard"] != nil ? store.deleteForever(id) : store.trashPage(id)
                broadcast(ids, origin: origin)
                return res.json(["ok": true, "ids": ids])
            }
        }

        if a == "db", let ref = b {
            guard let id = store.findDb(ref) else { return res.json(["error": "database not found"], status: 404) }
            if c == nil && M == "GET" { return res.json(store.fullDatabase(id) ?? [:]) }
            if c == nil && M == "PATCH" { let out = store.setDb(id, req.json); broadcast([id], origin: origin); return res.json(out ?? [:]) }
            if c == "rows" { return res.json(store.rows(id)) }
            if c == "props" && M == "POST" {
                var p = req.json
                p["id"] = p["id"] ?? String(newId().prefix(8)); p["name"] = p["name"] ?? L("Свойство"); p["type"] = p["type"] ?? "text"
                let type = p["type"] as? String ?? "text"
                if (type == "select" || type == "multi_select") && p["options"] == nil { p["options"] = [Any]() }
                if let opts = p["options"] as? [Any] {
                    let colors = ["gray", "blue", "green", "yellow", "orange", "red", "purple", "pink", "brown"]
                    p["options"] = opts.enumerated().map { i, o in (o as? String).map { ["id": $0, "name": $0, "color": colors[i % 9]] } ?? o }
                }
                var schema = store.schema(id); schema.append(p)
                store.setDb(id, ["schema": schema])
                broadcast([id], origin: origin)
                return res.json(p)
            }
        }

        if a == "upload" && M == "POST" {
            guard let f = req.bodyFile else { return res.json(["error": "empty"], status: 400) }
            let size = (try? FileManager.default.attributesOfItem(atPath: f.path)[.size] as? NSNumber)?.intValue ?? 0
            return res.json(["url": "/media/\(f.lastPathComponent)", "name": f.lastPathComponent, "size": size])
        }
        if a == "import-file" && M == "POST" {
            guard let path = req.json["path"] as? String, FileManager.default.fileExists(atPath: path) else { return res.json(["error": "file not found"], status: 400) }
            let name = "\(newId().prefix(10))-\(Self.safeName(path))"
            try? FileManager.default.copyItem(atPath: path, toPath: store.mediaDir.appendingPathComponent(name).path)
            return res.json(["url": "/media/\(name)", "name": Self.safeName(path)])
        }
        if a == "settings" {
            if M == "GET" {
                var s = store.settings()
                if let k = s["youtubeApiKey"] as? String, !k.isEmpty { s["youtubeApiKey"] = "••••" + k.suffix(4) } else { s["youtubeApiKey"] = "" }
                return res.json(s)
            }
            if M == "PATCH" {
                var body = req.json
                if let k = body["youtubeApiKey"] as? String, k.hasPrefix("••••") { body.removeValue(forKey: "youtubeApiKey") }
                store.setSettings(body)
                broadcast(["settings"], origin: origin)
                return res.json(["ok": true])
            }
        }
        if a == "dashboard" {
            if b == "studio" { return res.json(store.studio(days: Int(req.query["days"] ?? "") ?? 90)) }
            if b == "money" { return res.json(store.money(month: req.query["month"])) }
        }
        if a == "metrics" {
            if M == "GET" { return res.json(store.metricsFor((req.query["ids"] ?? "").split(separator: ",").map(String.init), req.query["key"] ?? "followers")) }
            let j = req.json
            if let e = j["entity_id"] as? String, let k = j["key"] as? String, let v = toDouble(j["value"]) { store.logMetric(e, k, v, date: j["date"] as? String); broadcast([e], origin: origin) }
            return res.json(["ok": true])
        }
        if a == "sync" && M == "POST" {
            Task { let r = await stats.syncAll(); broadcast(["channels", "content"]); res.json(r) }
            return
        }
        if a == "special", let name = b { return res.json(["id": (store.special(name) as Any?) ?? NSNull()]) }
        res.json(["error": "unknown route"], status: 404)
    }
}
