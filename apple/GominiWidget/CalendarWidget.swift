import WidgetKit
import SwiftUI
import AppIntents

@main
struct GominiWidgets: WidgetBundle {
    var body: some Widget { GominiCalendarWidget() }
}

// MARK: - palette (the app's own: dark ink, warm paper, red accent)

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(.sRGB, red: Double((hex >> 16) & 255) / 255, green: Double((hex >> 8) & 255) / 255, blue: Double(hex & 255) / 255, opacity: opacity)
    }
}
enum Pal {
    static let ink = Color(hex: 0x141010)
    static let paper = Color(hex: 0xF5F0E6)
    static let red = Color(hex: 0xE5362B)
    static let muted = paper.opacity(0.58)
    static let faint = paper.opacity(0.28)
    static let card = paper.opacity(0.07)
    static func tag(_ k: String) -> Color {
        switch k {
        case "red": return Color(hex: 0xEE4A3F)
        case "orange": return Color(hex: 0xFF9A3D)
        case "yellow": return Color(hex: 0xF2C230)
        case "green": return Color(hex: 0x35C76F)
        case "teal": return Color(hex: 0x2EC4B6)
        case "purple": return Color(hex: 0xA66BFF)
        case "pink": return Color(hex: 0xFF6FA8)
        case "gray": return Color(hex: 0x9AA0A6)
        default: return Color(hex: 0x4C8DFF)
        }
    }
}

// MARK: - timeline

struct CalEntry: TimelineEntry {
    let date: Date
    let items: [WItem]
    let today: String
    let selected: String
    let month: String
    var loaded = true   // false until the app has written its first snapshot

    func items(on day: String) -> [WItem] {
        items.filter { $0.covers(day) }.sorted {
            if $0.allDay != $1.allDay { return $0.allDay }
            return ($0.start, $0.id) < ($1.start, $1.id)
        }
    }
    /// first item that is still ahead (or going on) today, else the first of the next busy day
    var next: (item: WItem, day: String)? {
        for off in 0..<14 {
            let d = StudioClock.addDays(today, off)
            let list = items(on: d).filter { !$0.done && (off > 0 || $0.allDay || $0.endDate > date) }
            if let f = list.first { return (f, d) }
        }
        return nil
    }
    func isNow(_ it: WItem) -> Bool { !it.allDay && !it.done && it.startDate <= date && it.endDate > date }
    func dots(_ day: String) -> [String] {
        var seen: [String] = []
        for it in items(on: day) where !it.done && !seen.contains(it.color) { seen.append(it.color); if seen.count == 3 { break } }
        return seen
    }
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> CalEntry { make(Date(), sample: true) }
    func getSnapshot(in context: Context, completion: @escaping (CalEntry) -> Void) { completion(make(Date(), sample: context.isPreview)) }

    func getTimeline(in context: Context, completion: @escaping (Timeline<CalEntry>) -> Void) {
        let now = Date()
        let first = make(now)
        // extra entries at every moment the picture changes: an event starts / ends, midnight
        var marks = Set<Date>()
        for it in first.items where !it.allDay {
            for t in [it.startDate, it.endDate] where t > now && t < now.addingTimeInterval(20 * 3600) { marks.insert(t) }
        }
        if let mid = StudioClock.startOfDay(StudioClock.addDays(first.today, 1)) { marks.insert(mid) }
        let entries = [first] + marks.sorted().prefix(24).map { make($0) }
        completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(30 * 60))))
    }

    private func make(_ date: Date, sample: Bool = false) -> CalEntry {
        let snap = WStore.snapshot()
        StudioClock.pin(snap?.zone); Lang.pin(snap?.lang)
        let today = StudioClock.today(date)
        if sample { return CalEntry(date: date, items: Self.sample(today), today: today, selected: today, month: StudioClock.monthStart(today)) }
        var selected = today, month = StudioClock.monthStart(today)
        if let s = WStore.state(), date.timeIntervalSince1970 - s.setAt < stateLifetime { selected = s.selected; month = s.month }
        return CalEntry(date: date, items: snap?.items ?? [], today: today, selected: selected, month: month, loaded: snap != nil)
    }

    static func sample(_ today: String) -> [WItem] {
        func at(_ h: Int, _ m: Int = 0) -> Double { (StudioClock.startOfDay(today) ?? Date()).addingTimeInterval(Double(h * 3600 + m * 60)).timeIntervalSince1970 }
        func ev(_ id: String, _ t: String, _ h: Int, _ c: String, done: Bool = false) -> WItem {
            WItem(db: "events", row: id, title: t, day: today, endDay: today, allDay: false, start: at(h), end: at(h + 1), cal: "", color: c, done: done, doneProp: "done")
        }
        return [ev("a", L("Созвон с командой"), 10, "red", done: true), ev("b", L("Обед с Леной"), 14, "purple"), ev("c", L("Пробежка"), 16, "green"), ev("d", L("Забрать посылку"), 18, "orange")]
    }
}

