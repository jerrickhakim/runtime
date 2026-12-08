import Foundation
import NodeFS

/// Node projects on this iPhone (Next.js, or any whose `dev` script the runtime runs) run in the Node runtime,
/// inside a web view the app keeps per site. The app serves that web view what it loads from the site's own
/// port: the runtime (`/__repogo/node/runtime/`, `RuntimeFolders.node`) and the project's files
/// (`/__repogo/node/fs/`, NodeFS). Every other request for the site goes to `serve`, which the app answers from
/// the server running in that web view.
public struct NodeSites: Sendable {
  /// Makes a request the runtime's server code sends to another site (NodeOutbound), once the app has checked
  /// it came from that site's runtime.
  public let fetch: (@Sendable (NodeSiteRequest) async -> NodeSiteResponse)?
  public let runtime: URL
  public let serve: @Sendable (NodeSiteRequest) async -> NodeSiteResponse
  /// Where package installs and the sites' WebSockets report what they do (the app's RemoteLogger).
  public let log: @Sendable (String) -> Void
  /// Tells the site on a port that its project's files were saved; returns once its watcher has them.
  public let changed: @Sendable (Int) async -> Void
  /// Tells the site on a port to start its server again, after its packages or files changed.
  public let restart: @Sendable (Int) async -> Void
  /// Whether the server has started on a port; until it has, the loader says it's starting.
  public let started: @Sendable (Int) async -> Bool
  /// WebSockets to the server on a port (Vite's HMR), relayed byte for byte; nil leaves them unanswered.
  public let sockets: NodeSiteSockets?
  /// Terminals on the sites' projects (NodeSiteHosts.terminals); nil leaves the app's own shell.
  public let terminals: NodeSiteTerminals?
  /// Page loads the browser is shown the loader for (`loader`).
  let loads = NodePageLoads()
  /// Installs a site's packages before its server runs.
  public let packages: NodePackages

  /// nil when `runtime` has no `version` (`bun run ship` writes it).
  /// - packageCache: the shared package cache's folder (NodePackageCache), which the app's purge clears.
  public init?(runtime: URL, packageCache: URL, log: @escaping @Sendable (String) -> Void = { _ in },
    fetch: (@Sendable (NodeSiteRequest) async -> NodeSiteResponse)? = nil,
    changed: @escaping @Sendable (Int) async -> Void = { _ in },
    restart: @escaping @Sendable (Int) async -> Void = { _ in },
    started: @escaping @Sendable (Int) async -> Bool = { _ in true },
    sockets: NodeSiteSockets? = nil,
    terminals: NodeSiteTerminals? = nil,
    serve: @escaping @Sendable (NodeSiteRequest) async -> NodeSiteResponse) {
    guard FileManager.default.fileExists(atPath: runtime.appendingPathComponent("version").path) else { return nil }
    self.fetch = fetch
    self.runtime = runtime
    self.log = log
    self.packages = NodePackages(cache: packageCache, log: log)
    self.changed = changed
    self.restart = restart
    self.started = started
    self.sockets = sockets
    self.terminals = terminals
    self.serve = serve
  }

  static let runtimePrefix = "/__repogo/node/runtime/"
  /// What the loader asks while it's shown: `?target=<the page>`.
  static let statusPrefix = "/__repogo/node/status"
}

/// A WebSocket between the browser and a site's server, relayed byte for byte: `open` hands the server the upgrade
/// request (no body) with the socket's id, and `receive` is where the server's bytes go, nil once it closes; it
/// answers whether the server took it. `send` and `close` take the port and the socket's id.
public struct NodeSiteSockets: Sendable {
  public let open: @Sendable (_ request: NodeSiteRequest, _ socket: String, _ receive: @escaping @Sendable (Data?) -> Void) async -> Bool
  public let send: @Sendable (_ port: Int, _ socket: String, _ bytes: Data) async -> Void
  public let close: @Sendable (_ port: Int, _ socket: String) async -> Void

  public init(open: @escaping @Sendable (NodeSiteRequest, String, @escaping @Sendable (Data?) -> Void) async -> Bool,
    send: @escaping @Sendable (Int, String, Data) async -> Void, close: @escaping @Sendable (Int, String) async -> Void) {
    self.open = open
    self.send = send
    self.close = close
  }
}

