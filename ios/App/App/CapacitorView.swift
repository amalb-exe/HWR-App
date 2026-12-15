import SwiftUI
import Capacitor
import WidgetKit
#if canImport(ActivityKit)
import ActivityKit
#endif

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        HWRBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/** Registers the app's own native plugins. */
class HWRBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(WidgetBridgePlugin())
    }
}

let hwrAppGroup = "group.app.unimanager.hwr"

/** Upcoming lectures from the web app → home screen widget (App Group) and Live Activity. */
@objc(WidgetBridgePlugin)
public class WidgetBridgePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WidgetBridgePlugin"
    public let jsName = "WidgetBridge"
    public let pluginMethods: [CAPPluginMethod] = [CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise)]

    @objc func update(_ call: CAPPluginCall) {
        let json = call.getString("json") ?? "[]"
        UserDefaults(suiteName: hwrAppGroup)?.set(json, forKey: "lectures")
        WidgetCenter.shared.reloadAllTimelines()
        if #available(iOS 16.2, *) {
            Task { await LectureActivities.sync(json) }
        }
        call.resolve()
    }
}

#if canImport(ActivityKit)
/** Same definition as in the widget extension (ActivityKit matches the type by name). */
@available(iOS 16.1, *)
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

@available(iOS 16.2, *)
enum LectureActivities {
    struct Item: Decodable {
        let uid: String
        let title: String
        let room: String?
        let start: Double
        let end: Double
        let url: String?
        let code: String?
    }

    /** Shows the next lecture as Live Activity from 90 minutes before its start until its end. */
    static func sync(_ json: String) async {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return }
        let items = (try? JSONDecoder().decode([Item].self, from: Data(json.utf8))) ?? []
        let now = Date().timeIntervalSince1970
        let next = items.first { $0.end > now }
        let due = next.flatMap { $0.start - now <= 90 * 60 ? $0 : nil }
        for activity in Activity<LectureActivityAttributes>.activities where activity.attributes.uid != due?.uid {
            await activity.end(nil, dismissalPolicy: .immediate)
        }
        guard let n = due else { return }
        let state = LectureActivityAttributes.ContentState(
            room: n.room ?? "", start: Date(timeIntervalSince1970: n.start), end: Date(timeIntervalSince1970: n.end), url: n.url, code: n.code)
        let content = ActivityContent(state: state, staleDate: Date(timeIntervalSince1970: n.end))
        if let current = Activity<LectureActivityAttributes>.activities.first(where: { $0.attributes.uid == n.uid }) {
            await current.update(content)
        } else {
            _ = try? Activity.request(attributes: LectureActivityAttributes(uid: n.uid, title: n.title), content: content)
        }
    }
}
#endif
