import Foundation
import UIKit
import WebKit
import NodeFS
import WebRuntime
import NativeTools

struct LabCase: Codable {
  var id: String
  var kind: String
  var directory: String
  var route: String
  var checks: [[String: String]]
  var edits: [Edit]
  var runtimeHash: String
  var projectHash: String
  var workloadHash: String
  /// Next only: how many times the runtime starts again after the first, in a new page on the same browser store.
  var restarts: Int?
  /// Staged with `--warm`: the first start asks for an earlier run's fetched files in one batch.
  var warm: Bool?
  struct Edit: Codable { var path: String; var before: String; var after: String }
}

@MainActor final class Lab: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
  let surface = UIView()
  /// What the lab is doing, over the browser until the page has loaded, so a long unpack or start isn't a
  /// blank screen.
  private let status = UILabel()
  private var browser: WKWebView!
  private var control: WKWebView!
  private let server = Loopback()
  private var root: URL!
  private var runtime: URL!
  private var output: URL!
  private var config: LabCase!
  private var origin = ""
  private let fetchToken = UUID().uuidString
  private var events: [[String: Any]] = []
  private var phases: [[String: Any]] = []
  private var ended = false
  private var harnessHash = ""
  private var progressAt = Date.distantPast
  private let started = Date()

  func start() async {
    // A warm phone runs slower (iOS throttles from "serious"), so a run starts cool: that wait doesn't count
    // toward the run's 600 seconds. Its thermal state and the wait go in the report.
    let cooling = await coolDown()
    // From the start, so a run that hangs anywhere, unpacking included, still ends with a report.
    Task { [weak self] in
      try? await Task.sleep(for: .seconds(600))
      guard let self, !self.ended else { return }
      self.finish(error: "Run exceeded 600 seconds")
    }
    do {
      let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
      showStatus("Opening a case")
      let name = try caseName(in: documents)
      events.append(cooling)
      freeEarlierCases(in: documents, keeping: name)
      guard name.range(of: "^[A-Za-z0-9_-]+$", options: .regularExpression) != nil else { throw failure("Invalid case name") }
      let folder = documents.appendingPathComponent(name)
      let transferred = documents.appendingPathComponent(name + ".labpack")
      let package = FileManager.default.fileExists(atPath: transferred.path) ? transferred : Bundle.main.url(forResource: "Payload", withExtension: "labpack")
      if let package {
        guard !FileManager.default.fileExists(atPath: folder.path) else { throw failure("Run folder already exists") }
        showStatus("Unpacking \(name)\nA project with its node_modules takes a minute.")
        try await Task.detached { try LabPackage.unpack(package, to: folder) }.value
        if package == transferred { try FileManager.default.removeItem(at: package) }
      }
      config = try JSONDecoder().decode(LabCase.self, from: Data(contentsOf: folder.appendingPathComponent("case.json")))
      root = folder.appendingPathComponent("project")
      runtime = folder.appendingPathComponent("runtime")
      output = folder.appendingPathComponent("results")
      try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
      guard ["vite", "next", "node", "static"].contains(config.kind), config.route.hasPrefix("/"), !config.route.hasPrefix("//") else { throw failure("Invalid runtime or route") }
      // Each web view gets a persistent store of its own, new for this run, as RepoGo's are persistent: WebKit
      // gives an ephemeral store no origin private file system. A new store starts cold; earlier runs' stores are
      // removed alongside, without waiting, as removing one can take WebKit a long while.
      Task {
        for identifier in await WKWebsiteDataStore.allDataStoreIdentifiers { try? await WKWebsiteDataStore.remove(forIdentifier: identifier) }
      }
      control = makeWebView(runtimeHost: true)
      browser = makeWebView()
      for view in [control!, browser!] {
        view.frame = surface.bounds
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        surface.addSubview(view)
      }
      surface.bringSubviewToFront(status)
      server.handler = { [weak self] method, target, headers, body in
        guard let self else { return Reply(status: 503) }
        return await self.serve(method, target, headers, body)
      }
      let port = try await server.start()
      origin = "http://127.0.0.1:\(port)"
      guard let fingerprint = Bundle.main.object(forInfoDictionaryKey: "RuntimeLabHarnessHash") as? String,
        fingerprint.count == 64 else { throw failure("Missing harness build fingerprint; use install.sh") }
      harnessHash = fingerprint
      let cold = Date()
      // Next, or (`node`) any other project with a dev script, started in the runtime as RepoGo starts it.
      if runsInRuntime {
        showStatus("Starting \(config.kind == "next" ? "Next.js" : devCommand(for: appRoot).joined(separator: " "))")
        try await load(control, path: "/__repogo/node/runtime/host.html")
        let capabilities = try await js(control, "return {readableStreamAsyncIterator: typeof ReadableStream.prototype[Symbol.asyncIterator], userAgent: navigator.userAgent}")
        events.append(["kind": "browser-capabilities", "value": capabilities ?? NSNull()])
        // The variables of the project's environment.json service, as RepoGo starts Next with; staged with --env.
        // envFrom's values are shared from another environment, which the lab can't reach: their names are recorded.
        let environment = NodeEnvironment.read(root)
        events.append(["kind": "environment", "service": environment?.service ?? NSNull(), "variables": environment?.env.count ?? 0,
          "missingEnvFrom": environment?.envFrom ?? []])
        try await startServer()
      }
      try await measure("cold", since: cold, navigate: true)
      try await measure("warm", since: Date(), navigate: true)
      if !config.edits.isEmpty {
        let begin = Date()
        for edit in config.edits {
          let url = try contained(root, edit.path)
          let source = try String(contentsOf: url, encoding: .utf8)
          guard !edit.before.isEmpty, source.contains(edit.before) else { throw failure("Edit marker missing: \(edit.path)") }
          try source.replacingOccurrences(of: edit.before, with: edit.after).write(to: url, atomically: true, encoding: .utf8)
        }
        if config.kind == "vite" {
          let mapURL = root.deletingLastPathComponent().appendingPathComponent("files.json")
          guard var map = try JSONSerialization.jsonObject(with: Data(contentsOf: mapURL)) as? [String: Any] else { throw failure("Invalid Vite files map") }
          let appRoot = root.appendingPathComponent(String(config.directory.dropFirst())).standardizedFileURL
          for edit in config.edits {
            let edited = try contained(root, edit.path)
            guard edited.path.hasPrefix(appRoot.standardizedFileURL.path + "/") else { throw failure("Edit outside Vite app") }
            let key = String(edited.path.dropFirst(appRoot.standardizedFileURL.path.count))
            map[key] = try String(contentsOf: edited, encoding: .utf8)
          }
          try JSONSerialization.data(withJSONObject: map).write(to: mapURL, options: .atomic)
        }
        if runsInRuntime {
          _ = try await js(control, "return await window.repogoChanged()")
          try await measure("edit", since: begin, navigate: true)
        } else {
          _ = try await js(browser, "window.__labPreviousFrame = document.querySelector('iframe'); return await window.__repogoReload()")
          try await wait(browser, expression: "document.querySelector('iframe') && document.querySelector('iframe') !== window.__labPreviousFrame")
          try await measure("edit", since: begin, navigate: false)
        }
      }
      // The project opened again later: the runtime stopped, then started from nothing in a new page, as RepoGo's
      // host is, but on the same browser store, so what the first run kept there (OPFS) is there to read.
      for restart in 0..<(runsInRuntime ? config.restarts ?? 0 : 0) {
        let begin = Date()
        showStatus("Restarting")
        _ = try? await js(control, "await window.repogoStop?.(); return true")
        let store = control.configuration.websiteDataStore
        control.removeFromSuperview()
        control = makeWebView(store: store, runtimeHost: true)
        control.frame = surface.bounds
        control.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        surface.insertSubview(control, belowSubview: browser)
        try await load(control, path: "/__repogo/node/runtime/host.html")
        try await startServer()
        try await measure(restart == 0 ? "restart" : "restart\(restart + 1)", since: begin, navigate: true)
      }
      finish(error: nil)
    } catch {
      if let browser, let output, let image = try? await browser.takeSnapshot(configuration: nil), let png = image.pngData() {
        try? png.write(to: output.appendingPathComponent("failure.png"))
      }
      finish(error: (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String ?? error.localizedDescription)
    }
  }

  /// Whether the case's server runs in the Node runtime: a Next app, or any other project's dev script (`node`).
  private var runsInRuntime: Bool { config.kind == "next" || config.kind == "node" }
  /// The staged app folder (the case's `directory` within the project).
  private var appRoot: URL { root.appendingPathComponent(String(config.directory.dropFirst())) }

  /// Starts the app's server in the runtime: `next dev`, or the dev script with the project's package manager
  /// (WebRuntime's devCommand, what RepoGo runs).
  private func startServer() async throws {
    let environment = NodeEnvironment.read(root)
    var env = environment?.env ?? [:]
    if !Self.fsRelay { env["REPOGO_FS_RELAY"] = "0" }
    // Native tools for the packages the project installs at their versions (NativeTools.environment), as RepoGo adds them.
    if Self.nativeSWC {
      let native = NativeTools.environment(for: root)
      events.append(["kind": "native-tools", "env": native, "nextVersion": NativeTools.nextVersion])
      env.merge(native) { own, _ in own }
    }
    let command = devCommand(for: appRoot)
    events.append(["kind": "command", "command": command.joined(separator: " ")])
    _ = try await js(control, "return await window.repogoSpawn(name, args, env, directory, fetchToken)",
      arguments: ["name": command[0], "args": Array(command.dropFirst()), "env": env, "directory": config.directory, "fetchToken": fetchToken])
  }

  /// Waits, at most 10 minutes, for the phone's thermal state to be nominal: what it was, how long it took, and
  /// what it is now.
  private func coolDown() async -> [String: Any] {
    let before = ProcessInfo.processInfo.thermalState.rawValue
    let begin = Date()
    while ProcessInfo.processInfo.thermalState != .nominal, Date().timeIntervalSince(begin) < 600 {
      showStatus("Waiting for the iPhone to cool down (thermal state \(ProcessInfo.processInfo.thermalState.rawValue))\nA warm phone runs slower.")
      try? await Task.sleep(for: .seconds(5))
    }
    return ["kind": "cooling", "thermalStateBefore": before, "waitedMS": Date().timeIntervalSince(begin) * 1000,
      "thermalState": ProcessInfo.processInfo.thermalState.rawValue]
  }

  /// Earlier cases' projects and runtimes, a full copy of a project each, which fill the phone: their results (and
  /// case.json) stay, since the desktop copies them back as a run ends. Such a case can't be opened again.
  private func freeEarlierCases(in documents: URL, keeping name: String) {
    let entries = (try? FileManager.default.contentsOfDirectory(at: documents, includingPropertiesForKeys: nil)) ?? []
    for folder in entries where folder.lastPathComponent != name && FileManager.default.fileExists(atPath: folder.appendingPathComponent("case.json").path) {
      for part in ["project", "runtime", "files.json"] { try? FileManager.default.removeItem(at: folder.appendingPathComponent(part)) }
    }
  }

  /// The case to run: `--case <name>` from the desktop's `lab.mjs run`, otherwise, opened from the home screen,
  /// the most recently staged case on the phone, so its page can be looked at and used.
  private func caseName(in documents: URL) throws -> String {
    let args = CommandLine.arguments
    if let index = args.firstIndex(of: "--case"), args.indices.contains(index + 1) { return args[index + 1] }
    // A case is a folder that has run, or a package copied over that hasn't been unpacked yet.
    let entries = (try? FileManager.default.contentsOfDirectory(at: documents, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
    let staged = entries.filter {
      $0.pathExtension == "labpack" || FileManager.default.fileExists(atPath: $0.appendingPathComponent("case.json").path)
    }
    let modified = { (url: URL) in (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast }
    guard let newest = staged.max(by: { modified($0) < modified($1) }) else {
      throw failure("No staged case on this phone. Stage one with lab.mjs stage, then run it with lab.mjs run.")
    }
    return newest.deletingPathExtension().lastPathComponent
  }

  private func measure(_ phase: String, since begin: Date, navigate: Bool) async throws {
    let eventStart = events.count
    events.append(["kind": "phase-start", "phase": phase])
    if navigate {
      showStatus("Loading \(config.route) (\(phase))")
      try await load(browser, path: config.route)
      status.isHidden = true
    }
    if let response = events.dropFirst(eventStart).last(where: { ($0["kind"] as? String) == "http" && ($0["path"] as? String) == config.route }),
      let status = response["status"] as? Int, status >= 400 {
      throw failure("HTTP \(status): \(response["errorBody"] as? String ?? "Route failed")")
    }
    let loadedMS = Date().timeIntervalSince(begin) * 1000
    for check in config.checks {
      if let selector = check["click"] {
        try await wait(browser, expression: "!!d.querySelector(selector)", arguments: ["selector": selector])
        _ = try await js(browser, Self.document + "d.querySelector(selector).click(); return true", arguments: ["selector": selector])
      } else if let selector = check["selector"] {
        try await wait(browser, expression: "!!d.querySelector(selector) && (text === null || d.querySelector(selector).textContent.includes(text))",
          arguments: ["selector": selector, "text": check["text"].map { $0 as Any } ?? NSNull()])
      } else { throw failure("Each check needs selector or click") }
    }
    let checkedMS = Date().timeIntervalSince(begin) * 1000
    let metrics = try await js(browser, """
      const navigation = performance.getEntriesByType('navigation')[0];
      return { navigation: navigation ? navigation.toJSON() : null,
        paints: performance.getEntriesByType('paint').map(x => ({name:x.name,startTime:x.startTime})),
        resources: performance.getEntriesByType('resource').map(x => ({duration:x.duration,transferSize:x.transferSize,initiatorType:x.initiatorType})) };
      """)
    let snapshot = try await browser.takeSnapshot(configuration: nil)
    if let png = snapshot.pngData() { try png.write(to: output.appendingPathComponent("\(phase).png")) }
    let errors = events.dropFirst(eventStart).filter { ($0["kind"] as? String) == "error" }
    phases.append(["phase": phase, "loadMS": loadedMS, "checksMS": checkedMS,
      "checks": config.checks.count, "status": errors.isEmpty ? (config.checks.isEmpty ? "unverified" : "passed") : "failed",
      "thermalState": ProcessInfo.processInfo.thermalState.rawValue, "metrics": metrics ?? NSNull()])
    if !errors.isEmpty { throw failure("Browser errors during \(phase); see events") }
  }

  private func showStatus(_ text: String) {
    if status.superview == nil {
      status.numberOfLines = 0
      status.textAlignment = .center
      status.font = .preferredFont(forTextStyle: .body)
      status.textColor = .secondaryLabel
      status.translatesAutoresizingMaskIntoConstraints = false
      surface.addSubview(status)
      NSLayoutConstraint.activate([
        status.centerYAnchor.constraint(equalTo: surface.centerYAnchor),
        status.leadingAnchor.constraint(equalTo: surface.leadingAnchor, constant: 24),
        status.trailingAnchor.constraint(equalTo: surface.trailingAnchor, constant: -24),
      ])
    }
    status.text = text
    status.isHidden = false
    surface.bringSubviewToFront(status)
  }

  private static let document = "let d = document; try { d = document.querySelector('iframe')?.contentDocument || document } catch {}\n"

  // Polled from here, one short script at a time, for up to 30 s: a check after a click that loads a new page (Next's
  // hard navigation, as vercel/nextjs-portfolio-starter's "Posts" link does) would otherwise wait forever in a script
  // left running in the page that went away, whose callAsyncJavaScript never answers.
  private func wait(_ view: WKWebView, expression: String, arguments: [String: Any] = [:]) async throws {
    let deadline = Date().addingTimeInterval(30)
    while Date() < deadline {
      if let found = try? await js(view, "\(Self.document) return !!(\(expression));", arguments: arguments) as? Bool, found { return }
      try await Task.sleep(nanoseconds: 50_000_000)
    }
    throw failure("Browser assertion timed out")
  }

  private func load(_ view: WKWebView, path: String) async throws {
    // A per-navigation marker prevents the previous document satisfying readiness.
    let marker = UUID().uuidString
    _ = try? await view.evaluateJavaScript("window.__labLeaving = true")
    guard let url = URL(string: origin + path) else { throw failure("Invalid route") }
    view.load(URLRequest(url: url))
    let deadline = Date().addingTimeInterval(180)
    while Date() < deadline {
      if let ready = try? await view.evaluateJavaScript("!window.__labLeaving && location.origin === '\(origin)' && document.readyState === 'complete'"), ready as? Bool == true {
        events.append(["kind": "navigation", "id": marker])
        return
      }
      try await Task.sleep(for: .milliseconds(100))
    }
    throw failure("Navigation timed out")
  }

  private func js(_ view: WKWebView, _ body: String, arguments: [String: Any] = [:]) async throws -> Any? {
    try await view.callAsyncJavaScript("""
      let timer;
      try {
        return await Promise.race([
          (async () => { \(body) })(),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Script timed out')), 180000) })
        ]);
      } finally { clearTimeout(timer) }
      """, arguments: arguments, in: nil, contentWorld: .page)
  }

  private func makeWebView(store: WKWebsiteDataStore? = nil, inactive: WKPreferences.InactiveSchedulingPolicy? = nil,
    runtimeHost: Bool = false) -> WKWebView {
    let setup = WKWebViewConfiguration()
    // The runtime's page can answer its worker's synchronous NodeFS calls through WebRuntime's handler, as RepoGo's
    // does, unless REPOGO_FS_RELAY=0, which `--fs-xhr` (lab.mjs run --fs-xhr) sets.
    if runtimeHost, let root {
      setup.userContentController.addScriptMessageHandler(NodeFSMessages(root: root), contentWorld: .page, name: NodeFSMessages.name)
    }
    // Next's SWC transforms compiled natively instead of in SWC's WebAssembly build, with `--native-swc`.
    if runtimeHost, Self.nativeSWC {
      NativeTools.register(on: setup.userContentController)
    }
    setup.websiteDataStore = store ?? WKWebsiteDataStore(forIdentifier: UUID())
    if let inactive { setup.preferences.inactiveSchedulingPolicy = inactive }
    setup.userContentController.add(self, name: "lab")
    setup.userContentController.add(self, name: "nodeLog")
    setup.userContentController.addScriptMessageHandler(fileReader, contentWorld: .page, name: "labRead")
    setup.userContentController.addUserScript(WKUserScript(source: """
      // An error in a page being left (`load` marks it before navigating, as its fetches are cancelled) is kept as
      // `left-page-error`: it belongs to the page before, and doesn't fail the phase that replaces it.
      const leaving = () => { try { return !!(window.__labLeaving || top.__labLeaving) } catch { return !!window.__labLeaving } };
      const report = (kind, text) => webkit.messageHandlers.lab.postMessage({kind: kind === 'error' && leaving() ? 'left-page-error' : kind,
        text:String(text).slice(0,8000)});
      addEventListener('error', e => report('error', e.message || 'Resource load error'), true);
      addEventListener('unhandledrejection', e => report('error', e.reason));
      for (const kind of ['log','warn','error']) {
        const original = console[kind];
        console[kind] = (...args) => { report(kind, args.map(String).join(' ')); original(...args) };
      }
      """, injectionTime: .atDocumentStart, forMainFrameOnly: false))
    let view = WKWebView(frame: .zero, configuration: setup)
    view.navigationDelegate = self
    view.isInspectable = true
    return view
  }

  /// A file of the project read in Swift and answered to the page as base64, through a script message handler with a
  /// reply: the transport probe (experiments/webview-probes/transport) times it against a synchronous XHR to NodeFS.
  private lazy var fileReader = FileReader { [weak self] path in
    guard let self, let root = self.root, let url = try? self.contained(root, path) else { return nil }
    return await Task.detached { (try? Data(contentsOf: url))?.base64EncodedString() }.value
  }

  /// Pages kept running beside the run's own for the scheduling probe (experiments/webview-probes/scheduling): one
  /// 1×1 in the window under the browser, as NodeSiteHost attaches its page, and three in no window, with WebKit's
  /// default inactive scheduling, `.throttle` and `.none`. Each page logs its timer and worker ticks.
  private var probeViews: [WKWebView] = []
  private func startSchedulingProbe(path: String) {
    guard probeViews.isEmpty, path.hasPrefix("/") else { return }
    let views: [(String, WKPreferences.InactiveSchedulingPolicy?, Bool)] = [
      ("attached", nil, true), ("detached-default", nil, false), ("detached-throttle", .throttle, false),
      // Spelled out: a bare `.none` here is the Optional's, nil, which is the default policy.
      ("detached-none", WKPreferences.InactiveSchedulingPolicy.none, false),
    ]
    for (label, policy, attached) in views {
      let view = makeWebView(inactive: policy)
      if attached {
        view.frame = CGRect(x: 0, y: 0, width: 1, height: 1)
        surface.insertSubview(view, at: 0)
      }
      probeViews.append(view)
      events.append(["kind": "scheduling-view", "view": label, "attached": attached,
        "policy": policy.map { String(describing: $0.rawValue) } ?? "default", "elapsedMS": Date().timeIntervalSince(started) * 1000])
      if let url = URL(string: origin + path + "?view=" + label) { view.load(URLRequest(url: url)) }
    }
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard !ended else { return }
    if let body = message.body as? [String: Any], body["kind"] as? String == "scheduling-probe", let path = body["path"] as? String {
      startSchedulingProbe(path: path)
    }
    var event = message.body as? [String: Any] ?? ["kind": "runtime", "text": String(describing: message.body)]
    event["elapsedMS"] = Date().timeIntervalSince(started) * 1000
    if events.count < 10000 { events.append(event) }
    if Date().timeIntervalSince(progressAt) >= 5, let output {
      progressAt = Date()
      let progress: [String: Any] = ["events": Array(events.suffix(100)), "phases": phases]
      if let data = try? JSONSerialization.data(withJSONObject: progress) {
        try? data.write(to: output.appendingPathComponent("progress.json"), options: .atomic)
      }
    }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finish(error: "Web content process terminated") }

  private func finish(error: String?) {
    guard !ended else { return }
    ended = true
    let report: [String: Any] = ["schemaVersion": 1, "id": config?.id ?? "unknown",
      "status": error == nil ? (config.checks.isEmpty ? "unverified" : "passed") : "failed",
      "error": error as Any? ?? NSNull(), "phases": phases, "events": events,
      "harnessHash": harnessHash, "runtimeHash": config?.runtimeHash ?? "", "projectHash": config?.projectHash ?? "",
      "workloadHash": config?.workloadHash ?? "", "warm": config?.warm ?? false, "fsRelay": Self.fsRelay, "nativeSWC": Self.nativeSWC,
      "device": UIDevice.current.model, "os": UIDevice.current.systemVersion,
      "startedAt": ISO8601DateFormatter().string(from: started)]
    if let output, let data = try? JSONSerialization.data(withJSONObject: report, options: [.prettyPrinted, .sortedKeys]) {
      try? data.write(to: output.appendingPathComponent("report.json"), options: .atomic)
    }
    if let data = try? JSONSerialization.data(withJSONObject: report, options: [.sortedKeys]), let json = String(data: data, encoding: .utf8) {
      print("LAB_REPORT " + json)
      fflush(stdout)
    }
    print("Runtime Lab: \(error ?? "finished")")
    if let error, !status.isHidden {
      status.textColor = .systemRed
      showStatus("Runtime Lab\n\n\(error)")
    }
    // A run that failed before any page loaded shows why, instead of an empty screen.
    if let error, browser == nil || browser.url == nil {
      if browser == nil {
        browser = makeWebView()
        browser.frame = surface.bounds
        browser.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        surface.addSubview(browser)
      }
      let escaped = error.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
      browser.loadHTMLString("<meta name='viewport' content='width=device-width,initial-scale=1'><body style='font:15px -apple-system;padding:60px 20px;color:#c00'><b>Runtime Lab</b><p>\(escaped)</p></body>", baseURL: nil)
    }
  }

  @MainActor private final class FileReader: NSObject, WKScriptMessageHandlerWithReply {
    let read: (String) async -> String?
    init(read: @escaping (String) async -> String?) { self.read = read }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
      replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
      guard let path = (message.body as? [String: Any])?["path"] as? String else { replyHandler(nil, "No path"); return }
      Task { @MainActor in
        if let base64 = await read(path) { replyHandler(base64, nil) } else { replyHandler(nil, "Not found: \(path)") }
      }
    }
  }

  private static let fsRelay = !CommandLine.arguments.contains("--fs-xhr")
  /// `lab.mjs run --native-swc`: Next's async transforms go to native SWC (NativeTools), REPOGO_NATIVE_SWC=1 for a project on its Next version.
  private static let nativeSWC = CommandLine.arguments.contains("--native-swc")

  private func failure(_ message: String) -> NSError { NSError(domain: "RuntimeLab", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }

  private func contained(_ base: URL, _ path: String) throws -> URL {
    let url = base.appendingPathComponent(path).standardizedFileURL.resolvingSymlinksInPath()
    guard url.path.hasPrefix(base.resolvingSymlinksInPath().path + "/") else { throw failure("Path leaves test folder") }
    return url
  }

  /// `isolated`: with COOP and COEP, as WebRuntime serves the runtime's files, so the page is cross-origin
  /// isolated and its threads can share memory (SharedArrayBuffer, Atomics.wait).
  private func file(_ base: URL, _ path: String, isolated: Bool = false) -> Reply {
    guard let url = try? contained(base, path), let bytes = try? Data(contentsOf: url) else { return Reply(status: 404) }
    let types = ["html": "text/html", "js": "text/javascript", "mjs": "text/javascript", "json": "application/json", "wasm": "application/wasm", "css": "text/css", "svg": "image/svg+xml", "png": "image/png"]
    var headers = ["Content-Type": types[url.pathExtension] ?? "application/octet-stream"]
    if isolated {
      headers["Cross-Origin-Opener-Policy"] = "same-origin"
      headers["Cross-Origin-Embedder-Policy"] = "require-corp"
    }
    return Reply(headers: headers, body: bytes)
  }

  private func serve(_ method: String, _ target: String, _ headers: [String: String], _ body: Data) async -> Reply {
    let path = URLComponents(string: target)?.path ?? "/"
    if path == "/__repogo/node/fetch" {
      guard headers["x-repogo-fetch-token"] == fetchToken else { return Reply(status: 403) }
      let response = await NodeOutbound.respond(NodeSiteRequest(port: 0, root: root!, method: method, target: target,
        headers: headers.map { (name: $0.key, value: $0.value) }, body: body))
      return Reply(status: response.status, headers: Dictionary(uniqueKeysWithValues: response.headers), body: response.body)
    }
    if path.hasPrefix(NodeFS.prefix) {
      let root = root!
      let response = await Task.detached {
        NodeFS.batch(to: target, method: method, body: body, root: root)
          ?? NodeFS.persist(to: target, method: method, body: body, root: root)
          ?? NodeFS.respond(to: target, method: method, root: root)
      }.value
      guard let response else { return Reply(status: 404) }
      return Reply(status: response.status, headers: ["Content-Type": response.contentType],
        body: response.body + (response.file.flatMap { try? Data(contentsOf: $0) } ?? Data()))
    }
    if path.hasPrefix("/__repogo/node/runtime/") { return file(runtime.appendingPathComponent("node"), String(path.dropFirst("/__repogo/node/runtime/".count)), isolated: true) }
    if config.kind == "static" {
      let app = root.appendingPathComponent(String(config.directory.dropFirst()))
      return file(app, path == "/" ? "index.html" : String(path.dropFirst()), isolated: true)
    }
    if path.hasPrefix("/__lab/bundler/") { return file(runtime.appendingPathComponent("bundler"), String(path.dropFirst("/__lab/bundler/".count))) }
    if config.kind == "vite" {
      if path == "/__repogo/files" { return file(root.deletingLastPathComponent(), "files.json") }
      if path == "/" || path == "/index.html" || path == config.route {
        let boot = #"{"schemaVersion":1,"filesURL":"/__repogo/files","sandboxURL":"/__lab/bundler/sandbox/index.html"}"#
        return Reply(headers: ["Content-Type": "text/html"], body: Data("<html><head><meta name='viewport' content='width=device-width,initial-scale=1'></head><body><script id='__repogo_boot' type='application/json'>\(boot)</script><script type='module' src='/__lab/bundler/boot.js'></script></body></html>".utf8))
      }
      return file(root, path)
    }
    do {
      let response = try await NodeSiteResponse.openStream(in: control, request:
        ["method": method, "url": target, "headers": headers, "body": body.base64EncodedString()])
      events.append(["kind": "http", "path": path, "status": response.status])
      return Reply(status: response.status,
        headers: Dictionary(response.headers.map { ($0.name, $0.value) }, uniquingKeysWith: { first, _ in first }),
        body: response.body, stream: response.stream)
    } catch { return Reply(status: 500, body: Data(error.localizedDescription.utf8)) }
  }
}
