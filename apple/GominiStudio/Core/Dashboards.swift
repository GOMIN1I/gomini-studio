import Foundation

/// Swift port of server/dashboards.mjs
extension Store {
    private func valueAt(_ list: [Row], _ date: String) -> Double? {
        var v: Double? = nil
        for p in list { if (p.str("date") ?? "") <= date { v = toDouble(p["value"]) } else { break } }
        return v ?? list.first.flatMap { toDouble($0["value"]) }
    }

    private func timeline(_ ids: [String], _ key: String, _ days: Int) -> [[String: Any]] {
        let end = Clock.day(), start = Clock.shift(end, -days + 1)
        var by: [String: [Row]] = [:]
        for p in metricsFor(ids, key) { by[p.str("entity_id") ?? "", default: []].append(p) }
        var series: [[String: Any]] = []
        var d = start
        while d <= end {
            var sum = 0.0, any = false
            for list in by.values {
                var v: Double? = nil
                for p in list { if (p.str("date") ?? "") <= d { v = toDouble(p["value"]) } else { break } }
                if let v { sum += v; any = true }
            }
            series.append(["date": d, "value": any ? sum : NSNull()])
            d = Clock.shift(d, 1)
        }
        return series
    }

    func studio(days: Int = 90) -> [String: Any] {
        let channels = rows("channels"), content = rows("content")
        let ids = channels.compactMap { $0["id"] as? String }
        let t = Clock.day()
        let hist = metricsFor(ids, "followers")
        var per: [[String: Any]] = []
        var byPlatform: [String: Double] = [:], byBrand: [String: Double] = [:]
        for c in channels {
            let id = c["id"] as? String ?? ""
            let props = c["props"] as? [String: Any] ?? [:]
            let list = hist.filter { $0.str("entity_id") == id }
            let cur = toDouble(props["followers"]) ?? 0
            let w = valueAt(list, Clock.shift(t, -7)), m = valueAt(list, Clock.shift(t, -30))
            let row: [String: Any] = [
                "id": id, "title": c["title"] ?? "", "icon": c["icon"] ?? NSNull(), "platform": props["platform"] ?? NSNull(), "brand": props["brand"] ?? NSNull(),
                "status": props["status"] ?? NSNull(), "url": props["url"] ?? NSNull(),
                "followers": props["followers"] ?? NSNull(), "views": props["views"] ?? NSNull(), "posts": props["posts"] ?? NSNull(), "synced": props["synced"] ?? NSNull(),
                "d7": w.map { cur - $0 } ?? NSNull(), "d30": m.map { cur - $0 } ?? NSNull(),
                "spark": list.suffix(30).compactMap { toDouble($0["value"]) },
            ]
            per.append(row)
            if let f = toDouble(props["followers"]) {
                byPlatform[(props["platform"] as? String) ?? "—", default: 0] += f
                byBrand[(props["brand"] as? String) ?? "—", default: 0] += f
            }
        }
        var stages: [String: Int] = [:]
        for c in content { let s = (c["props"] as? [String: Any])?["stage"] as? String ?? "Без стадии"; stages[s, default: 0] += 1 }
        let published = content.filter { Lang.isWord("Опубликовано", ($0["props"] as? [String: Any])?["stage"] as? String) }
        var weeks: [[String: Any]] = []
        for i in stride(from: 11, through: 0, by: -1) {
            let from = Clock.shift(t, -7 * i - 6), to = Clock.shift(t, -7 * i)
            let n = published.filter { let d = String((($0["props"] as? [String: Any])?["date"] as? String ?? "").prefix(10)); return !d.isEmpty && d >= from && d <= to }.count
            weeks.append(["from": from, "to": to, "count": n])
        }
        let top: [[String: Any]] = content.filter { (toDouble(($0["props"] as? [String: Any])?["views"]) ?? 0) > 0 }
            .sorted { (toDouble(($0["props"] as? [String: Any])?["views"]) ?? 0) > (toDouble(($1["props"] as? [String: Any])?["views"]) ?? 0) }
            .prefix(8).map { c in
                let p = c["props"] as? [String: Any] ?? [:]
                let v = toDouble(p["views"]) ?? 0
                let eng = (toDouble(p["likes"]) ?? 0) + (toDouble(p["comments"]) ?? 0) + (toDouble(p["shares"]) ?? 0)
                return ["id": c["id"]!, "title": c["title"] ?? "", "icon": c["icon"] ?? NSNull(), "cover": c["cover"] ?? NSNull(), "platform": p["platform"] ?? NSNull(),
                        "format": p["format"] ?? NSNull(), "date": p["date"] ?? NSNull(), "url": p["url"] ?? NSNull(), "views": v,
                        "likes": p["likes"] ?? NSNull(), "comments": p["comments"] ?? NSNull(), "shares": p["shares"] ?? NSNull(), "er": v > 0 ? eng / v : NSNull()]
            }
        let upcoming: [[String: Any]] = content.filter {
            let p = $0["props"] as? [String: Any] ?? [:]
            let d = String((p["date"] as? String ?? "").prefix(10)); let s = p["stage"] as? String
            return !d.isEmpty && d >= t && !Lang.isWord("Опубликовано", s) && !Lang.isWord("Архив", s)
        }.sorted { (($0["props"] as? [String: Any])?["date"] as? String ?? "") < (($1["props"] as? [String: Any])?["date"] as? String ?? "") }
            .prefix(6).map { c in
                let p = c["props"] as? [String: Any] ?? [:]
                return ["id": c["id"]!, "title": c["title"] ?? "", "icon": c["icon"] ?? NSNull(), "date": p["date"] ?? NSNull(), "stage": p["stage"] ?? NSNull(), "platform": p["platform"] ?? NSNull()]
            }
        let sum: (String) -> Double = { k in per.reduce(0) { $0 + (toDouble($1[k]) ?? 0) } }
        let s = settings()
        let stageOf: ([String: Any]) -> String = { (($0["props"] as? [String: Any])?["stage"] as? String) ?? "" }
        return [
            "totals": [
                "followers": sum("followers"), "followersD7": sum("d7"), "followersD30": sum("d30"), "channelViews": sum("views"),
                "contentViews": content.reduce(0.0) { $0 + (toDouble(($1["props"] as? [String: Any])?["views"]) ?? 0) },
                "published": published.count, "publishedThisWeek": weeks.last?["count"] ?? 0,
                "inProgress": content.filter { c in !["Опубликовано", "Архив", "Идея"].contains { Lang.isWord($0, stageOf(c)) } }.count,
                "ideas": content.filter { Lang.isWord("Идея", stageOf($0)) }.count,
            ],
            "channels": per, "byPlatform": byPlatform, "byBrand": byBrand,
            "followersSeries": timeline(ids, "followers", days), "channelViewsSeries": timeline(ids, "views", days),
            "contentViewsSeries": timeline(content.compactMap { $0["id"] as? String }, "views", days),
            "stages": stages, "weeks": weeks, "top": top, "upcoming": upcoming,
            "lastSync": s["lastSync"] ?? NSNull(), "lastSyncLog": s["lastSyncLog"] ?? [Any](), "hasYoutubeKey": !((s["youtubeApiKey"] as? String) ?? "").isEmpty,
        ]
    }

