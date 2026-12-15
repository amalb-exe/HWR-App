import ActivityKit
import SwiftUI
import WidgetKit

private let appGroup = "group.app.unimanager.hwr"

struct LectureItem: Decodable, Hashable {
    let uid: String
    let title: String
    let room: String?
    let start: Double
    let end: Double
    let url: String?
    let code: String?
    let online: Bool?

    var startDate: Date { Date(timeIntervalSince1970: start) }
    var endDate: Date { Date(timeIntervalSince1970: end) }
    var joinURL: URL? { url.flatMap(URL.init(string:)) }
}

private func loadLectures() -> [LectureItem] {
    let json = UserDefaults(suiteName: appGroup)?.string(forKey: "lectures") ?? "[]"
    return (try? JSONDecoder().decode([LectureItem].self, from: Data(json.utf8))) ?? []
}

struct NextEntry: TimelineEntry {
    let date: Date
    let lecture: LectureItem?
}

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> NextEntry {
        NextEntry(date: .now, lecture: LectureItem(uid: "x", title: "Makroökonomie", room: "6B.2.01", start: Date().addingTimeInterval(1800).timeIntervalSince1970, end: Date().addingTimeInterval(7200).timeIntervalSince1970, url: nil, code: nil, online: false))
    }

    func getSnapshot(in context: Context, completion: @escaping (NextEntry) -> Void) {
        completion(NextEntry(date: .now, lecture: loadLectures().first { $0.endDate > .now } ?? placeholder(in: context).lecture))
    }

    /** One entry now and one at the end of each upcoming lecture, so the widget rolls over by itself. */
    func getTimeline(in context: Context, completion: @escaping (Timeline<NextEntry>) -> Void) {
        let upcoming = Array(loadLectures().filter { $0.endDate > .now }.prefix(8))
        var entries = [NextEntry(date: .now, lecture: upcoming.first)]
        for (i, l) in upcoming.enumerated() {
            entries.append(NextEntry(date: l.endDate, lecture: i + 1 < upcoming.count ? upcoming[i + 1] : nil))
        }
        completion(Timeline(entries: entries, policy: .atEnd))
    }
}

struct NextLectureView: View {
    @Environment(\.widgetFamily) var family
    let entry: NextEntry

    var body: some View {
        if let l = entry.lecture {
            VStack(alignment: .leading, spacing: 3) {
                Text("Nächste Vorlesung").font(.caption2).foregroundStyle(.secondary)
                Text(l.title).font(.headline).lineLimit(family == .systemSmall ? 2 : 1)
                Text("\(l.startDate, style: .time)\(l.room.map { $0.isEmpty ? "" : " · \($0)" } ?? "")")
                    .font(.caption).foregroundStyle(.secondary)
                if l.startDate > entry.date {
                    Text(l.startDate, style: .relative).font(.caption.bold()).foregroundStyle(.orange)
                } else {
                    Text("läuft bis \(l.endDate, style: .time)").font(.caption.bold()).foregroundStyle(.green)
                }
                Spacer(minLength: 0)
                if family != .systemSmall, let url = l.joinURL {
                    HStack {
                        Link(destination: url) {
                            Label(url.host?.contains("teams") == true ? "Teams beitreten" : "Beitreten", systemImage: "video.fill")
                                .font(.caption.bold()).padding(.horizontal, 10).padding(.vertical, 6)
                                .background(Color.blue, in: Capsule()).foregroundStyle(.white)
                        }
                        if let code = l.code { Text("Code: \(code)").font(.caption.monospaced()) }
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .widgetURL(family == .systemSmall ? l.joinURL : nil)
        } else {
            Text("Keine anstehende Vorlesung").font(.caption).foregroundStyle(.secondary)
        }
    }
}

struct NextLectureWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NextLecture", provider: Provider()) { entry in
            if #available(iOS 17.0, *) {
                NextLectureView(entry: entry).containerBackground(.fill.tertiary, for: .widget)
            } else {
                NextLectureView(entry: entry).padding()
            }
        }
        .configurationDisplayName("Nächste Vorlesung")
        .description("Raum, Countdown und Beitreten-Button")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

/** Same definition as in the app (ActivityKit matches the type by name). */
struct LectureActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        var room: String
        var start: Date
        var end: Date
        var url: String?
        var code: String?
    }
    var uid: String
    var title: String
}

struct LectureLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: LectureActivityAttributes.self) { ctx in
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(ctx.attributes.title).font(.headline).lineLimit(1)
                    Text(ctx.state.room.isEmpty ? "Online" : ctx.state.room).font(.caption).foregroundStyle(.secondary)
                    if let code = ctx.state.code { Text("Code: \(code)").font(.caption.monospaced()) }
                }
                Spacer()
                VStack(alignment: .trailing, spacing: 4) {
                    Text(timerInterval: Date.now...max(ctx.state.start, Date.now), countsDown: true)
                        .font(.title3.monospacedDigit().bold()).multilineTextAlignment(.trailing).frame(maxWidth: 90)
                    if let s = ctx.state.url, let url = URL(string: s) {
                        Link("Beitreten", destination: url).font(.caption.bold())
                    }
                }
            }
            .padding()
        } dynamicIsland: { ctx in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) { Text(ctx.attributes.title).font(.headline).lineLimit(1) }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(timerInterval: Date.now...max(ctx.state.start, Date.now), countsDown: true).monospacedDigit().frame(maxWidth: 70)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    HStack {
                        Text(ctx.state.room.isEmpty ? "Online" : ctx.state.room)
                        Spacer()
                        if let s = ctx.state.url, let url = URL(string: s) { Link("Beitreten", destination: url).bold() }
                    }
                }
            } compactLeading: {
                Image(systemName: "graduationcap.fill")
            } compactTrailing: {
                Text(timerInterval: Date.now...max(ctx.state.start, Date.now), countsDown: true).monospacedDigit().frame(maxWidth: 52)
            } minimal: {
                Image(systemName: "graduationcap.fill")
            }
        }
    }
}

@main
struct HWRWidgets: WidgetBundle {
    var body: some Widget {
        NextLectureWidget()
        LectureLiveActivity()
    }
}
