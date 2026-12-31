import Foundation

/// Swift port of server/sync.mjs — public stats for YouTube (API key), Telegram (t.me) and TikTok (public page).
final class StatsSync {
    let store: Store
    private var running: Task<[String: Any], Never>?
    init(store: Store) { self.store = store }

    private static let ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"

    private func get(_ url: String) async throws -> String {
        guard let u = URL(string: url) else { throw err("bad url") }
        var r = URLRequest(url: u, timeoutInterval: 15)
        r.setValue(Self.ua, forHTTPHeaderField: "User-Agent")
        r.setValue("en-US,en;q=0.9", forHTTPHeaderField: "Accept-Language")
        let (d, resp) = try await URLSession.shared.data(for: r)
        if let h = resp as? HTTPURLResponse, !(200..<300).contains(h.statusCode) { throw err("HTTP \(h.statusCode)") }
        return String(decoding: d, as: UTF8.self)
    }
    private func err(_ m: String) -> NSError { NSError(domain: "sync", code: 1, userInfo: [NSLocalizedDescriptionKey: m]) }

    private func match(_ s: String, _ pattern: String, _ group: Int = 1) -> String? {
        guard let re = try? NSRegularExpression(pattern: pattern), let m = re.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)),
              m.numberOfRanges > group, let r = Range(m.range(at: group), in: s) else { return nil }
        return String(s[r])
    }
    private func parseCount(_ s: String?) -> Double? {
        guard let s else { return nil }
        let c = s.replacingOccurrences(of: " ", with: "").replacingOccurrences(of: ",", with: ".")
        guard let num = match(c, "([\\d.]+)").flatMap(Double.init) else { return nil }
        let suf = match(c, "[\\d.]+([KMBkmb])")?.uppercased()
        return (num * (suf == "K" ? 1e3 : suf == "M" ? 1e6 : suf == "B" ? 1e9 : 1)).rounded()
    }

    // YouTube
    private func ytChannel(_ url: String, key: String) async throws -> [String: Double] {
        var q: String
        if let id = match(url, "youtube\\.com/channel/(UC[\\w-]+)") { q = "id=\(id)" }
        else if let h = match(url, "youtube\\.com/@([\\w.-]+)") ?? match(url, "^@([\\w.-]+)$") { q = "forHandle=%40\(h)" }
        else { throw err("ссылка вида youtube.com/@имя") }
        let j = JSON.obj(Data(try await get("https://www.googleapis.com/youtube/v3/channels?part=statistics&\(q)&key=\(key)").utf8)) as? [String: Any]
        guard let s = ((j?["items"] as? [[String: Any]])?.first?["statistics"]) as? [String: Any] else { throw err("канал не найден") }
        return ["followers": toDouble(s["subscriberCount"]) ?? 0, "views": toDouble(s["viewCount"]) ?? 0, "posts": toDouble(s["videoCount"]) ?? 0]
    }
    private func ytVideoId(_ url: String) -> String? { match(url, "(?:youtu\\.be/|v=|shorts/|embed/|live/)([\\w-]{11})") }

    // Telegram
    private func tgChannel(_ url: String) async throws -> [String: Double] {
        guard let n = match(url, "(?:t\\.me|telegram\\.me)/(?:s/)?(\\w{4,})") ?? match(url, "^@(\\w{4,})$") else { throw err("ссылка вида t.me/канал") }
        let html = try await get("https://t.me/s/\(n)")
        var f = parseCount(match(html, "<span class=\"counter_value\">([^<]+)</span>\\s*<span class=\"counter_type\">subscribers?</span>"))
        if f == nil { f = parseCount(match(html, "tgme_page_extra\">([\\d\\s.,KM]+)\\s*(?:subscribers|members)")) }
        guard let f else { throw err("не удалось прочитать t.me") }
        return ["followers": f]
    }
    private func tgPost(_ url: String) async throws -> [String: Double]? {
        guard let ch = match(url, "t\\.me/(\\w{4,})/(\\d+)", 1), let id = match(url, "t\\.me/(\\w{4,})/(\\d+)", 2) else { return nil }
        let html = try await get("https://t.me/\(ch)/\(id)?embed=1")
        return parseCount(match(html, "tgme_widget_message_views\">([^<]+)<")).map { ["views": $0] }
    }

    // TikTok
    private func ttProfile(_ url: String) async throws -> [String: Double] {
        guard let n = match(url, "tiktok\\.com/@([\\w.-]+)") else { throw err("ссылка вида tiktok.com/@имя") }
        let html = try await get("https://www.tiktok.com/@\(n)")
        guard let f = match(html, "\"followerCount\":(\\d+)").flatMap(Double.init) else { throw err("TikTok не отдал статистику (попробуй позже)") }
        var out = ["followers": f]
        if let v = match(html, "\"videoCount\":(\\d+)").flatMap(Double.init) { out["posts"] = v }
        return out
    }
    private func ttVideo(_ url: String) async throws -> [String: Double]? {
        let html = try await get(url)
        guard let p = match(html, "\"playCount\":(\\d+)").flatMap(Double.init) else { return nil }
        let d: (String) -> Double = { self.match(html, "\"\($0)\":(\\d+)").flatMap(Double.init) ?? 0 }
        return ["views": p, "likes": d("diggCount"), "comments": d("commentCount"), "shares": d("shareCount")]
    }

    func syncAll() async -> [String: Any] {
        if let r = running { return await r.value }
        let t = Task { await self.run() }
        running = t
        let r = await t.value
        running = nil
        return r
    }

    private func run() async -> [String: Any] {
        let key = (store.settings()["youtubeApiKey"] as? String) ?? ""
        var log: [[String: Any]] = []
        let stamp = Clock.now()
        for ch in store.rows("channels") {
            let p = ch["props"] as? [String: Any] ?? [:]
            let url = ((p["url"] as? String) ?? "").trimmingCharacters(in: .whitespaces)
            let platform = p["platform"] as? String ?? ""
            let id = ch["id"] as? String ?? "", title = ch["title"] as? String ?? ""
            if url.isEmpty || !["YouTube", "Telegram", "TikTok"].contains(platform) { continue }
            do {
                var stats: [String: Double]
                switch platform {
                case "YouTube":
                    if key.isEmpty { throw err("нужен YouTube API ключ в настройках") }
                    stats = try await ytChannel(url, key: key)
                case "Telegram": stats = try await tgChannel(url)
                default: stats = try await ttProfile(url)
                }
                var props: [String: Any] = ["synced": stamp]
                for (k, v) in stats { props[k] = v }
                _ = store.updatePage(id, ["props": props])
                log.append(["id": id, "title": title, "ok": true, "stats": stats])
            } catch { log.append(["id": id, "title": title, "ok": false, "error": error.localizedDescription]) }
        }
        let content = store.rows("content").filter { !isEmptyValue(($0["props"] as? [String: Any])?["url"]) }
        let yt = content.compactMap { r -> (String, String, String)? in
            guard let u = (r["props"] as? [String: Any])?["url"] as? String, let v = ytVideoId(u) else { return nil }
            return (r["id"] as? String ?? "", r["title"] as? String ?? "", v)
        }
        if !yt.isEmpty && !key.isEmpty {
            do {
                for chunk in stride(from: 0, to: yt.count, by: 50) {
                    let part = Array(yt[chunk..<min(chunk + 50, yt.count)])
                    let j = JSON.obj(Data(try await get("https://www.googleapis.com/youtube/v3/videos?part=statistics&id=\(part.map { $0.2 }.joined(separator: ","))&key=\(key)").utf8)) as? [String: Any]
                    for it in j?["items"] as? [[String: Any]] ?? [] {
                        guard let vid = it["id"] as? String, let s = it["statistics"] as? [String: Any], let row = part.first(where: { $0.2 == vid }) else { continue }
                        let stats: [String: Any] = ["views": toDouble(s["viewCount"]) ?? 0, "likes": toDouble(s["likeCount"]) ?? 0, "comments": toDouble(s["commentCount"]) ?? 0]
                        _ = store.updatePage(row.0, ["props": stats])
                        log.append(["id": row.0, "title": row.1, "ok": true, "stats": stats])
                    }
                }
            } catch { log.append(["title": "YouTube видео", "ok": false, "error": error.localizedDescription]) }
        }
        for r in content {
            let u = (r["props"] as? [String: Any])?["url"] as? String ?? ""
            let id = r["id"] as? String ?? "", title = r["title"] as? String ?? ""
            do {
                var s: [String: Double]? = nil
                if u.contains("t.me/") { s = try await tgPost(u) }
                else if match(u, "tiktok\\.com/@[\\w.-]+/video/") != nil { s = try await ttVideo(u) }
                if let s { _ = store.updatePage(id, ["props": s]); log.append(["id": id, "title": title, "ok": true, "stats": s]) }
            } catch { log.append(["id": id, "title": title, "ok": false, "error": error.localizedDescription]) }
        }
        store.setSettings(["lastSync": stamp, "lastSyncLog": log])
        return ["at": stamp, "log": log]
    }
}