/// Page loads the browser waits on: started once per page, kept going after the browser is shown the loader,
/// and their answer kept for the loader's reload, so Next builds the page once.
actor NodePageLoads {
  private struct Load {
    var response: SiteResponse?
    var finishedAt: ContinuousClock.Instant?
  }
  private var loads: [String: Load] = [:]
  /// Pages Next has built since it started on their port (`port path`): a refresh only renders them.
  private var built: Set<String> = []

  /// The page's answer if it comes within `wait`; nil while it's still loading, which it goes on doing. A
  /// finished answer is handed out once, within a minute.
  func answer(_ key: String, wait: Duration, load: @escaping @Sendable () async -> SiteResponse) async -> SiteResponse? {
    if let finishedAt = loads[key]?.finishedAt, finishedAt.duration(to: .now) > .seconds(60) {
      let expired = loads.removeValue(forKey: key)
      await expired?.response?.stream?.cancel()
    }
    if loads[key] == nil {
      loads[key] = Load()
      Task {
        let response = await load()
        self.finish(key, response)
      }
    }
    let deadline = ContinuousClock.now + wait
    while true {
      guard !Task.isCancelled else { return nil }
      if let response = loads[key]?.response {
        loads[key] = nil
        return response
      }
      guard ContinuousClock.now < deadline else { return nil }
      try? await Task.sleep(for: .milliseconds(50))
    }
  }

  private func finish(_ key: String, _ response: SiteResponse) {
    let finishedAt = ContinuousClock.now
    loads[key] = Load(response: response, finishedAt: finishedAt)
    Task {
      try? await Task.sleep(for: .seconds(60))
      if self.loads[key]?.finishedAt == finishedAt {
        self.loads[key] = nil
        await response.stream?.cancel()
      }
    }
  }

  /// Whether the page is still loading; false once its answer is in, or when it was never asked for.
  func isLoading(_ key: String) -> Bool {
    loads[key].map { $0.response == nil } ?? false
  }

  func isBuilt(port: Int, path: String) -> Bool {
    built.contains("\(port) \(path)")
  }

  func markBuilt(port: Int, path: String) {
    built.insert("\(port) \(path)")
  }

  /// Next on the port hasn't started (again), so it builds every page anew.
  func forgetBuilt(port: Int) {
    built = built.filter { !$0.hasPrefix("\(port) ") }
  }
}

/// One request for a Node site, as the browser sent it.
public struct NodeSiteRequest: Sendable {
  public let port: Int
  public let root: URL
  /// The Next app's directory inside the repository mounted by NodeFS.
  public var directory: String {
    let mount = NodeWorkspace.containing(root)
    let relative = root.standardizedFileURL.path == mount.path ? "" : String(root.standardizedFileURL.path.dropFirst(mount.path.count + 1))
    let app = NodeWorkspace(root: root).nextApps.first ?? ""
    return "/" + [relative, app].filter { !$0.isEmpty }.joined(separator: "/")
  }
  public let method: String
  public let target: String
  public let headers: [(name: String, value: String)]
  public let body: Data
  /// The installer of the site's packages (NodeSites.packages), for installs its server's processes ask for
  /// (`npm install -D typescript`, NodeInstallMessages); nil, and they fail.
  public let packages: NodePackages?

  public init(port: Int, root: URL, method: String, target: String, headers: [(name: String, value: String)], body: Data,
    packages: NodePackages? = nil) {
    self.port = port
    self.root = root
    self.method = method
    self.target = target
    self.headers = headers
    self.body = body
    self.packages = packages
  }
}

/// The server's answer: a complete body or a pull-driven stream.
public struct NodeSiteResponse: Sendable {
  public let status: Int
  public let headers: [(name: String, value: String)]
  public let body: Data
  public let stream: NodeResponseStream?

  public init(status: Int, headers: [(name: String, value: String)], body: Data, stream: NodeResponseStream? = nil) {
    self.status = status
    self.headers = headers
    self.body = body
    self.stream = stream
  }
}

/// A Next.js app or a workspace containing one. Packages install when the site is first opened.
public func usesNext(_ folder: URL) -> Bool {
  !NodeWorkspace(root: folder).nextApps.isEmpty
}

/// A project whose package.json has a `dev` script, which the app runs as `<package manager> run dev`. Whether the runtime
/// can run it is the runtime's call, made when the site starts, so a script it can't run says why there.
public func hasDevScript(_ folder: URL) -> Bool {
  (NodeWorkspace.package(folder)["scripts"] as? [String: Any])?["dev"] is String
}