    func money(month m: String?) -> [String: Any] {
        let t = Clock.day()
        let month = (m?.isEmpty == false ? m! : String(t.prefix(7)))
        struct Op { let id, title: String; let icon: Any; let type: String; let amount: Double; let date, category, brand: String; let recurring: Bool }
        let list: [Op] = rows("finance").map { r in
            let p = r["props"] as? [String: Any] ?? [:]
            return Op(id: r["id"] as? String ?? "", title: r["title"] as? String ?? "", icon: r["icon"] ?? NSNull(), type: p["type"] as? String ?? "",
                      amount: toDouble(p["amount"]) ?? 0, date: String(((p["date"] as? String) ?? (r["created_at"] as? String ?? t)).prefix(10)),
                      category: p["category"] as? String ?? "Прочее", brand: p["brand"] as? String ?? "—", recurring: (p["recurring"] as? Bool) ?? false)
        }
        func dict(_ o: Op) -> [String: Any] { ["id": o.id, "title": o.title, "icon": o.icon, "type": o.type, "amount": o.amount, "date": o.date, "category": o.category, "brand": o.brand, "recurring": o.recurring] }
        let prev = Clock.shiftMonth(month, -1)
        func sumOf(_ mo: String, _ type: String) -> Double { list.filter { $0.date.hasPrefix(mo) && Lang.isWord(type, $0.type) }.reduce(0) { $0 + $1.amount } }
        func group(_ type: String, _ field: (Op) -> String) -> [[String: Any]] {
            var g: [String: Double] = [:]
            for o in list where o.date.hasPrefix(month) && Lang.isWord(type, o.type) { g[field(o), default: 0] += o.amount }
            return g.map { ["name": $0.key, "value": $0.value] }.sorted { ($0["value"] as! Double) > ($1["value"] as! Double) }
        }
        let income = sumOf(month, "Доход"), expense = sumOf(month, "Расход")
        let pIncome = sumOf(prev, "Доход"), pExpense = sumOf(prev, "Расход")
        var months: [[String: Any]] = []
        for i in stride(from: 11, through: 0, by: -1) { let k = Clock.shiftMonth(month, -i); months.append(["month": k, "income": sumOf(k, "Доход"), "expense": sumOf(k, "Расход")]) }
        return [
            "month": month, "prevMonth": prev, "currency": settings()["currency"] ?? "₽",
            "income": income, "expense": expense, "net": income - expense, "pIncome": pIncome, "pExpense": pExpense, "pNet": pIncome - pExpense,
            "balance": list.reduce(0) { $0 + (Lang.isWord("Расход", $1.type) ? -$1.amount : $1.amount) },
            "incomeByCategory": group("Доход") { $0.category }, "expenseByCategory": group("Расход") { $0.category }, "incomeByBrand": group("Доход") { $0.brand },
            "months": months,
            "recurring": list.filter { $0.recurring }.map(dict),
            "recent": list.filter { $0.date.hasPrefix(month) }.sorted { $0.date > $1.date }.prefix(12).map(dict),
            "upcoming": list.filter { $0.date > t }.sorted { $0.date < $1.date }.prefix(6).map(dict),
        ]
    }
}
