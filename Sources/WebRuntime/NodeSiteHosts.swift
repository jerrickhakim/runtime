import Foundation
import WebKit

/// The Node sites an app runs, one hidden web view per port: each loads the runtime's page from the site's own port
/// (the app serves it there, `SiteResponse.node`) and runs the project in its worker, and every other request for the
/// site comes here and is answered by that server. The Swift half of host.js's page API (repogoSpawn,
/// repogoStreamOpen/Read/Cancel, the socket calls, repogoChanged, repogoStop, the `node<Event>` handlers its
/// events reach, `nodeFS`, NodeFSMessages, which its worker's synchronous file calls go through, and `nodeInstall`,
/// NodeInstallMessages, which installs its processes ask for go through), so the two ship
/// in one tag. @repogo/runtime's session page calls the same functions. The app gives these hooks: where a web view goes
/// (`attach`, in a window so iOS keeps its page running), its log, the variables a site's server starts with, and
/// `listen`, which returns once the app answers on the site's port, so the page loads at once rather than failing and
/// waiting out retries (the app may bind a port only when its preview opens).
@MainActor
public final class NodeSiteHosts {
  private var hosts: [Int: NodeSiteHost] = [:]
  private let attach: (WKWebView) -> Void
  private let log: NodeSiteLog
  private let environment: (URL) async -> [String: String]
  private let listen: ((Int) async -> Void)?
  /// iOS's memory warnings, logged with what each server was doing (they come before WebKit's process is ended), and
  /// the sites nobody is using stopped (`sitesToStop`).
  private var pressure: DispatchSourceMemoryPressure?

  public init(attach: @escaping (WKWebView) -> Void, log: NodeSiteLog,
    environment: @escaping (URL) async -> [String: String], listen: ((Int) async -> Void)? = nil) {
    self.attach = attach
    self.log = log
    self.environment = environment
    self.listen = listen
    let source = DispatchSource.makeMemoryPressureSource(eventMask: [.warning, .critical], queue: .main)
    source.setEventHandler { [weak self, weak source] in
      MainActor.assumeIsolated {
        guard let self, let event = source?.data else { return }
        self.memoryPressure(critical: event.contains(.critical))
      }
    }
    source.activate()
    pressure = source
  }

  private func memoryPressure(critical: Bool) {
    let servers = hosts.keys.sorted().compactMap { hosts[$0]?.state }
    log.error("Memory \(critical ? "critical" : "warning"): \(NodeMemory.summary); "
      + (servers.isEmpty ? "no servers running" : servers.joined(separator: "; ")))
    let sites = hosts.map { NodeIdleSite(port: $0.key, lastRequest: $0.value.lastRequest, answering: $0.value.isAnswering) }
    for port in Self.sitesToStop(sites, critical: critical, now: .now) {
      guard let host = hosts.removeValue(forKey: port) else { continue }
      log.info("Memory \(critical ? "critical" : "warning"): stopped \(host.state), idle for "
        + "\(host.lastRequest.duration(to: .now).formatted(.units(allowed: [.seconds], fractionalPart: .show(length: 0)))); "
        + "it starts again on its next request")
      host.stop()
    }
  }

  /// How long a site goes without a request before a memory warning stops it.
  static let idleBeforeStopping: Duration = .seconds(30)

  /// The sites a memory warning stops, the longest idle first. Each is a web process of its own, and iOS ends one when
  /// memory runs out, often the busiest, which is usually the one in use; stopping those nobody is using keeps it
  /// running, and a stopped site starts again on its next request. The site asked last stays, as does any answering a
  /// request; on a warning only those idle `idleBeforeStopping` go, on a critical one any idle.
  static func sitesToStop(_ sites: [NodeIdleSite], critical: Bool, now: ContinuousClock.Instant) -> [Int] {
    let latest = sites.max { $0.lastRequest < $1.lastRequest }?.port
    return sites.sorted { $0.lastRequest < $1.lastRequest }
      .filter { $0.port != latest && !$0.answering && (critical || $0.lastRequest.duration(to: now) >= idleBeforeStopping) }
      .map(\.port)
  }