// MARK: - widget

struct GominiCalendarWidget: Widget {
    nonisolated static let kind = "GominiCalendar"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: Self.kind, provider: Provider()) { CalendarView(e: $0) }
            .configurationDisplayName(L("Календарь GOMINI"))
            .description(L("События и задачи из календаря GOMINI STUDIO. Листай дни и месяцы, отмечай дела выполненными прямо на экране."))
            .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .accessoryInline, .accessoryCircular, .accessoryRectangular])
            .contentMarginsDisabled()
    }
}

func link(_ day: String? = nil, new: Bool = false) -> URL {
    var s = "\(GominiShared.scheme)://calendar"
    var q: [String] = []
    if let day { q.append("day=\(day)") }
    if new { q.append("new=1") }
    if !q.isEmpty { s += "?" + q.joined(separator: "&") }
    return URL(string: s)!
}

struct CalendarView: View {
    @Environment(\.widgetFamily) private var family
    let e: CalEntry
    var body: some View {
        Group {
            switch family {
            case .systemSmall: SmallView(e: e)
            case .systemMedium: MediumView(e: e)
            case .systemLarge, .systemExtraLarge: LargeView(e: e)
            case .accessoryInline: InlineView(e: e)
            case .accessoryCircular: CircularView(e: e)
            case .accessoryRectangular: RectView(e: e)
            default: SmallView(e: e)
            }
        }
        .containerBackground(for: .widget) { family.isAccessory ? Color.clear : Pal.ink }
        .environment(\.colorScheme, .dark)
    }
}
extension WidgetFamily {
    var isAccessory: Bool { self == .accessoryInline || self == .accessoryCircular || self == .accessoryRectangular }
}

// MARK: - small pieces

func timeText(_ it: WItem) -> String {
    if it.allDay { return it.endDay > it.day ? L("Несколько дней") : L("Весь день") }
    return StudioClock.t12(it.startDate)
}

