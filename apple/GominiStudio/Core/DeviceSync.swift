import Foundation
import Network

// MARK: - change sets (last-writer-wins per page / database / metric / setting)

extension Store {
    func changes(since: String) -> [String: Any] {
        [
            "pages": db.query("SELECT * FROM pages WHERE updated_at > ?", since),
            "databases": db.query("SELECT * FROM databases WHERE updated_at > ?", since),
            "metrics": db.query("SELECT * FROM metrics WHERE updated_at > ?", since),
            "settings": db.query("SELECT * FROM settings WHERE updated_at > ?", since).filter { !Store.deviceLocalKeys.contains($0.str("key") ?? "") },
            "tombstones": db.query("SELECT * FROM tombstones WHERE at > ?", since),
        ]
    }

    /// Applies a remote change set. Returns the ids that changed locally.
    func apply(_ c: [String: Any]) -> [String] {
        var ids: [String] = []
        db.transaction {
            for t in c["tombstones"] as? [Row] ?? [] {
                guard let id = t.str("id"), let at = t.str("at") else { continue }
                if let local = db.one("SELECT updated_at FROM pages WHERE id = ?", id)?.str("updated_at"), local > at { continue }
                db.run("DELETE FROM pages WHERE id = ?", id)
                db.run("DELETE FROM databases WHERE id = ?", id)
                db.run("DELETE FROM metrics WHERE entity_id = ?", id)
                db.run("INSERT OR REPLACE INTO tombstones(id, at) VALUES(?, ?)", id, at)
                ids.append(id)
            }
            for p in c["pages"] as? [Row] ?? [] {
                guard let id = p.str("id"), let u = p.str("updated_at") else { continue }
                if let tomb = db.one("SELECT at FROM tombstones WHERE id = ?", id)?.str("at"), tomb >= u { continue }
                if let local = db.one("SELECT updated_at FROM pages WHERE id = ?", id)?.str("updated_at"), local >= u { continue }
                insertPageRow(p)
                ids.append(id)
            }
            for d in c["databases"] as? [Row] ?? [] {
                guard let id = d.str("id"), let u = d.str("updated_at") else { continue }
                if let local = db.one("SELECT updated_at FROM databases WHERE id = ?", id)?.str("updated_at"), local >= u { continue }
                db.run("INSERT OR REPLACE INTO databases(id, schema, views, settings, updated_at) VALUES(?,?,?,?,?)", id, d["schema"], d["views"], d["settings"], u)
                ids.append(id)
            }
            for m in c["metrics"] as? [Row] ?? [] {
                guard let e = m.str("entity_id"), let date = m.str("date"), let k = m.str("key"), let u = m.str("updated_at") else { continue }
                if let local = db.one("SELECT updated_at FROM metrics WHERE entity_id = ? AND date = ? AND key = ?", e, date, k)?.str("updated_at"), local >= u { continue }
                db.run("INSERT OR REPLACE INTO metrics(entity_id, date, key, value, updated_at) VALUES(?,?,?,?,?)", e, date, k, m["value"], u)
            }
            for s in c["settings"] as? [Row] ?? [] {
                guard let k = s.str("key"), !Store.deviceLocalKeys.contains(k), let u = s.str("updated_at") else { continue }
                if let local = db.one("SELECT updated_at FROM settings WHERE key = ?", k)?.str("updated_at"), local >= u { continue }
                db.run("INSERT OR REPLACE INTO settings(key, value, updated_at) VALUES(?,?,?)", k, s["value"], u)
            }
        }
        applyZone() // the other device may have pinned another time zone
        return ids
    }

    func mediaList() -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: mediaDir.path)) ?? []).filter { !$0.hasPrefix(".") }
    }
}

// MARK: - iPhone ⇄ Mac over Wi‑Fi (Bonjour + pairing code)

final class DeviceSync {
    unowned let studio: Studio
    private var store: Store { studio.store }
    private var running = false
    init(studio: Studio) { self.studio = studio }