  /// The port's host, made for the request's site when it has none.
  private func host(for request: NodeSiteRequest) -> NodeSiteHost {
    if let host = hosts[request.port] { return host }
    var install: (@Sendable (URL) async -> Bool)?
    if let packages = request.packages { install = { root in await packages.waitUntilInstalled(root) } }
    let host = NodeSiteHost(port: request.port, root: request.root, directory: request.directory,
      attach: attach, log: log, environment: environment, listen: listen, install: install)
    hosts[request.port] = host
    return host
  }

  public func serve(_ request: NodeSiteRequest) async -> NodeSiteResponse {
    let host = host(for: request)
    let terminations = host.terminations
    do {
      return try await host.serve(request)
    } catch {
      // WebKit says only "A JavaScript exception occurred"; the exception itself is in userInfo. A request cut off by
      // the web process ending fails with whatever the call was left with, so that's said instead.
      let reason = host.terminations > terminations
        ? "The web process running this site ended (iOS ends one when memory runs low); it's starting again, so reload"
        : (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String ?? error.localizedDescription
      log.error("The server on port \(request.port) didn't answer \(request.target): \(reason)")
      return NodeSiteResponse(status: 502, headers: [(name: "Content-Type", value: "text/plain; charset=utf-8")],
        body: Data("The server on this iPhone couldn't answer \(request.target):\n\n\(reason)".utf8))
    }
  }

  /// A request the site's server code sends to another site, made by the app (NodeOutbound): only from the
  /// runtime started on that port, which alone knows its token.
  public func fetch(_ request: NodeSiteRequest) async -> NodeSiteResponse {
    guard let host = hosts[request.port], host.root == request.root,
      request.headers.contains(where: { $0.name.lowercased() == "x-repogo-fetch-token" && $0.value == host.fetchToken }) else {
      return NodeSiteResponse(status: 403, headers: [], body: Data("This site's runtime didn't send this request".utf8))
    }
    return await NodeOutbound.respond(request)
  }

  /// Starts the server again on the port's next request, after its packages or files changed: a new web view,
  /// so nothing of the old modules stays.
  public func restart(port: Int) {
    guard let host = hosts.removeValue(forKey: port) else { return }
    host.stop()
    log.info("The server on port \(port) stopped; it starts again on the next request")
  }

  /// Whether the server has started on the port and answers requests; the browser's loader says it's starting
  /// until it has.
  public func isStarted(port: Int) -> Bool {
    hosts[port]?.isStarted ?? false
  }

  public func stopAll() {
    for host in hosts.values { host.stop() }
    hosts = [:]
  }

  /// A file in the site's project was saved: returns once Next's watcher has it, so a reload shows it.
  public func changed(port: Int) async {
    guard let host = hosts[port] else { return }
    do {
      let result = try await host.changed()
      log.info("Next.js on port \(port) saw \(result.count) change(s) in \(result.ms) ms")
    } catch {
      log.error("Next.js on port \(port) didn't take the save: \(error.localizedDescription)")
    }
  }

  /// Terminals on the sites' projects: the runtime's shell (host.js repogoTerminal*), for the app's terminal screen.
  public var terminals: NodeSiteTerminals {
    NodeSiteTerminals(
      open: { site, id, size, output, ended in
        try await self.host(for: site).openTerminal(id: id, cols: size.cols, rows: size.rows, output: output, ended: ended)
      },
      input: { port, id, data in await self.hosts[port]?.terminalInput(id: id, data: data) },
      resize: { port, id, size in await self.hosts[port]?.resizeTerminal(id: id, cols: size.cols, rows: size.rows) },
      close: { port, id in await self.hosts[port]?.closeTerminal(id: id) })
  }

  /// The WebSockets to the sites' servers, relayed byte for byte (Vite's HMR), for NodeSites.
  public var sockets: NodeSiteSockets {
    NodeSiteSockets(
      open: { request, id, receive in await self.openSocket(request, id: id, receive: receive) },
      send: { port, id, bytes in await self.hosts[port]?.sendSocket(id: id, bytes: bytes) },
      close: { port, id in await self.hosts[port]?.closeSocket(id: id) })
  }

  /// False when no server runs on the port or it doesn't take upgrades.
  private func openSocket(_ request: NodeSiteRequest, id: String, receive: @escaping @Sendable (Data?) -> Void) async -> Bool {
    guard let host = hosts[request.port] else { return false }
    do {
      return try await host.openSocket(request, id: id, receive: receive)
    } catch {
      log.error("The server on port \(request.port) didn't take the WebSocket \(request.target): \(error.localizedDescription)")
      return false
    }
  }
}

/// Terminals on a site's project, in the runtime's page: the shell is the runtime's (`packages/node/src/terminal`), on
/// the project's files through NodeFS. It reads them; writes fail as on a read-only file system for now. A package
/// manager's install runs (by `NodeSiteRequest.packages`); a command that needs a process of its own (`node a.js`)
/// can't start yet. `open` starts the site's page if it isn't running, not its server, and returns once the shell
/// is up: its output (ANSI, `\r\n` lines) goes to `output`, and `ended` gets its exit code once, or nil when the
/// site's page went away (restarted after its packages changed, stopped, or its web process ended), after which the
/// app may open another. `id` is the app's.
public struct NodeSiteTerminals: Sendable {
  public typealias Size = (cols: Int, rows: Int)
  public let open: @Sendable (_ site: NodeSiteRequest, _ id: String, _ size: Size,
    _ output: @escaping @Sendable (String) -> Void, _ ended: @escaping @Sendable (Int?) -> Void) async throws -> Void
  public let input: @Sendable (_ port: Int, _ id: String, _ data: String) async -> Void
  public let resize: @Sendable (_ port: Int, _ id: String, _ size: Size) async -> Void
  public let close: @Sendable (_ port: Int, _ id: String) async -> Void