struct DoneButton: View {
    let it: WItem
    var size: CGFloat = 22
    var body: some View {
        Button(intent: ToggleDoneIntent(key: it.id)) {
            ZStack {
                Circle().strokeBorder(it.done ? Pal.tag(it.color) : Pal.faint, lineWidth: 1.6)
                if it.done {
                    Circle().fill(Pal.tag(it.color))
                    Image(systemName: "checkmark").font(.system(size: size * 0.46, weight: .heavy)).foregroundStyle(Pal.ink)
                }
            }
            .frame(width: size, height: size)
            .frame(width: size + 14, height: size + 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct NavButton<I: AppIntent>: View {
    let symbol: String
    let intent: I
    var size: CGFloat = 26
    var body: some View {
        Button(intent: intent) {
            Image(systemName: symbol).font(.system(size: 12, weight: .bold)).foregroundStyle(Pal.paper)
                .frame(width: size, height: size).background(Pal.card, in: Circle())
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

struct TodayButton: View {
    let visible: Bool
    var body: some View {
        Button(intent: TodayIntent()) {
            Text(L("Сегодня")).font(.system(size: 11, weight: .bold)).foregroundStyle(Pal.red)
                .padding(.horizontal, 9).frame(height: 26).background(Pal.red.opacity(0.16), in: Capsule())
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .opacity(visible ? 1 : 0).allowsHitTesting(visible)
    }
}

/// One line of the agenda: colour bar, title, time, tick.
struct AgendaRow: View {
    let it: WItem
    let e: CalEntry
    var height: CGFloat = 30
    var body: some View {
        let now = e.isNow(it)
        HStack(spacing: 8) {
            RoundedRectangle(cornerRadius: 1.5).fill(Pal.tag(it.color).opacity(it.done ? 0.4 : 1)).frame(width: 3, height: height - 6)
            Link(destination: link(it.day)) {
                VStack(alignment: .leading, spacing: 1) {
                    Text(it.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(it.done ? Pal.muted : Pal.paper)
                        .strikethrough(it.done, color: Pal.muted).lineLimit(1)
                    Text(now ? "\(L("Сейчас")) · \(timeText(it))" : timeText(it)).font(.system(size: 10.5, weight: .medium))
                        .foregroundStyle(now ? Pal.red : Pal.muted).lineLimit(1)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            if it.canDone { DoneButton(it: it, size: 20) }
        }
        .frame(height: height)
    }
}

func dayTitle(_ day: String, today: String) -> String {
    let date = StudioClock.dayMonth(day)
    if day == today { return "\(L("Сегодня")) · \(date)" }
    if day == StudioClock.addDays(today, 1) { return "\(L("Завтра")) · \(date)" }
    if day == StudioClock.addDays(today, -1) { return "\(L("Вчера")) · \(date)" }
    return "\(StudioClock.weekdayShort(day).capitalized), \(date)"
}

struct EmptyDay: View {
    let day: String
    var loaded = true
    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "sparkles").font(.system(size: 13, weight: .semibold)).foregroundStyle(Pal.faint)
            Text(loaded ? L("Свободный день") : L("Откройте GOMINI, чтобы загрузить")).font(.system(size: 13, weight: .medium)).foregroundStyle(Pal.muted)
            Spacer()
            Link(destination: link(day, new: true)) {
                Text(L("+ Событие")).font(.system(size: 11, weight: .bold)).foregroundStyle(Pal.red)
            }
        }
        .frame(height: 30)
    }
}

// MARK: - small

struct SmallView: View {
    let e: CalEntry
    var body: some View {
        let p = StudioClock.parts(e.today) ?? (2026, 1, 1)
        let todays = e.items(on: e.today)
        let left = todays.filter { !$0.done }.count
        let nx = e.next
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text("\(p.d)").font(.system(size: 40, weight: .black)).italic().foregroundStyle(Pal.paper).minimumScaleFactor(0.8)
                VStack(alignment: .leading, spacing: 0) {
                    Text(StudioClock.weekdayShort(e.today).uppercased()).font(.system(size: 11, weight: .heavy)).foregroundStyle(Pal.red)
                    Text(StudioClock.month(e.today)).font(.system(size: 11, weight: .medium)).foregroundStyle(Pal.muted)
                }
                Spacer(minLength: 0)
            }
            Text(!e.loaded ? L("Откройте GOMINI") : todays.isEmpty ? L("Дел нет") : left == 0 ? L("Всё сделано ✦") : L("Осталось: {0}", "\(left)"))
                .font(.system(size: 11.5, weight: .semibold)).foregroundStyle(left == 0 && !todays.isEmpty ? Pal.tag("green") : Pal.muted).lineLimit(1).padding(.top, 1)
            Spacer(minLength: 4)
            if let nx {
                HStack(spacing: 7) {
                    RoundedRectangle(cornerRadius: 1.5).fill(Pal.tag(nx.item.color)).frame(width: 3, height: 38)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(nx.day == e.today ? (e.isNow(nx.item) ? L("СЕЙЧАС") : L("ДАЛЕЕ")) : L("ЗАВТРА")).font(.system(size: 9, weight: .heavy)).foregroundStyle(Pal.red)
                        Text(nx.item.title).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(Pal.paper).lineLimit(2)
                        Text(timeText(nx.item)).font(.system(size: 10.5, weight: .medium)).foregroundStyle(Pal.muted)
                    }
                    Spacer(minLength: 0)
                    if nx.item.canDone { DoneButton(it: nx.item, size: 22) }
                }
            } else {
                Text(e.loaded ? L("Впереди свободно") : L("Календарь ещё не загружен")).font(.system(size: 12, weight: .medium)).foregroundStyle(Pal.muted)
            }
        }
        .padding(.leading, 16).padding(.trailing, 8).padding(.vertical, 14)
        .widgetURL(link(e.today))
    }
}

// MARK: - medium

struct MediumView: View {
    let e: CalEntry
    var body: some View {
        let day = e.selected
        let p = StudioClock.parts(day) ?? (2026, 1, 1)
        let list = e.items(on: day)
        let shown = Array(list.prefix(3))
        HStack(alignment: .top, spacing: 14) {
            VStack(alignment: .leading, spacing: 0) {
                Text(StudioClock.weekdayLong(day)).font(.system(size: 12, weight: .heavy)).foregroundStyle(day == e.today ? Pal.red : Pal.muted).lineLimit(1)
                Text("\(p.d)").font(.system(size: 46, weight: .black)).italic().foregroundStyle(Pal.paper).minimumScaleFactor(0.7).lineLimit(1)
                Text("\(StudioClock.month(day)) \(String(p.y))").font(.system(size: 11, weight: .medium)).foregroundStyle(Pal.muted).lineLimit(1)
                Spacer(minLength: 4)
                HStack(spacing: 5) {
                    NavButton(symbol: "chevron.left", intent: ShiftDayIntent(delta: -1))
                    NavButton(symbol: "chevron.right", intent: ShiftDayIntent(delta: 1))
                    if day != e.today { NavButton(symbol: "arrow.uturn.backward", intent: TodayIntent()) }
                }
            }
            .frame(width: 104, alignment: .leading)

            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(list.isEmpty ? dayTitle(day, today: e.today) : "\(dayTitle(day, today: e.today))").font(.system(size: 11, weight: .bold)).foregroundStyle(Pal.muted).lineLimit(1)
                    Spacer(minLength: 0)
                    if list.count > shown.count { Text(L("ещё {0}", "\(list.count - shown.count)")).font(.system(size: 10.5, weight: .bold)).foregroundStyle(Pal.red) }
                    else { Link(destination: link(day, new: true)) { Image(systemName: "plus").font(.system(size: 11, weight: .heavy)).foregroundStyle(Pal.red).frame(width: 22, height: 16) } }
                }
                .frame(height: 16)
                if shown.isEmpty { EmptyDay(day: day, loaded: e.loaded) }
                ForEach(shown) { AgendaRow(it: $0, e: e, height: 31) }
                Spacer(minLength: 0)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 14)
        .widgetURL(link(day))
    }
}

// MARK: - large: month grid + agenda of the selected day

struct LargeView: View {
    let e: CalEntry
    var body: some View {
        let mp = StudioClock.parts(e.month) ?? (2026, 1, 1)
        let lead = StudioClock.weekday(e.month)
        let weeks = (lead + StudioClock.daysInMonth(e.month) + 6) / 7
        let list = e.items(on: e.selected)
        let rows = weeks >= 6 ? 3 : 4
        let shown = Array(list.prefix(rows))
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                Text(StudioClock.month(e.month)).font(.system(size: 20, weight: .heavy)).foregroundStyle(Pal.paper)
                Text(String(mp.y)).font(.system(size: 20, weight: .medium)).foregroundStyle(Pal.muted)
                Spacer(minLength: 0)
                NavButton(symbol: "chevron.left", intent: ShiftMonthIntent(delta: -1), size: 28)
                TodayButton(visible: e.selected != e.today || e.month != StudioClock.monthStart(e.today))
                NavButton(symbol: "chevron.right", intent: ShiftMonthIntent(delta: 1), size: 28)
            }
            .frame(height: 30)
            HStack(spacing: 0) {
                ForEach(0..<7, id: \.self) { i in
                    Text(StudioClock.weekdayShort(StudioClock.addDays("2024-01-01", i)).uppercased()).font(.system(size: 9.5, weight: .bold)).foregroundStyle(i > 4 ? Pal.red.opacity(0.8) : Pal.faint).frame(maxWidth: .infinity)
                }
            }
            .frame(height: 14).padding(.top, 2)
            VStack(spacing: 0) {
                ForEach(0..<weeks, id: \.self) { w in
                    HStack(spacing: 0) {
                        ForEach(0..<7, id: \.self) { c in
                            let day = StudioClock.addDays(e.month, w * 7 + c - lead)
                            DayCell(e: e, day: day, inMonth: StudioClock.monthStart(day) == e.month)
                        }
                    }
                    .frame(height: 25)
                }
            }
            Rectangle().fill(Pal.paper.opacity(0.08)).frame(height: 1).padding(.vertical, 6)
            HStack {
                Text(dayTitle(e.selected, today: e.today)).font(.system(size: 12, weight: .bold)).foregroundStyle(Pal.paper).lineLimit(1)
                if list.count > shown.count { Text("· " + L("ещё {0}", "\(list.count - shown.count)")).font(.system(size: 11, weight: .semibold)).foregroundStyle(Pal.red) }
                Spacer(minLength: 0)
                Link(destination: link(e.selected, new: true)) { Text(L("+ Событие")).font(.system(size: 11, weight: .bold)).foregroundStyle(Pal.red).frame(height: 18) }
            }
            .frame(height: 18)
            VStack(spacing: 0) {
                if shown.isEmpty { EmptyDay(day: e.selected, loaded: e.loaded) }
                ForEach(shown) { AgendaRow(it: $0, e: e, height: 30) }
            }
            .padding(.top, 2)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16).padding(.vertical, 14)
        .widgetURL(link(e.selected))
    }
}

struct DayCell: View {
    let e: CalEntry
    let day: String
    let inMonth: Bool
    var body: some View {
        let isToday = day == e.today, isSel = day == e.selected
        let n = StudioClock.parts(day)?.d ?? 0
        Button(intent: SelectDayIntent(day: day)) {
            VStack(spacing: 1) {
                ZStack {
                    if isToday { Circle().fill(Pal.red) }
                    else if isSel { Circle().strokeBorder(Pal.paper, lineWidth: 1.5) }
                    Text("\(n)").font(.system(size: 12.5, weight: isToday || isSel ? .heavy : .semibold)).monospacedDigit()
                        .foregroundStyle(isToday ? Color.white : Pal.paper.opacity(inMonth ? 1 : 0.28))
                }
                .frame(width: 21, height: 21)
                HStack(spacing: 2) {
                    ForEach(e.dots(day), id: \.self) { c in Circle().fill(Pal.tag(c).opacity(inMonth ? 1 : 0.4)).frame(width: 3.5, height: 3.5) }
                }
                .frame(height: 3.5)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Lock Screen

struct InlineView: View {
    let e: CalEntry
    var body: some View {
        if let n = e.next {
            Text("\(n.day == e.today ? "" : L("Завтра") + " ")\(timeText(n.item)) \(n.item.title)")
        } else { Text(L("Календарь свободен")) }
    }
}

struct CircularView: View {
    let e: CalEntry
    var body: some View {
        let list = e.items(on: e.today)
        let total = max(list.count, 1), done = list.filter(\.done).count
        Gauge(value: Double(done), in: 0...Double(total)) {
            Text(L("дел"))
        } currentValueLabel: {
            Text(list.isEmpty ? "–" : "\(list.count - done)").font(.system(size: 18, weight: .heavy))
        }
        .gaugeStyle(.accessoryCircularCapacity)
        .widgetURL(link(e.today))
    }
}

struct RectView: View {
    let e: CalEntry
    var body: some View {
        let list = e.items(on: e.today).filter { !$0.done && ($0.allDay || $0.endDate > e.date) }
        VStack(alignment: .leading, spacing: 2) {
            Text(list.isEmpty ? L("Сегодня свободно") : L("Сегодня · осталось {0}", "\(list.count)")).font(.system(size: 12, weight: .bold)).widgetAccentable()
            ForEach(list.prefix(2)) { it in
                Text("\(timeText(it)) \(it.title)").font(.system(size: 12.5, weight: .medium)).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .widgetURL(link(e.today))
    }
}