    func handle(sub: String?, req: HTTPRequest, res: HTTPResponder) {
        let s = store.settings()
        switch (sub, req.method) {
        case (nil, _):
            let pair = s["pairedMac"] as? [String: Any]
            let st = s["deviceSync"] as? [String: Any] ?? [:]
            return res.json([
                "platform": Studio.platform, "name": Studio.deviceName, "mcpPath": Bundle.main.url(forResource: "WebUI", withExtension: nil)?.appendingPathComponent("mcp/gomini-mcp.mjs").path ?? NSNull(), "code": Studio.platform == "mac" ? (s["syncCode"] ?? NSNull()) : NSNull(),
                "paired": pair != nil, "macName": pair?["name"] ?? NSNull(), "lastAt": st["lastAt"] ?? NSNull(), "last": st["last"] ?? NSNull(),
                "device": st["device"] ?? NSNull(), "syncing": running,
                "cloud": cloudConfig() != nil, "cloudUrl": cloudConfig()?.url ?? NSNull(), "cloudLastAt": (s["cloudSync"] as? [String: Any])?["lastAt"] ?? NSNull(),
                "cloudLast": (s["cloudSync"] as? [String: Any])?["last"] ?? NSNull(), "cloudSyncing": cloudRunning,
            ])
        case ("cloud", "POST"):
            let b = req.json
            guard let url = (b["url"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), url.hasPrefix("http"), let key = (b["key"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !key.isEmpty else { return res.json(["error": "нужны url (https://…) и key"], status: 400) }
            store.setSettings(["cloud": ["url": url, "key": key]])
            CloudKeychain.save(url: url, key: key)
            Task { do { res.json(try await self.syncCloud()) } catch { res.json(["error": error.localizedDescription], status: 400) } }
        case ("cloud-sync", "POST"):
            Task { do { res.json(try await self.syncCloud()) } catch { res.json(["error": error.localizedDescription], status: 400) } }
        case ("cloud-off", "POST"):
            store.db.run("DELETE FROM settings WHERE key IN ('cloud', 'cloudSync')")
            CloudKeychain.clear()   // switched off on purpose: do not reconnect after a re-install
            studio.broadcast(["device"])
            return res.json(["ok": true])
        case ("code", "POST"):
            store.setSettings(["syncCode": Studio.makeCode()])
            return res.json(["code": store.settings()["syncCode"] ?? ""])
        case ("discover", "POST"):
            Task { res.json(await self.discover().map { ["name": $0.0] }) }
        case ("pair", "POST"):
            let b = req.json
            guard let name = b["name"] as? String, let code = (b["code"] as? String)?.trimmingCharacters(in: .whitespaces) else { return res.json(["error": "нужно имя и код"], status: 400) }
            Task {
                do {
                    guard let host = try await self.locate(name) else { throw self.err("Mac не найден в этой сети") }
                    guard await self.ping(host, code) else { throw self.err("Неверный код") }
                    self.store.setSettings(["pairedMac": ["name": name, "code": code, "host": host]])
                    res.json(try await self.sync())
                } catch { res.json(["error": error.localizedDescription], status: 400) }
            }
        case ("unpair", "POST"):
            store.db.run("DELETE FROM settings WHERE key IN ('pairedMac', 'deviceSync')")
            studio.broadcast(["device"])
            return res.json(["ok": true])
        case ("sync", "POST"):
            Task {
                do { res.json(try await self.sync()) } catch { res.json(["error": error.localizedDescription], status: 400) }
            }
        default:
            res.json(["error": "unknown"], status: 404)
        }
    }

    private func err(_ m: String) -> NSError { NSError(domain: "devsync", code: 1, userInfo: [NSLocalizedDescriptionKey: m]) }

    // Bonjour browse
    func discover(timeout: Double = 3) async -> [(String, NWEndpoint)] {
        await withCheckedContinuation { cont in
            let browser = NWBrowser(for: .bonjour(type: Studio.bonjourType, domain: nil), using: .tcp)
            let found = Locked<[(String, NWEndpoint)]>([])
            browser.browseResultsChangedHandler = { results, _ in
                found.set(results.compactMap { r in
                    if case let .service(name, _, _, _) = r.endpoint { return (name, r.endpoint) }
                    return nil
                })
            }
            browser.start(queue: .global())
            DispatchQueue.global().asyncAfter(deadline: .now() + timeout) {
                browser.cancel()
                cont.resume(returning: found.get())
            }
        }
    }

    /// Bonjour endpoint -> "ip:port" (IPv4, so it fits in a URL)
    private func resolve(_ ep: NWEndpoint) async -> String? {
        await withCheckedContinuation { cont in
            let params = NWParameters.tcp
            if let ip = params.defaultProtocolStack.internetProtocol as? NWProtocolIP.Options { ip.version = .v4 }
            let c = NWConnection(to: ep, using: params)
            let done = Locked(false)
            let finish: @Sendable (String?) -> Void = { v in
                if done.swap(true) { return }   // only the first outcome (ready / failed / timeout) resumes
                c.cancel(); cont.resume(returning: v)
            }
            c.stateUpdateHandler = { st in
                switch st {
                case .ready:
                    if case let .hostPort(host, port) = c.currentPath?.remoteEndpoint {
                        var h = "\(host)"; if let i = h.firstIndex(of: "%") { h = String(h[..<i]) }
                        finish("\(h):\(port)")
                    } else { finish(nil) }
                case .failed, .cancelled: finish(nil)
                default: break
                }
            }
            c.start(queue: .global())
            DispatchQueue.global().asyncAfter(deadline: .now() + 5) { finish(nil) }
        }
    }

    func locate(_ name: String) async throws -> String? {
        let list = await discover()
        guard let ep = list.first(where: { $0.0 == name })?.1 ?? (list.count == 1 ? list[0].1 : nil) else { return nil }
        return await resolve(ep)
    }

    private func request(_ host: String, _ path: String, method: String = "GET", code: String, body: Data? = nil, timeout: Double = 20) -> URLRequest {
        var r = URLRequest(url: URL(string: (host.hasPrefix("http") ? host : "http://\(host)") + path)!, timeoutInterval: timeout)
        r.httpMethod = method
        r.setValue(code, forHTTPHeaderField: "X-Gomini-Key")
        r.setValue("application/json", forHTTPHeaderField: "Content-Type")
        r.httpBody = body
        return r
    }

    func ping(_ host: String, _ code: String) async -> Bool {
        guard let (_, resp) = try? await URLSession.shared.data(for: request(host, "/sync/ping", code: code, timeout: 4)) else { return false }
        return (resp as? HTTPURLResponse)?.statusCode == 200
    }

    func autoSync() {
        guard Studio.platform == "ios", store.settings()["pairedMac"] != nil else { return }
        Task { _ = try? await sync() }
    }

    func sync() async throws -> [String: Any] {
        guard !running else { throw err("Синхронизация уже идёт") }
        running = true
        studio.broadcast(["device"])
        defer { running = false; studio.broadcast(["device"]) }
        guard var pair = store.settings()["pairedMac"] as? [String: Any], let code = pair["code"] as? String, let name = pair["name"] as? String else { throw err("iPhone ещё не привязан к Mac") }

        var host = pair["host"] as? String ?? ""
        let reachable = host.isEmpty ? false : await ping(host, code)
        if !reachable {
            let found = try await locate(name)
            let ok = found == nil ? false : await ping(found!, code)
            guard let h = found, ok else { throw err("Mac не найден. Открой GOMINI STUDIO на Mac и подключись к той же Wi‑Fi сети") }
            host = h; pair["host"] = h
            store.setSettings(["pairedMac": pair])
        }

        let st = store.settings()["deviceSync"] as? [String: Any] ?? [:]
        let started = Clock.now()
        let out = store.changes(since: st["lastPushAt"] as? String ?? "0")
        let body = JSON.data(["since": st["lastPullAt"] as? String ?? "0", "changes": out, "device": Studio.deviceName])
        let (data, resp) = try await URLSession.shared.data(for: request(host, "/sync", method: "POST", code: code, body: body, timeout: 60))
        guard (resp as? HTTPURLResponse)?.statusCode == 200, let j = JSON.obj(data) as? [String: Any] else { throw err("Mac ответил ошибкой") }
        let ids = store.apply(j["changes"] as? [String: Any] ?? [:])

        // media both ways
        let mine = Set(store.mediaList()), theirs = Set(j["media"] as? [String] ?? [])
        var up = 0, down = 0
        for n in mine.subtracting(theirs) {
            let f = store.mediaDir.appendingPathComponent(n)
            var r = request(host, "/sync/media/\(n.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? n)", method: "PUT", code: code, timeout: 600)
            r.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
            if let (_, rr) = try? await URLSession.shared.upload(for: r, fromFile: f), (rr as? HTTPURLResponse)?.statusCode == 200 { up += 1 }
        }
        for n in theirs.subtracting(mine) {
            let r = request(host, "/sync/media/\(n.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? n)", code: code, timeout: 600)
            if let (tmp, rr) = try? await URLSession.shared.download(for: r), (rr as? HTTPURLResponse)?.statusCode == 200 {
                try? FileManager.default.moveItem(at: tmp, to: store.mediaDir.appendingPathComponent(n)); down += 1
            }
        }

        let countOut = ((out["pages"] as? [Any])?.count ?? 0) + ((out["databases"] as? [Any])?.count ?? 0)
        let countIn = ids.count
        let summary: [String: Any] = ["ok": true, "sent": countOut, "received": countIn, "mediaUp": up, "mediaDown": down, "mac": j["name"] ?? name]
        store.setSettings(["deviceSync": ["lastPullAt": j["now"] as? String ?? started, "lastPushAt": started, "lastAt": Clock.now(), "last": summary]])
        studio.broadcast(ids + ["settings", "device"])
        return summary
    }

    // MARK: cloud (always-on server: Node studio on Render) — same change-set protocol, over HTTPS
    private var cloudRunning = false

    /// Fresh install (empty database) -> take the connection back from the Keychain.
    /// Existing install -> copy it into the Keychain once, so the NEXT re-install is seamless.
    func restoreCloudConfig() {
        let inDb = cloudConfig()
        if let inDb { CloudKeychain.save(url: inDb.url, key: inDb.key); return }
        if let kc = CloudKeychain.load() { store.setSettings(["cloud": ["url": kc.url, "key": kc.key]]) }
    }

    func cloudConfig() -> (url: String, key: String)? {
        guard let c = store.settings()["cloud"] as? [String: Any], var u = c["url"] as? String, let k = c["key"] as? String, !u.isEmpty, !k.isEmpty else { return nil }
        while u.hasSuffix("/") { u.removeLast() }
        return (u, k)
    }

    /// Called on launch, on foreground and by a timer. Silent when the cloud is not configured or unreachable.
    func autoCloudSync() {
        restoreCloudConfig()
        guard cloudConfig() != nil, !cloudRunning else { return }
        Task { _ = try? await syncCloud() }
    }

    func syncCloud() async throws -> [String: Any] {
        guard !cloudRunning else { throw err("Синхронизация с облаком уже идёт") }
        guard let cfg = cloudConfig() else { throw err("Облако не настроено") }
        cloudRunning = true
        studio.broadcast(["device"])
        defer { cloudRunning = false; studio.broadcast(["device"]) }

        let st = store.settings()["cloudSync"] as? [String: Any] ?? [:]
        let started = Clock.now()
        let out = store.changes(since: st["lastPushAt"] as? String ?? "0")
        let body = JSON.data(["since": st["lastPullAt"] as? String ?? "0", "changes": out, "device": Studio.deviceName])
        // the free cloud instance may be asleep: the first request can take about a minute
        let (data, resp) = try await URLSession.shared.data(for: request(cfg.url, "/sync", method: "POST", code: cfg.key, body: body, timeout: 150))
        let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
        if status == 401 { throw err("Облако: неверный ключ") }
        guard status == 200, let j = JSON.obj(data) as? [String: Any] else { throw err("Облако ответило ошибкой (\(status))") }
        let ids = store.apply(j["changes"] as? [String: Any] ?? [:])

        let mine = Set(store.mediaList()), theirs = Set(j["media"] as? [String] ?? [])
        var up = 0, down = 0
        for n in mine.subtracting(theirs) {
            let f = store.mediaDir.appendingPathComponent(n)
            var r = request(cfg.url, "/sync/media/\(n.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? n)", method: "PUT", code: cfg.key, timeout: 600)
            r.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
            if let (_, rr) = try? await URLSession.shared.upload(for: r, fromFile: f), (rr as? HTTPURLResponse)?.statusCode == 200 { up += 1 }
        }
        for n in theirs.subtracting(mine) {
            let r = request(cfg.url, "/sync/media/\(n.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? n)", code: cfg.key, timeout: 600)
            if let (tmp, rr) = try? await URLSession.shared.download(for: r), (rr as? HTTPURLResponse)?.statusCode == 200 {
                try? FileManager.default.moveItem(at: tmp, to: store.mediaDir.appendingPathComponent(n)); down += 1
            }
        }

        let countOut = ((out["pages"] as? [Any])?.count ?? 0) + ((out["databases"] as? [Any])?.count ?? 0)
        let summary: [String: Any] = ["ok": true, "sent": countOut, "received": ids.count, "mediaUp": up, "mediaDown": down]
        store.setSettings(["cloudSync": ["lastPullAt": j["now"] as? String ?? started, "lastPushAt": started, "lastAt": Clock.now(), "last": summary]])
        studio.broadcast(ids + ["settings", "device"])
        return summary
    }
}

/// A value that several threads may read and write (network callbacks, timers).
final class Locked<T>: @unchecked Sendable {
    private let lock = NSLock()
    private var value: T
    init(_ v: T) { value = v }
    func get() -> T { lock.lock(); defer { lock.unlock() }; return value }
    func set(_ v: T) { lock.lock(); defer { lock.unlock() }; value = v }
    /// stores `v` and returns what was there before
    func swap(_ v: T) -> T { lock.lock(); defer { lock.unlock() }; let old = value; value = v; return old }
}