  public init(open: @escaping @Sendable (NodeSiteRequest, String, Size, @escaping @Sendable (String) -> Void,
      @escaping @Sendable (Int?) -> Void) async throws -> Void,
    input: @escaping @Sendable (Int, String, String) async -> Void, resize: @escaping @Sendable (Int, String, Size) async -> Void,
    close: @escaping @Sendable (Int, String) async -> Void) {
    self.open = open
    self.input = input
    self.resize = resize
    self.close = close
  }
}

/// A running site as a memory warning sees it (`NodeSiteHosts.sitesToStop`).
struct NodeIdleSite {
  let port: Int
  let lastRequest: ContinuousClock.Instant
  let answering: Bool
}

/// Where a site's console and lifecycle go (the app's logger): ordinary lines and failures, on the main actor, where
/// NodeSiteHosts runs.
public struct NodeSiteLog: Sendable {
  public let info: @MainActor @Sendable (String) -> Void
  public let error: @MainActor @Sendable (String) -> Void

  public init(info: @escaping @MainActor @Sendable (String) -> Void, error: @escaping @MainActor @Sendable (String) -> Void) {
    self.info = info
    self.error = error
  }
}

/// What a site's server runs: `next dev` for a Next.js app, whatever its `dev` script says (often `--turbopack`, which
/// the runtime drops), and `<package manager> run dev` for any other project, as a terminal would; the runtime
/// resolves it and says why when it can't. Each package manager runs the script the same way: the name is what the
/// loader and the logs say.
public func devCommand(for root: URL) -> [String] {
  usesNext(root) ? ["next", "dev"] : [packageManager(for: root), "run", "dev"]
}

/// The package manager a terminal would use in the folder, from its lockfile: the same choice as @repogo/runtime's
/// `session.bootstrap` (session.ts), so a project says the same command on the iPhone and in the browser. A
/// workspace member's lockfile is its workspace's.
public func packageManager(for root: URL) -> String {
  let lockfiles = [("bun.lock", "bun"), ("bun.lockb", "bun"), ("pnpm-lock.yaml", "pnpm"), ("yarn.lock", "yarn")]
  for folder in [root, NodeWorkspace.containing(root)] {
    for (file, manager) in lockfiles where FileManager.default.fileExists(atPath: folder.appendingPathComponent(file).path) {
      return manager
    }
  }
  return "npm"
}

/// One site's web view, invisible and not touchable. A page that fails to load, or whose web process ends, loads again
/// for the next request.
@MainActor
private final class NodeSiteHost: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
  private static let messages = ["nodeLog", "nodeReady", "nodeExit", "nodeSocket", "nodeTerminalOutput", "nodeTerminalExit"]