extension SiteResponse {
  /// A request for a Node site: the runtime's files, the project's files, a page while its packages install,
  /// or the server's answer from `sites.serve`.
  public static func node(request: Data, root: URL, port: Int, sites: NodeSites) async -> SiteResponse {
    let parsed = ParsedRequest(request)
    if parsed.target == "/__repogo/node/fetch" {
      guard parsed.method == "POST" else { return .text(405, "Method not allowed") }
      guard let fetch = sites.fetch else { return .text(404, "Not found") }
      let answer = await fetch(NodeSiteRequest(port: port, root: root, method: parsed.method, target: parsed.target,
        headers: parsed.headers, body: parsed.body))
      return .raw(answer.status, headers: answer.headers, body: answer.body)
    }
    if parsed.target.hasPrefix(NodeSites.runtimePrefix) {
      let name = String(parsed.target.dropFirst(NodeSites.runtimePrefix.count).split(separator: "?").first ?? "")
      // The page a run starts from: this run's static output replaces the last one's, so none is served stale.
      if name == "host.html" { NextStatic.clear(app: NextStatic.app(root: root)) }
      guard !name.isEmpty, !name.contains("/"), !name.hasPrefix("."),
        let data = try? Data(contentsOf: sites.runtime.appendingPathComponent(name)) else { return .text(404, "Not found") }
      let type = name.hasSuffix(".html") ? "text/html; charset=utf-8" : name.hasSuffix(".svg") ? "image/svg+xml"
        : name.hasSuffix(".wasm") ? "application/wasm" : "text/javascript; charset=utf-8"
      // Cross-origin isolated, so the runtime's threads can share memory (SharedArrayBuffer): Rolldown's
      // WebAssembly runs on threads that share one memory. Everything the page loads is from this origin.
      return .raw(200, headers: [("Content-Type", type), ("Cache-Control", "no-cache"),
        ("Cross-Origin-Opener-Policy", "same-origin"), ("Cross-Origin-Embedder-Policy", "require-corp")], body: data)
    }
    let mount = NodeWorkspace.containing(root)
    if parsed.target.hasPrefix(NodeSites.statusPrefix) {
      return await status(parsed.target, mount: mount, port: port, sites: sites)
    }
    if let persisted = NodeFS.persist(to: parsed.target, method: parsed.method, body: parsed.body, root: mount) {
      return .raw(persisted.status, headers: [(name: "Content-Type", value: persisted.contentType)], body: persisted.body)
    }
    let answering = ContinuousClock.now
    let store = parsed.target.hasPrefix(NodeFS.prefix) ? NodeStoredPacks.forProject(mount, cache: sites.packages.cache) : nil
    if let batch = NodeFS.batch(to: parsed.target, method: parsed.method, body: parsed.body, root: mount, store: store) {
      sites.log("fs batch port \(port): \(answering.duration(to: .now)) for \(batch.length) bytes, status \(batch.status)")
      return .raw(batch.status, headers: [(name: "Content-Type", value: batch.contentType)], body: batch.body)
    }
    if let response = NodeFS.respond(to: parsed.target, method: parsed.method, root: mount, store: store) {
      // The app's share of the worker's wait on the bulk routes; the rest is the trip through WebKit.
      let op = parsed.target.dropFirst(NodeFS.prefix.count).prefix { $0 != "?" }
      if ["pack", "pack-folder", "tree", "sources", "read"].contains(op) {
        let path = URLComponents(string: parsed.target)?.queryItems?.first { $0.name == "path" }?.value ?? ""
        sites.log("fs \(op) port \(port): \(answering.duration(to: .now)) for \(response.length) bytes, status \(response.status), \(path)")
      }
      let headers = [(name: "Content-Type", value: response.contentType)]
      // A file's bytes follow the head and the body before them (a stored pack's header).
      guard let file = response.file else { return .raw(response.status, headers: headers, body: response.body) }
      return SiteResponse(head: raw(response.status, headers: headers, body: Data(), length: response.length).head + response.body, file: file)
    }
    // Pages' JS and CSS chunks, which the run copies to disk as webpack writes them: sent from the file, so
    // they never wait behind a page Next is compiling.
    if parsed.method == "GET", let file = NextStatic.file(parsed.target, app: NextStatic.app(root: root)) {
      return SiteResponse(head: raw(200, headers: [("Content-Type", NextStatic.contentType(file)), ("Cache-Control", "no-store, must-revalidate")],
        body: Data(), length: file.length).head, file: file.url)
    }
    let apps = NodeWorkspace(root: root).nextApps
    guard apps.count <= 1 else {
      return .text(409, "This workspace has multiple Next.js apps: \(apps.joined(separator: ", ")). Select an app folder to run it.")
    }
    if isPageNavigation(parsed) {
      return await page(parsed, root: root, mount: mount, port: port, sites: sites)
    }
    return await answerFromServer(parsed, root: root, mount: mount, port: port, sites: sites)
  }

