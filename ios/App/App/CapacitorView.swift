import SwiftUI
import Capacitor
import WidgetKit
import WebKit
import AVFoundation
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
        bridge?.registerPluginInstance(MeetingViewPlugin())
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

// MARK: - In-app meeting (BigBlueButton)

/** Opens BBB inside the app: WKWebView with mic/camera, audio session for background/lock screen. */
@objc(MeetingViewPlugin)
public class MeetingViewPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MeetingViewPlugin"
    public let jsName = "MeetingView"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setDnd", returnType: CAPPluginReturnPromise),
    ]

    @objc func open(_ call: CAPPluginCall) {
        guard let s = call.getString("url"), let url = URL(string: s), url.scheme == "https" else {
            call.reject("Ungültiger Meeting-Link")
            return
        }
        let code = call.getString("code") ?? ""
        let title = call.getString("title") ?? "Online-Vorlesung"
        DispatchQueue.main.async {
            let vc = MeetingViewController(url: url, code: code, meetingTitle: title)
            vc.modalPresentationStyle = .fullScreen
            self.bridge?.viewController?.present(vc, animated: true)
            call.resolve()
        }
    }

    /** iOS has no public DND API – the web app runs a Shortcut instead. */
    @objc func setDnd(_ call: CAPPluginCall) {
        call.resolve(["ok": false])
    }
}

final class MeetingViewController: UIViewController, WKUIDelegate, WKNavigationDelegate {
    private let url: URL
    private let code: String
    private let meetingTitle: String
    private var web: WKWebView!
    private var bgTask: UIBackgroundTaskIdentifier = .invalid

    init(url: URL, code: String, meetingTitle: String) {
        self.url = url
        self.code = code
        self.meetingTitle = meetingTitle
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(white: 0.1, alpha: 1)
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        if !code.isEmpty {
            config.userContentController.addUserScript(WKUserScript(source: Self.fillScript(code), injectionTime: .atDocumentEnd, forMainFrameOnly: true))
        }
        web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = self
        web.navigationDelegate = self
        web.translatesAutoresizingMaskIntoConstraints = false

        let bar = UIView()
        bar.translatesAutoresizingMaskIntoConstraints = false
        let label = UILabel()
        label.text = meetingTitle
        label.textColor = .white
        label.font = .preferredFont(forTextStyle: .subheadline)
        label.translatesAutoresizingMaskIntoConstraints = false
        let close = UIButton(type: .system)
        close.setTitle("Beenden", for: .normal)
        close.translatesAutoresizingMaskIntoConstraints = false
        close.addTarget(self, action: #selector(closeTapped), for: .touchUpInside)
        bar.addSubview(label)
        bar.addSubview(close)
        view.addSubview(bar)
        view.addSubview(web)
        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            bar.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            bar.heightAnchor.constraint(equalToConstant: 44),
            label.leadingAnchor.constraint(equalTo: bar.leadingAnchor, constant: 16),
            label.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            label.trailingAnchor.constraint(lessThanOrEqualTo: close.leadingAnchor, constant: -8),
            close.trailingAnchor.constraint(equalTo: bar.trailingAnchor, constant: -16),
            close.centerYAnchor.constraint(equalTo: bar.centerYAnchor),
            web.topAnchor.constraint(equalTo: bar.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
        ])
        activateAudio()
        UIApplication.shared.isIdleTimerDisabled = true
        NotificationCenter.default.addObserver(self, selector: #selector(didEnterBackground), name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(willEnterForeground), name: UIApplication.willEnterForegroundNotification, object: nil)
        // Moodle session cookies (native HTTP) → meeting WebView, so Moodle BBB links join directly.
        let cookies = HTTPCookieStorage.shared.cookies?.filter { $0.domain.hasSuffix("hwr-berlin.de") } ?? []
        let store = web.configuration.websiteDataStore.httpCookieStore
        let group = DispatchGroup()
        for c in cookies {
            group.enter()
            store.setCookie(c) { group.leave() }
        }
        group.notify(queue: .main) { [weak self] in
            guard let self else { return }
            self.web.load(URLRequest(url: self.url))
        }
    }

    /** playAndRecord keeps the meeting audio (and mic) alive with the screen locked (UIBackgroundModes audio/voip). */
    private func activateAudio() {
        let s = AVAudioSession.sharedInstance()
        try? s.setCategory(.playAndRecord, mode: .videoChat, options: [.mixWithOthers, .allowBluetooth, .allowBluetoothA2DP, .defaultToSpeaker])
        try? s.setActive(true)
    }

    @objc private func didEnterBackground() {
        activateAudio()
        if bgTask == .invalid {
            bgTask = UIApplication.shared.beginBackgroundTask(withName: "hwr-meeting") { [weak self] in self?.endBackgroundTask() }
        }
    }

    @objc private func willEnterForeground() {
        endBackgroundTask()
    }

    private func endBackgroundTask() {
        if bgTask != .invalid {
            UIApplication.shared.endBackgroundTask(bgTask)
            bgTask = .invalid
        }
    }

    @objc private func closeTapped() {
        web.stopLoading()
        web.loadHTMLString("", baseURL: nil)
        UIApplication.shared.isIdleTimerDisabled = false
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        endBackgroundTask()
        NotificationCenter.default.removeObserver(self)
        dismiss(animated: true)
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.grant)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if navigationAction.targetFrame == nil { webView.load(navigationAction.request) }
        return nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let u = navigationAction.request.url, let s = u.scheme?.lowercased(), !["https", "http", "about", "blob", "data"].contains(s) {
            UIApplication.shared.open(u)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    /** Fills the access code field of the BBB/Greenlight join page (React-safe), retried while rendering. */
    static func fillScript(_ code: String) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: [code])) ?? Data("[\"\"]".utf8)
        let arg = String(data: data, encoding: .utf8) ?? "[\"\"]"
        return "(function(c){var n=0;function f(){var done=false;document.querySelectorAll('input').forEach(function(i){"
            + "var k=((i.name||'')+' '+(i.id||'')+' '+(i.placeholder||'')+' '+(i.getAttribute('aria-label')||'')).toLowerCase();"
            + "if(/access|code|zugang|passw|pin/.test(k)&&i.type!=='hidden'&&!i.value){var s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;"
            + "s.call(i,c);i.dispatchEvent(new Event('input',{bubbles:true}));i.dispatchEvent(new Event('change',{bubbles:true}));done=true;}});"
            + "if(!done&&n++<40)setTimeout(f,500);}f();})(\(arg)[0])"
    }
}