  private let webView: WKWebView
  private let page: URL
  let root: URL
  private let directory: String
  private let command: [String]
  private let log: NodeSiteLog
  private let environment: (URL) async -> [String: String]
  private let listen: ((Int) async -> Void)?
  /// What the runtime sends with requests to other sites, which the app makes for it (`NodeSiteHosts.fetch`).
  let fetchToken = UUID().uuidString
  private let createdAt = ContinuousClock.now
  private var loaded = false
  private var waiting: [CheckedContinuation<Void, Error>] = []
  /// The server starting in the page with the project's variables; nil until the first request, and after the
  /// page loads again.
  private var starting: Task<Void, Error>?
  /// The server has started in the page and answers requests.
  private(set) var isStarted = false
  /// How long a page that didn't load waits before it's loaded again (`failed`).
  private var retryDelay: Duration = .seconds(1)
  /// The last start that failed, which the requests behind it get for 10 s instead of starting the server again:
  /// the loader reloads about once a second, and each reload would run the failing command again.
  private var lastFailure: (error: Error, at: ContinuousClock.Instant)?
  /// The WebSockets relayed to this site's server, by id: where its bytes go, nil once the socket closes.
  private var sockets: [String: @Sendable (Data?) -> Void] = [:]
  /// Open terminals, by the app's id: where their output and end go.
  private var terminals: [String: (output: @Sendable (String) -> Void, ended: @Sendable (Int?) -> Void)] = [:]
  /// For the line logged when WebKit's process ends or memory runs low: how often it has ended, when the page last
  /// said it was ready, the requests waiting on the server, and the server's last line (often what it was compiling).
  private(set) var terminations = 0
  private var readyAt: ContinuousClock.Instant?
  private var answering: [Int: String] = [:]
  /// When the site was last asked for something, for a memory warning (`NodeSiteHosts.sitesToStop`).
  private(set) var lastRequest = ContinuousClock.now
  var isAnswering: Bool { !answering.isEmpty }
  private var nextRequest = 0
  private var lastLine: String?