  /// The server's answer, once the project's packages are in: a page about the install while they aren't.
  static func answerFromServer(_ parsed: ParsedRequest, root: URL, mount: URL, port: Int, sites: NodeSites) async -> SiteResponse {
    if let installing = await sites.packages.prepare(mount) { return installing }
    if await sites.packages.installedSinceAsked(mount) {
      sites.log("Packages changed on port \(port): starting its server again")
      await sites.restart(port)
    }
    let answer = await sites.serve(NodeSiteRequest(port: port, root: root, method: parsed.method, target: parsed.target,
      headers: parsed.headers, body: parsed.body, packages: sites.packages))
    if let stream = answer.stream {
      if parsed.method == "HEAD" || [204, 205, 304].contains(answer.status) {
        await stream.cancel()
        return .raw(answer.status, headers: answer.headers, body: Data())
      }
      return .streamed(answer.status, headers: answer.headers, body: stream)
    }
    return .raw(answer.status, headers: answer.headers, body: answer.body)
  }

  /// A page the browser navigates to: the server's answer if it comes within a second, otherwise the loader, which
  /// shows what's happening and reloads once the page is ready. A page Next has already built skips the loader.
  static func page(_ parsed: ParsedRequest, root: URL, mount: URL, port: Int, sites: NodeSites) async -> SiteResponse {
    if let response = await sites.packages.prepare(mount) {
      // A failed install's page says why; a running one shows in the loader.
      guard await sites.packages.installingStep(mount) != nil else { return response }
      return loader(sites, state: ["phase": "installing"])
    }
    let path = String(parsed.target.split(separator: "?", maxSplits: 1).first ?? "/")
    let started = await sites.started(port)
    if !started { await sites.loads.forgetBuilt(port: port) }
    // Rendering a built page takes a second or two in the runtime; the browser keeps the last page up meanwhile.
    if started, await sites.loads.isBuilt(port: port, path: path) {
      return await answerFromServer(parsed, root: root, mount: mount, port: port, sites: sites)
    }
    let key = "\(port) \(parsed.target)"
    if let response = await sites.loads.answer(key, wait: .seconds(1), load: {
      await answerFromServer(parsed, root: root, mount: mount, port: port, sites: sites)
    }) {
      await sites.loads.markBuilt(port: port, path: path)
      return response
    }
    return loader(sites, state: waiting(started: started, path: path, root: root))
  }

  /// What's happening for the loader's page, as loader.html takes it (it words it), with `ready` once the page's
  /// answer is in, or when nothing is loading it (the loader's reload then asks the server itself).
  static func status(_ target: String, mount: URL, port: Int, sites: NodeSites) async -> SiteResponse {
    let page = URLComponents(string: target)?.queryItems?.first { $0.name == "target" }?.value ?? "/"
    let path = String(page.split(separator: "?", maxSplits: 1).first ?? "/")
    var state: [String: Any]
    if await sites.packages.installingStep(mount) != nil {
      state = ["phase": "installing"]
    } else if await sites.loads.isLoading("\(port) \(page)") {
      state = waiting(started: await sites.started(port), path: path, root: mount)
    } else {
      state = [:]
    }
    state["ready"] = state.isEmpty
    let body = (try? JSONSerialization.data(withJSONObject: state)) ?? Data()
    return .raw(200, headers: [("Content-Type", "application/json"), ("Cache-Control", "no-store")], body: body)
  }

  /// While a page waits: the dev server starting (the command it runs), then the page compiling (Next compiles each
  /// page on its first request) or loading (another server is only answering).
  static func waiting(started: Bool, path: String, root: URL) -> [String: Any] {
    let next = usesNext(root)
    guard started else { return ["phase": "starting", "command": devCommand(for: root).joined(separator: " "), "next": next] }
    return ["phase": "loading", "path": path, "next": next]
  }

  /// Runtime/node's loader.html, with the state it shows first; it asks for the next (`status`).
  static func loader(_ sites: NodeSites, state: [String: Any]) -> SiteResponse {
    guard let template = try? String(contentsOf: sites.runtime.appendingPathComponent("loader.html"), encoding: .utf8) else {
      return .text(503, "The site is starting")
    }
    // JSON in a script element: `<` escaped, so nothing in it ends the element.
    let json = String(decoding: (try? JSONSerialization.data(withJSONObject: state)) ?? Data("{}".utf8), as: UTF8.self)
      .replacingOccurrences(of: "<", with: "\\u003c")
    let html = template.replacingOccurrences(of: "__STATE__", with: json)
    return .raw(200, headers: [("Content-Type", "text/html; charset=utf-8"), ("Cache-Control", "no-store")], body: Data(html.utf8))
  }