  init(port: Int, root: URL, directory: String, attach: (WKWebView) -> Void, log: NodeSiteLog,
    environment: @escaping (URL) async -> [String: String], listen: ((Int) async -> Void)?,
    install: (@Sendable (URL) async -> Bool)?) {
    self.root = root
    self.directory = directory
    self.log = log
    self.environment = environment
    self.listen = listen
    command = devCommand(for: root)
    page = URL(string: "http://localhost:\(port)/__repogo/node/runtime/host.html")!
    webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: WKWebViewConfiguration())
    super.init()
    for name in Self.messages { webView.configuration.userContentController.add(self, name: name) }
    // The worker's synchronous NodeFS calls, relayed by host.js: the same answers as the site's HTTP routes.
    webView.configuration.userContentController.addScriptMessageHandler(NodeFSMessages(root: NodeWorkspace.containing(root)),
      contentWorld: .page, name: NodeFSMessages.name)
    // Installs the site's processes ask for (host.js installOnDisk), into the same folder.
    if let install {
      webView.configuration.userContentController.addScriptMessageHandler(
        NodeInstallMessages(root: NodeWorkspace.containing(root), install: install, log: log),
        contentWorld: .page, name: NodeInstallMessages.name)
    }
    webView.navigationDelegate = self
    attach(webView)
    log.info("Starting \(command.joined(separator: " ")) for port \(port); \(NodeMemory.summary)")
    loadPage()
  }

  /// "port 5186 (project-m): up 48.5 s, answering GET /, last line: ○ Compiling / ...", for the memory lines.
  var state: String {
    var parts = ["port \(page.port ?? 0) (\(root.lastPathComponent))"]
    parts.append(readyAt.map { "up \($0.duration(to: .now).formatted(.units(allowed: [.seconds], fractionalPart: .show(length: 1))))" }
      ?? "page not ready, \(createdAt.duration(to: .now).formatted(.units(allowed: [.seconds], fractionalPart: .show(length: 1)))) since host creation")
    if !answering.isEmpty { parts.append("answering \(answering.keys.sorted().compactMap { answering[$0] }.joined(separator: ", "))") }
    if let lastLine { parts.append("last line: \(lastLine)") }
    return parts.joined(separator: ", ")
  }

  /// Loads the runtime's page once the app answers on the site's port (`listen`).
  private func loadPage() {
    // A new page has none of the old one's terminals.
    dropTerminals()
    guard let listen else {
      webView.load(URLRequest(url: page))
      return
    }
    let waited = ContinuousClock.now
    Task { [weak self, port = page.port ?? 0] in
      await listen(port)
      guard let self, self.webView.navigationDelegate != nil else { return }
      self.log.info("lifecycle port-listening port \(port): \(waited.duration(to: .now))")
      self.webView.load(URLRequest(url: self.page))
    }
  }

  /// Takes the web view down, its worker and server with it. The runtime's OPFS store locks its file until the worker
  /// closes it (repogoStop), so the page gets up to a second for that first, and the next page can open the store.
  func stop() {
    webView.navigationDelegate = nil
    for name in Self.messages + [NodeFSMessages.name, NodeInstallMessages.name] { webView.configuration.userContentController.removeScriptMessageHandler(forName: name) }
    finishWaiting(CancellationError())
    dropSockets()
    dropTerminals()
    let webView = webView
    let teardown = Teardown {
      webView.stopLoading()
      webView.removeFromSuperview()
    }
    Task {
      _ = try? await webView.callAsyncJavaScript("await window.repogoStop?.()", contentWorld: .page)
      teardown.run()
    }
    Task {
      try? await Task.sleep(for: .seconds(1))
      teardown.run()
    }
  }

  /// Hands host.html's repogoSocketOpen the upgrade request; the server's bytes, the 101 answer first, come back as
  /// `nodeSocket` messages to `receive`.
  func openSocket(_ request: NodeSiteRequest, id: String, receive: @escaping @Sendable (Data?) -> Void) async throws -> Bool {
    try await started()
    sockets[id] = receive
    let headers = Dictionary(request.headers.map { ($0.name.lowercased(), $0.value) }, uniquingKeysWith: { first, _ in first })
    let opened = try await webView.callAsyncJavaScript("return await window.repogoSocketOpen(socket, request)", arguments: [
      "socket": id, "request": ["method": request.method, "url": request.target, "headers": headers],
    ], contentWorld: .page) as? Bool ?? false
    if !opened { sockets[id] = nil }
    return opened
  }

  func sendSocket(id: String, bytes: Data) async {
    guard sockets[id] != nil else { return }
    _ = try? await webView.callAsyncJavaScript("window.repogoSocketSend(socket, data)",
      arguments: ["socket": id, "data": bytes.base64EncodedString()], contentWorld: .page)
  }

  func closeSocket(id: String) async {
    guard sockets.removeValue(forKey: id) != nil else { return }
    _ = try? await webView.callAsyncJavaScript("window.repogoSocketClose(socket)", arguments: ["socket": id], contentWorld: .page)
  }

  /// Opens host.js's terminal once the page has loaded, with the project's variables for its commands.
  func openTerminal(id: String, cols: Int, rows: Int, output: @escaping @Sendable (String) -> Void,
    ended: @escaping @Sendable (Int?) -> Void) async throws {
    try await pageLoaded()
    let variables = await environment(root)
    terminals[id] = (output, ended)
    do {
      _ = try await webView.callAsyncJavaScript("await window.repogoTerminalOpen(id, { cols, rows, env, fetchToken })",
        arguments: ["id": id, "cols": cols, "rows": rows, "env": variables, "fetchToken": fetchToken], contentWorld: .page)
    } catch {
      terminals[id] = nil
      throw error
    }
  }

  func terminalInput(id: String, data: String) async {
    guard terminals[id] != nil else { return }
    _ = try? await webView.callAsyncJavaScript("window.repogoTerminalInput(id, data)", arguments: ["id": id, "data": data], contentWorld: .page)
  }

  func resizeTerminal(id: String, cols: Int, rows: Int) async {
    guard terminals[id] != nil else { return }
    _ = try? await webView.callAsyncJavaScript("window.repogoTerminalResize(id, cols, rows)",
      arguments: ["id": id, "cols": cols, "rows": rows], contentWorld: .page)
  }

  /// Ends the terminal and what it runs; its `ended` hears the code the page gives (0).
  func closeTerminal(id: String) async {
    guard terminals[id] != nil else { return }
    _ = try? await webView.callAsyncJavaScript("await window.repogoTerminalClose(id)", arguments: ["id": id], contentWorld: .page)
  }

  /// The page is gone: each terminal hears so (nil), and the app may open another.
  private func dropTerminals() {
    let open = terminals.values
    terminals = [:]
    for terminal in open { terminal.ended(nil) }
  }

  /// The page and its server are gone, so every relayed socket closes.
  private func dropSockets() {
    let closing = sockets.values
    sockets = [:]
    for receive in closing { receive(nil) }
  }

  /// Has host.html's repogoChanged look for changes now; how many it found and how long it took.
  func changed() async throws -> (count: Int, ms: Int) {
    guard starting != nil else { return (0, 0) }
    try await started()
    let result = try await webView.callAsyncJavaScript("return await window.repogoChanged()", arguments: [:], contentWorld: .page)
    let answer = result as? [String: Any]
    return (answer?["count"] as? Int ?? 0, answer?["ms"] as? Int ?? 0)
  }

  /// Opens host.html's response stream after the server starts; Swift pulls its body as the client reads.
  func serve(_ request: NodeSiteRequest) async throws -> NodeSiteResponse {
    let began = ContinuousClock.now
    let id = nextRequest
    nextRequest += 1
    lastRequest = .now
    answering[id] = "\(request.method) \(request.target)"
    defer { answering[id] = nil }
    try await started()
    let ready = ContinuousClock.now
    let headers = Dictionary(request.headers.map { ($0.name.lowercased(), $0.value) }, uniquingKeysWith: { first, _ in first })
    let response = try await NodeSiteResponse.openStream(in: webView, request:
      ["method": request.method, "url": request.target, "headers": headers, "body": request.body.base64EncodedString()])
    log.info("lifecycle swift-response port \(request.port): startupWait=\(began.duration(to: ready)), headers=\(ready.duration(to: .now)); \(NodeMemory.summary)")
    return response
  }

  /// Returns once the server has started in the page: the first caller starts it, with the project's variables.
  /// A start that fails is dropped and the page loaded again, so the next request starts it afresh.
  private func started() async throws {
    if let lastFailure, lastFailure.at.duration(to: .now) < .seconds(10) { throw lastFailure.error }
    try await pageLoaded()
    if starting == nil {
      starting = Task { [root, directory, command, webView, fetchToken, environment, log] in
        let environmentStarted = ContinuousClock.now
        let variables = await environment(root)
        log.info("lifecycle environment: \(environmentStarted.duration(to: .now))")
        _ = try await webView.callAsyncJavaScript(
          "return await window.repogoSpawn(name, args, env, directory, fetchToken)",
          arguments: ["name": command[0], "args": Array(command.dropFirst()), "env": variables, "directory": directory,
            "fetchToken": fetchToken], contentWorld: .page)
      }
    }
    do {
      try await starting?.value
      isStarted = true
      lastFailure = nil
    } catch {
      isStarted = false
      lastFailure = (error, .now)
      if loaded {
        log.error("\(command.joined(separator: " ")) didn't start on port \(page.port ?? 0); loading its page again: \(error)")
        loaded = false
        starting = nil
        loadPage()
      }
      throw error
    }
  }

  private func pageLoaded() async throws {
    if loaded { return }
    try await withCheckedThrowingContinuation { waiting.append($0) }
  }

  private func finishWaiting(_ error: Error?) {
    let resumed = waiting
    waiting = []
    for continuation in resumed {
      if let error { continuation.resume(throwing: error) } else { continuation.resume() }
    }
  }

  /// The page loaded; it's ready once its script says so (`nodeReady`).
  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    log.info("lifecycle host-page-loaded port \(page.port ?? 0): \(createdAt.duration(to: .now)) since host creation; \(NodeMemory.summary)")
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    failed(error)
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    failed(error)
  }

  /// WebKit doesn't say why its process ended; usually iOS ended it for memory, which the memory figures and the
  /// warnings logged before it show.
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    terminations += 1
    log.error("The server's web process ended (\(terminations) time\(terminations == 1 ? "" : "s") for this host): \(state); "
      + "\(NodeMemory.summary); starting it again")
    dropSockets()
    readyAt = nil
    lastLine = nil
    isStarted = false
    loaded = false
    starting = nil
    loadPage()
  }

  /// The page didn't load: the requests waiting on it fail, and it's tried again after a wait that doubles each
  /// time up to 30 s, so a port that isn't answering (the app in the background) isn't asked again at once.
  private func failed(_ error: Error) {
    log.error("The Node runtime's page didn't load: \(error.localizedDescription); trying again in \(retryDelay)")
    loaded = false
    isStarted = false
    starting = nil
    finishWaiting(error)
    let delay = retryDelay
    retryDelay = min(retryDelay * 2, .seconds(30))
    Task { [weak self] in
      try? await Task.sleep(for: delay)
      guard let self, !self.loaded else { return }
      self.loadPage()
    }
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    switch message.name {
    case "nodeReady":
      readyAt = .now
      loaded = true
      retryDelay = .seconds(1)
      finishWaiting(nil)
    case "nodeExit":
      // A server that exits after it listened (process.exit, a crash) starts again on the next request; one that
      // exits before it listened fails its start, which loads the page again itself.
      log.error("\(command.joined(separator: " ")) on port \(page.port ?? 0) exited with \(message.body)")
      guard isStarted else { return }
      isStarted = false
      loaded = false
      starting = nil
      dropSockets()
      loadPage()
    case "nodeTerminalOutput":
      guard let body = message.body as? [String: Any], let id = body["id"] as? String, let data = body["data"] as? String else { return }
      terminals[id]?.output(data)
    case "nodeTerminalExit":
      guard let body = message.body as? [String: Any], let id = body["id"] as? String else { return }
      terminals.removeValue(forKey: id)?.ended(body["code"] as? Int ?? 0)
    case "nodeSocket":
      // A relayed WebSocket's bytes from the server, base64, or its close.
      guard let body = message.body as? [String: Any], let id = body["socket"] as? String else { return }
      if body["closed"] as? Bool == true {
        sockets.removeValue(forKey: id)?(nil)
      } else if let data = (body["data"] as? String).flatMap({ Data(base64Encoded: $0) }) {
        sockets[id]?(data)
      }
    default:
      let line = message.body as? String ?? ""
      // The server's own output, not the runtime's timing lines, says what it was doing.
      if line.hasPrefix("log:"), !line.hasPrefix("log: lifecycle") { lastLine = String(line.dropFirst(4).trimmingCharacters(in: .whitespaces).prefix(160)) }
      log.info(line)
    }
  }
}

/// Work done once, by whichever of its callers comes first.
@MainActor
private final class Teardown {
  private var work: (() -> Void)?

  init(_ work: @escaping () -> Void) {
    self.work = work
  }

  func run() {
    work?()
    work = nil
  }
}