  /// A page the browser navigates to, as opposed to its assets, Next's data requests for a link (`RSC`), or
  /// its own routes.
  static func isPageNavigation(_ parsed: ParsedRequest) -> Bool {
    guard parsed.method == "GET", !parsed.target.hasPrefix("/__repogo/"), !parsed.target.hasPrefix("/_next/"),
      !parsed.target.contains("_rsc=") else { return false }
    let header = { (name: String) in parsed.headers.first { $0.name.lowercased() == name }?.value.lowercased() ?? "" }
    guard header("rsc").isEmpty else { return false }
    if !header("sec-fetch-mode").isEmpty { return header("sec-fetch-mode") == "navigate" }
    return header("accept").contains("text/html")
  }

  /// A response with these headers, its own Content-Length and `Connection: close` (each connection carries one
  /// request), the body after the head; `length` is the file's size when the body is a file that follows.
  static func raw(_ status: Int, headers: [(name: String, value: String)], body: Data, length: Int? = nil) -> SiteResponse {
    let dropped: Set<String> = ["content-length", "connection", "transfer-encoding", "keep-alive"]
    let reason = HTTPURLResponse.localizedString(forStatusCode: status).capitalized
    let lines = ["HTTP/1.1 \(status) \(reason)"]
      + headers.filter { !dropped.contains($0.name.lowercased()) }.map { "\($0.name): \($0.value)" }
      + ["Content-Length: \(length ?? body.count)", "Connection: close"]
    return SiteResponse(head: Data((lines.joined(separator: "\r\n") + "\r\n\r\n").utf8) + (length == nil ? body : Data()))
  }
}

/// A request's first line, headers and the body that came with them.
public struct ParsedRequest: Sendable {
  public var method = "GET"
  public var target = "/"
  public var headers: [(name: String, value: String)] = []
  public var body = Data()

  public init(_ data: Data) {
    let end = data.range(of: Data("\r\n\r\n".utf8))
    let head = String(decoding: end.map { data[..<$0.lowerBound] } ?? data[...], as: UTF8.self)
    if let end { body = Data(data[end.upperBound...]) }
    var lines = head.components(separatedBy: "\r\n")
    let first = lines.removeFirst().split(separator: " ")
    if first.count >= 2 {
      method = String(first[0])
      target = String(first[1])
    }
    for line in lines {
      guard let colon = line.firstIndex(of: ":") else { continue }
      headers.append((String(line[..<colon]), line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)))
    }
  }
}

/// Next's static output (`/_next/static/…`): the files the app serves from disk instead of asking Next.
enum NextStatic {
  static let prefix = "/_next/static/"
  /// Where `next dev` writes it, then where `next build` does.
  static let folders = [".next/dev/static", ".next/static"]

  /// The Next app's folder on disk.
  static func app(root: URL) -> URL {
    let app = NodeWorkspace(root: root).nextApps.first ?? ""
    return app.isEmpty ? root : root.appendingPathComponent(app)
  }

  /// The file a request names, and its size; nil when it isn't static output or isn't on disk yet.
  static func file(_ target: String, app: URL) -> (url: URL, length: Int)? {
    guard target.hasPrefix(prefix) else { return nil }
    let path = target.dropFirst(prefix.count).split(separator: "?", maxSplits: 1).first.map(String.init) ?? ""
    guard let decoded = path.removingPercentEncoding, !decoded.isEmpty,
      !decoded.split(separator: "/").contains(where: { $0 == ".." || $0 == "." }) else { return nil }
    for folder in folders {
      let url = app.appendingPathComponent(folder).appendingPathComponent(decoded)
      guard let attributes = try? FileManager.default.attributesOfItem(atPath: url.path),
        attributes[.type] as? FileAttributeType == .typeRegular, let size = attributes[.size] as? Int else { continue }
      return (url, size)
    }
    return nil
  }

  static func clear(app: URL) {
    for folder in folders { try? FileManager.default.removeItem(at: app.appendingPathComponent(folder)) }
  }

  static func contentType(_ file: (url: URL, length: Int)) -> String {
    switch file.url.pathExtension.lowercased() {
    case "js", "mjs": "application/javascript; charset=utf-8"
    case "css": "text/css; charset=utf-8"
    case "json", "map": "application/json; charset=utf-8"
    case "woff2": "font/woff2"
    case "woff": "font/woff"
    case "ttf": "font/ttf"
    case "svg": "image/svg+xml"
    case "png": "image/png"
    case "jpg", "jpeg": "image/jpeg"
    case "gif": "image/gif"
    case "webp": "image/webp"
    case "avif": "image/avif"
    case "ico": "image/x-icon"
    case "html": "text/html; charset=utf-8"
    default: "application/octet-stream"
    }
  }
}
