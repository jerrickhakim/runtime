import Foundation

/// Installs a Node project's packages on the phone, so a Next.js project runs without anything copied over:
/// exactly what `package-lock.json` lists when there is one, otherwise versions resolved from the registry
/// for `package.json`. Native binaries for one platform are skipped (they can't load here), and the WebAssembly
/// builds that stand in for them (natives.js in packages/node/src) are added. Install scripts don't run. Packages come
/// from the phone's shared cache (NodePackageCache), and a change to package.json or the lockfile installs
/// again: only what changed is fetched or cloned, and what's no longer wanted is removed.
public actor NodePackages {
  private enum State {
    case installing(String)
    /// A failure is shown once; the next request tries again.
    case failed(String, shown: Bool)
  }

  private let registry: NodeRegistry
  let cache: NodePackageCache
  private let log: @Sendable (String) -> Void
  private var states: [URL: State] = [:]
  /// Projects whose install finished since Next last started on them (`installedSinceAsked`).
  private var installed: Set<URL> = []

  /// - cache: the shared package cache's folder, in the app's Caches.
  public init(cache: URL, log: @escaping @Sendable (String) -> Void = { _ in }) {
    self.init(registry: .npm, cache: cache, log: log)
  }

  init(registry: NodeRegistry, cache: URL, log: @escaping @Sendable (String) -> Void = { _ in }) {
    self.registry = registry
    self.cache = NodePackageCache(folder: cache, registry: registry)
    self.log = log
  }

  /// Whether an install finished on the project since this was last asked: Next, started before it, still
  /// holds the old packages' modules and has to start again.
  func installedSinceAsked(_ root: URL) -> Bool {
    installed.remove(root) != nil
  }

  /// Marks an install that hasn't finished, so one the app was stopped in starts again.
  static let unfinishedMarker = "node_modules/.repogo-installing"

  /// nil when the project's packages are in. Otherwise starts installing them if nothing is, and returns a page
  /// saying how far it is, which reloads itself until they are.
  func prepare(_ root: URL) -> SiteResponse? {
    switch states[root] {
    case .installing(let step):
      return Self.page(title: "Installing packages", detail: step, reloads: true)
    case .failed(let reason, shown: false):
      states[root] = .failed(reason, shown: true)
      return Self.page(title: "Packages didn't install", detail: reason + "\n\nReload to try again.", reloads: false)
    case .failed, nil:
      guard Self.needsInstall(root) else {
        states[root] = nil
        return nil
      }
      states[root] = .installing("Reading the project's packages")
      Task { await self.install(root) }
      return Self.page(title: "Installing packages", detail: "Reading the project's packages", reloads: true)
    }
  }

  /// What the install is doing now ("120 of 363 packages"); nil when nothing is installing.
  func installingStep(_ root: URL) -> String? {
    if case .installing(let step) = states[root] { return step }
    return nil
  }

  /// Installs the project's packages if they're missing, and waits for them; false when the install failed.
  /// For starting a site before anyone asks for it.
  public func waitUntilInstalled(_ root: URL) async -> Bool {
    if prepare(root) == nil { return true }
    while case .installing = states[root] {
      try? await Task.sleep(for: .milliseconds(500))
    }
    return states[root] == nil
  }

  /// Whether Next, its WebAssembly compiler, or lightningcss's WebAssembly build is missing, an install didn't
  /// finish, or package.json or the lockfile changed since the last one.
  static func needsInstall(_ root: URL) -> Bool {
    let exists = { FileManager.default.fileExists(atPath: root.appendingPathComponent($0).path) }
    if exists(unfinishedMarker) { return true }
    guard let record = NodeInstallRecord.read(root), record.inputs == NodeInstallRecord.inputs(root) else { return true }
    for (path, version) in record.packages {
      if version.hasPrefix("workspace:") && !exists(path + "/package.json") { return true }
      if path.hasSuffix("/node_modules/next") && !exists(path + "/wasm/@next/swc-wasm-nodejs/package.json") { return true }
    }
    for (native, standIn) in standIns where exists("node_modules/\(native)/package.json") && !exists("node_modules/\(standIn)/package.json") {
      return true
    }
    // Next needs its WebAssembly compiler beside it; a project without Next (Hono, Express) needs neither.
    guard usesNext(root) else { return false }
    return !exists("node_modules/next/package.json") || !exists(swcWasmPath + "/package.json")
  }

  /// Native packages and the WebAssembly builds the runtime loads in their place (natives.js), at the same
  /// version, as install.js adds them in a browser: Vite 7 needs Rollup's and esbuild's, Vite 8 Rolldown's, Nuxt
  /// oxc's and Astro 7 its compiler's and its Markdown's (with their dependencies, the napi-rs and emnapi runtimes).
  /// sharp goes on to its WebAssembly build when the native one fails, but only names it through
  /// `@img/sharp-webcontainers-wasm32`, a package for one CPU.
  static let standIns = [("lightningcss", "lightningcss-wasm"), ("esbuild", "esbuild-wasm"), ("rollup", "@rollup/wasm-node"),
    ("rolldown", "@rolldown/binding-wasm32-wasi"), ("oxc-parser", "@oxc-parser/binding-wasm32-wasi"),
    ("oxc-transform", "@oxc-transform/binding-wasm32-wasi"), ("oxc-minify", "@oxc-minify/binding-wasm32-wasi"),
    ("@astrojs/compiler-binding", "@astrojs/compiler-binding-wasm32-wasi"), ("satteri", "@bruits/satteri-wasm32-wasi"),
    ("sharp", "@img/sharp-wasm32")]

  /// Where Next looks for its WebAssembly compiler before downloading one.
  static let swcWasmPath = "node_modules/next/wasm/@next/swc-wasm-nodejs"

  private func install(_ root: URL) async {
    let started = ContinuousClock.now
    let id = UUID().uuidString
    let write = log
    let report: @Sendable (String) -> Void = { write("npm install \(id): \($0)") }
    report("started")
    do {
      let marker = root.appendingPathComponent(Self.unfinishedMarker)
      try FileManager.default.createDirectory(at: marker.deletingLastPathComponent(), withIntermediateDirectories: true)
      try Data().write(to: marker)
      let inputs = NodeInstallRecord.inputs(root)
      let resolving = ContinuousClock.now
      let local = try NodeLocalPackages(root: root)
      let placements = try await plan(root, local: local)
      report("resolved \(placements.count) packages in \(resolving.duration(to: .now))")
      // The last install's packages the project no longer asks for; one inside a removed folder went with it.
      let wanted = Set(placements.map(\.path)).union(local.links.keys)
      let unwanted = (NodeInstallRecord.read(root)?.packages.keys).map { $0.filter { !wanted.contains($0) } } ?? []
      for path in unwanted.sorted() { try? FileManager.default.removeItem(at: root.appendingPathComponent(path)) }
      if !unwanted.isEmpty { report("removed \(unwanted.count) packages no longer asked for") }
      let installing = ContinuousClock.now
      update(root, "Downloading packages")
      try await NodeInstaller(cache: cache).install(placements, into: root, log: report) { done, total in
        await self.update(root, "\(done) of \(total) packages")
      }
      try local.installLinks(in: root)
      report("cache/clone phase completed in \(installing.duration(to: .now)) (up to 16 packages concurrently)")
      var versions = Dictionary(placements.map { ($0.path, $0.version) }, uniquingKeysWith: { _, last in last })
      for (path, source) in local.links { versions[path] = "workspace:" + source }
      let cached = Dictionary(placements.map { ($0.path, NodePackageCache.key($0)) }, uniquingKeysWith: { _, last in last })
      try NodeInstallRecord(inputs: inputs, packages: versions, cached: cached).write(root)
      try FileManager.default.removeItem(at: marker)
      states[root] = nil
      installed.insert(root)
      report("completed in \(started.duration(to: .now))")
    } catch {
      // Error descriptions may contain registry URLs; keep diagnostics free of URL credentials. A tarball's own failure
      // ("Not a gzip file", "The tarball ends early") has none, and is what says which step broke.
      let failure = error as NSError
      let detail = (error as? NodeTarball.Failure).map { ": \($0.description)" } ?? ""
      report("failed after \(started.duration(to: .now)); \(failure.domain) code \(failure.code)\(detail)")
      states[root] = .failed(String(describing: error), shown: false)
    }
  }

  private func update(_ root: URL, _ step: String) {
    states[root] = .installing(step)
  }

  /// Every package to put in node_modules: the lockfile's or the resolver's, then the WebAssembly builds.
  func plan(_ root: URL, local supplied: NodeLocalPackages? = nil) async throws -> [NodePlacement] {
    let local = try supplied ?? NodeLocalPackages(root: root)
    let resolver = NodeResolver(registry: registry, local: local.versions,
      overrides: NodeWorkspace.package(root)["overrides"] as? [String: String] ?? [:])
    if local.links.isEmpty, local.archives.isEmpty,
      let lockfile = try? Data(contentsOf: root.appendingPathComponent("package-lock.json")),
      let entries = NodeLockfile.entries(lockfile) {
      update(root, "Reading package-lock.json")
      try await resolver.adopt(entries)
      // What package.json asks for that the lockfile doesn't list (just added, by `npm install <name>` or by hand), from
      // the registry, as npm adds it: what the lockfile placed stays where it is.
      let missing = local.requests.filter { $0.location.isEmpty && resolver.tree["node_modules/\($0.name)"] == nil }
      if !missing.isEmpty {
        log("npm install: package-lock.json doesn't list \(missing.map(\.name).joined(separator: ", ")): resolved from the registry")
        try await resolver.resolve(missing)
      }
    } else {
      update(root, "Resolving package versions")
      guard !NodeWorkspace.package(root).isEmpty else {
        throw NodeTarball.Failure(description: "The project has no package.json")
      }
      try await resolver.resolve(local.requests)
    }
    for (path, next) in resolver.tree where path == "node_modules/next" || path.hasSuffix("/node_modules/next") {
      try await resolver.place(path + "/wasm/@next/swc-wasm-nodejs", name: "@next/swc-wasm-nodejs", version: next)
    }
    for (native, standIn) in Self.standIns {
      guard let version = resolver.tree["node_modules/\(native)"] else { continue }
      // Its dependencies nest inside it, so two stand-ins needing different napi-rs and emnapi runtimes (Rolldown
      // 1.2.13's 2.0 alphas, Astro's compiler's 1.11) each find their own: @napi-rs/wasm-runtime takes emnapi as a
      // peer, so one shared copy would give one of them the other's.
      try await resolver.resolve([NodeResolver.Request(location: "", name: standIn, spec: version, isolated: true)])
    }
    return resolver.placements + local.archives
  }

  private static func page(title: String, detail: String, reloads: Bool) -> SiteResponse {
    let escaped = { (text: String) in
      text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
    }
    let html = """
      <!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
      \(reloads ? "<meta http-equiv=\"refresh\" content=\"1\">" : "")<title>\(escaped(title))</title>
      <style>body{font:16px -apple-system,system-ui;margin:0;padding:48px 24px;color:#111;background:#fff}
      @media (prefers-color-scheme:dark){body{color:#eee;background:#000}}h1{font-size:20px;margin:0 0 8px}
      p{margin:0;opacity:.7;white-space:pre-wrap}</style></head>
      <body><h1>\(escaped(title))</h1><p>\(escaped(detail))</p></body></html>
      """
    return .text(reloads ? 503 : 500, html, contentType: "text/html; charset=utf-8", headers: ["Cache-Control: no-store"])
  }
}

/// One package in node_modules: where it goes in the project, and the tarball it comes from.
struct NodePlacement: Equatable, Sendable {
  let path: String
  let name: String
  let version: String
  let tarball: URL
  let integrity: String
}

/// The npm registry: a package's versions, with what each depends on and where its tarball is.
struct NodeRegistry: Sendable {
  let fetch: @Sendable (URL) async throws -> Data

  static let npm = NodeRegistry { url in
    var request = URLRequest(url: url)
    // The abbreviated document: versions, dependencies and tarballs, without readmes.
    request.setValue("application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8", forHTTPHeaderField: "Accept")
    let (data, response) = try await URLSession.shared.data(for: request)
    guard let status = (response as? HTTPURLResponse)?.statusCode, status == 200 else {
      throw NodeTarball.Failure(description: "\(url.absoluteString) answered \((response as? HTTPURLResponse)?.statusCode ?? 0)")
    }
    return data
  }

  struct Manifest {
    let dependencies: [String: String]
    let optionalDependencies: [String: String]
    let peerDependencies: [String: String]
    let os: [String]
    let cpu: [String]
    let tarball: URL
    let integrity: String
  }

  struct Packument {
    let latest: String?
    let versions: [String: Manifest]
  }

  func packument(_ name: String) async throws -> Packument {
    let encoded = name.replacingOccurrences(of: "/", with: "%2f")
    let data = try await fetch(URL(string: "https://registry.npmjs.org/\(encoded)")!)
    guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
      throw NodeTarball.Failure(description: "The registry's answer for \(name) isn't JSON")
    }
    var versions: [String: Manifest] = [:]
    for (version, value) in object["versions"] as? [String: [String: Any]] ?? [:] {
      guard let dist = value["dist"] as? [String: Any], let tarball = (dist["tarball"] as? String).flatMap(URL.init(string:)) else { continue }
      let optionalPeers = Set((value["peerDependenciesMeta"] as? [String: [String: Any]] ?? [:]).filter { $0.value["optional"] as? Bool == true }.keys)
      versions[version] = Manifest(
        dependencies: value["dependencies"] as? [String: String] ?? [:],
        optionalDependencies: value["optionalDependencies"] as? [String: String] ?? [:],
        peerDependencies: (value["peerDependencies"] as? [String: String] ?? [:]).filter { !optionalPeers.contains($0.key) },
        os: value["os"] as? [String] ?? [],
        cpu: value["cpu"] as? [String] ?? [],
        tarball: tarball,
        integrity: dist["integrity"] as? String ?? "")
    }
    return Packument(latest: (object["dist-tags"] as? [String: String])?["latest"], versions: versions)
  }

  /// A package built for named platforms only (`"os": ["darwin"]`, `"cpu": ["arm64"]`): a native binary, which
  /// can't load here. One that only excludes platforms (`"!win32"`) is ordinary JavaScript, and the WebAssembly
  /// builds the runtime loads in place of native ones (`wasmBuilds`) are kept, though they name wasm32.
  static func isPlatformBinary(name: String, os: [String], cpu: [String]) -> Bool {
    if wasmBuilds.contains(name) { return false }
    let named = { (list: [String]) in !list.isEmpty && list.allSatisfy { !$0.hasPrefix("!") } }
    return named(os) || named(cpu)
  }

  /// natives.js's WASM_BUILDS (Rolldown's, oxc's and Astro's napi-rs WebAssembly), and every stand-in: sharp's names wasm32
  /// too, and a stand-in skipped here never arrives, so `needsInstall` asks for it and every request installs again.
  static let wasmBuilds: Set<String> = Set(["@rolldown/binding-wasm32-wasi", "@oxc-parser/binding-wasm32-wasi",
    "@oxc-transform/binding-wasm32-wasi", "@oxc-minify/binding-wasm32-wasi"] + NodePackages.standIns.map(\.1))
}

/// package-lock.json (lockfile version 2 and 3): its `packages`, each at the path npm put it.
enum NodeLockfile {
  struct Entry {
    let path: String
    let name: String
    let version: String
    let tarball: URL?
    let integrity: String?
  }

  /// nil for a lockfile without `packages` (version 1), which the resolver replaces.
  static func entries(_ data: Data) -> [Entry]? {
    guard let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let packages = object["packages"] as? [String: [String: Any]] else { return nil }
    var entries: [Entry] = []
    for (path, package) in packages.sorted(by: { $0.key < $1.key }) {
      // The project itself, workspaces (links), and packages that come inside another package's tarball.
      guard path.hasPrefix("node_modules/") || path.contains("/node_modules/") else { continue }
      if package["link"] as? Bool == true || package["inBundle"] as? Bool == true { continue }
      guard let version = package["version"] as? String else { continue }
      let name = package["name"] as? String ?? String(path[path.range(of: "node_modules/", options: .backwards)!.upperBound...])
      if NodeRegistry.isPlatformBinary(name: name, os: package["os"] as? [String] ?? [], cpu: package["cpu"] as? [String] ?? []) { continue }
      let tarball = (package["resolved"] as? String).flatMap(URL.init(string:)).flatMap { ["http", "https"].contains($0.scheme) ? $0 : nil }
      entries.append(Entry(path: path, name: name, version: version, tarball: tarball, integrity: package["integrity"] as? String))
    }
    return entries
  }
}

/// Picks versions and places them in node_modules as npm would: each package as high in the tree as it can go,
/// nested under the package that needs it when a different version already stands higher up.
final class NodeResolver {
  struct Request {
    let location: String
    let name: String
    let spec: String
    var optional = false
    var peer = false
    /// The package whose dependencies all go inside it: nothing above it is looked up or reused.
    var scope = ""
    /// This package's dependencies nest inside it (a stand-in's, as install.js's addWithDependencies does).
    var isolated = false
  }

  private let registry: NodeRegistry
  private let overrides: [String: String]
  private var packuments: [String: NodeRegistry.Packument] = [:]
  /// Each placed package's path → version.
  private(set) var tree: [String: String] = [:]
  private(set) var placements: [NodePlacement] = []

  init(registry: NodeRegistry, local: [String: String] = [:], overrides: [String: String] = [:]) {
    self.registry = registry
    self.tree = local
    self.overrides = overrides
  }

  /// Takes the lockfile's tree as it is, looking up the tarballs it doesn't name.
  func adopt(_ entries: [NodeLockfile.Entry]) async throws {
    try await fetchPackuments(entries.filter { $0.tarball == nil }.map(\.name))
    for entry in entries {
      if let tarball = entry.tarball {
        add(NodePlacement(path: entry.path, name: entry.name, version: entry.version, tarball: tarball, integrity: entry.integrity ?? ""))
      } else {
        try await place(entry.path, name: entry.name, version: entry.version)
      }
    }
  }

  /// Puts one exact version at a path.
  func place(_ path: String, name: String, version: String) async throws {
    try await fetchPackuments([name])
    guard let manifest = packuments[name]?.versions[version] else {
      throw NodeTarball.Failure(description: "The registry has no \(name)@\(version)")
    }
    add(NodePlacement(path: path, name: name, version: version, tarball: manifest.tarball, integrity: manifest.integrity))
  }

  /// Resolves these dependencies and everything they depend on, a level of the tree at a time.
  func resolve(_ requests: [Request]) async throws {
    var level = requests
    while !level.isEmpty {
      level = level.map { request in
        Request(location: request.location, name: request.name, spec: overrides[request.name] ?? request.spec,
          optional: request.optional, peer: request.peer, scope: request.scope, isolated: request.isolated)
      }.filter { request in
        guard let found = lookup(request.name, from: request.location, within: request.scope) else { return true }
        if request.peer { return false }
        guard let (_, range) = Self.registrySpec(name: request.name, spec: request.spec),
          let version = NodeVersion(found.version) else { return true }
        return !range.satisfies(version)
      }
      let specs = level.compactMap { Self.registrySpec(name: $0.name, spec: $0.spec) }
      try await fetchPackuments(specs.map(\.name))
      var next: [Request] = []
      for request in level {
        guard let (name, range) = Self.registrySpec(name: request.name, spec: request.spec) else { continue }
        let found = lookup(request.name, from: request.location, within: request.scope)
        if let found {
          // A peer takes whatever version stands where it looks, as npm's legacy peer handling does.
          if request.peer { continue }
          if let version = NodeVersion(found.version), range.satisfies(version) { continue }
        }
        guard let packument = packuments[name], let version = Self.best(packument, range) else {
          if request.optional || request.peer { continue }
          throw NodeTarball.Failure(description: "No version of \(name) matches \(request.spec)")
        }
        let manifest = packument.versions[version.description]!
        if NodeRegistry.isPlatformBinary(name: name, os: manifest.os, cpu: manifest.cpu) { continue }
        let path: String
        if found != nil, request.location != request.scope {
          path = "\(request.location)/node_modules/\(request.name)"
        } else {
          path = found?.path ?? (request.scope.isEmpty ? "" : request.scope + "/") + "node_modules/\(request.name)"
        }
        add(NodePlacement(path: path, name: name, version: version.description, tarball: manifest.tarball, integrity: manifest.integrity))
        let scope = request.isolated ? path : request.scope
        next += manifest.dependencies.map { Request(location: path, name: $0.key, spec: $0.value, scope: scope) }
        next += manifest.optionalDependencies.map { Request(location: path, name: $0.key, spec: $0.value, optional: true, scope: scope) }
        next += manifest.peerDependencies.map {
          Request(location: path == scope ? path : Self.parent(path), name: $0.key, spec: $0.value, peer: true, scope: scope)
        }
      }
      level = next
    }
  }

  private func add(_ placement: NodePlacement) {
    placements.removeAll { $0.path == placement.path }
    placements.append(placement)
    tree[placement.path] = placement.version
  }

  /// The package a `require` from `location` finds: in its own node_modules, then each folder above, up to `scope`.
  private func lookup(_ name: String, from location: String, within scope: String = "") -> (path: String, version: String)? {
    var location = location
    while true {
      let path = (location.isEmpty ? "" : location + "/") + "node_modules/" + name
      if let version = tree[path] { return (path, version) }
      if location == scope || location.isEmpty { return nil }
      location = Self.parent(location)
    }
  }

  /// The package whose node_modules holds this one; "" for the project.
  static func parent(_ path: String) -> String {
    guard let range = path.range(of: "/node_modules/", options: .backwards) else { return "" }
    return String(path[..<range.lowerBound])
  }

  /// The registry package and range a dependency asks for: `^1.2.0`, a dist tag, or an alias
  /// (`npm:other@^1`). Git, file and workspace dependencies aren't on the registry.
  static func registrySpec(name: String, spec: String) -> (name: String, range: NodeRange)? {
    var name = name
    var spec = spec
    if spec.hasPrefix("npm:") {
      let alias = spec.dropFirst(4)
      let at = alias.dropFirst().firstIndex(of: "@") ?? alias.endIndex
      name = String(alias[..<at])
      spec = at < alias.endIndex ? String(alias[alias.index(after: at)...]) : "*"
    }
    if spec.contains(":") || spec.contains("/") { return nil }
    guard let range = NodeRange(spec) else { return nil }
    return (name, range)
  }

  /// The version npm picks: `latest` when it satisfies the range, otherwise the highest that does.
  private static func best(_ packument: NodeRegistry.Packument, _ range: NodeRange) -> NodeVersion? {
    if let latest = packument.latest.flatMap(NodeVersion.init), range.satisfies(latest), packument.versions[latest.description] != nil {
      return latest
    }
    return packument.versions.keys.compactMap(NodeVersion.init).filter { range.satisfies($0) && packument.versions[$0.description] != nil }.max()
  }

  private func fetchPackuments(_ names: [String]) async throws {
    let missing = Set(names).subtracting(packuments.keys)
    let registry = registry
    try await withThrowingTaskGroup(of: (String, NodeRegistry.Packument).self) { group in
      var pending = missing.makeIterator()
      for _ in 0..<16 {
        guard let name = pending.next() else { break }
        group.addTask { (name, try await registry.packument(name)) }
      }
      while let (name, packument) = try await group.next() {
        packuments[name] = packument
        if let name = pending.next() { group.addTask { (name, try await registry.packument(name)) } }
      }
    }
  }
}

/// Downloads, checks and unpacks the placements, a package's parent before what nests inside it. A package
/// already there at the same version stays.
struct NodeInstaller {
  let cache: NodePackageCache

  /// The largest packages a Next project installs, downloaded first so the rest arrive while they do.
  static let large: Set<String> = ["next", "@next/swc-wasm-nodejs", "lightningcss-wasm", "typescript", "caniuse-lite"]

  func install(_ placements: [NodePlacement], into root: URL, log: @escaping @Sendable (String) -> Void = { _ in },
    progress: @escaping @Sendable (Int, Int) async -> Void) async throws {
    try await download(placements, into: root, log: log)
    let stages = Dictionary(grouping: placements) { $0.path.split(separator: "/").count }.sorted { $0.key < $1.key }.map(\.value)
    let total = placements.count
    var done = 0
    for stage in stages {
      try await withThrowingTaskGroup(of: Void.self) { group in
        var pending = stage.makeIterator()
        for _ in 0..<16 {
          guard let placement = pending.next() else { break }
          group.addTask { try await self.install(placement, into: root, log: log) }
        }
        while try await group.next() != nil {
          done += 1
          await progress(done, total)
          if let placement = pending.next() { group.addTask { try await self.install(placement, into: root, log: log) } }
        }
      }
    }
  }

  /// Puts every package the cache is missing into it before any is cloned in, across all nesting depths at
  /// once, so a slow download (Next) doesn't hold back the packages nested below it.
  private func download(_ placements: [NodePlacement], into root: URL, log: @escaping @Sendable (String) -> Void) async throws {
    var keys = Set<String>()
    let missing = placements.filter {
      !Self.isInstalled($0, in: root) && !cache.has($0) && keys.insert(NodePackageCache.key($0)).inserted
    }
    guard !missing.isEmpty else { return }
    let started = ContinuousClock.now
    let ordered = missing.filter { Self.large.contains($0.name) } + missing.filter { !Self.large.contains($0.name) }
    try await withThrowingTaskGroup(of: Void.self) { group in
      var pending = ordered.makeIterator()
      for _ in 0..<16 {
        guard let placement = pending.next() else { break }
        group.addTask { _ = try await cache.package(placement, log: log) }
      }
      while try await group.next() != nil {
        if let placement = pending.next() { group.addTask { _ = try await cache.package(placement, log: log) } }
      }
    }
    log("downloaded \(missing.count) packages in \(started.duration(to: .now)) (up to 16 concurrently)")
  }

  /// Whether the same version of a registry package is already at its place in the project.
  private static func isInstalled(_ placement: NodePlacement, in root: URL) -> Bool {
    guard !placement.tarball.isFileURL,
      let data = try? Data(contentsOf: root.appendingPathComponent(placement.path + "/package.json")),
      let package = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
    return package["version"] as? String == placement.version
  }

  private func install(_ placement: NodePlacement, into root: URL, log: @Sendable (String) -> Void) async throws {
    let packageID = "\(placement.name)@\(placement.version)"
    let started = ContinuousClock.now
    var phase = "checking installed version"
    var finished = false
    defer {
      if !finished { log("\(packageID) failed during \(phase) after \(started.duration(to: .now))") }
    }
    let destination = root.appendingPathComponent(placement.path)
    if Self.isInstalled(placement, in: root) {
      finished = true
      log("\(packageID) already installed; skipped")
      return
    }
    phase = "cache"
    let caching = ContinuousClock.now
    let wasCached = cache.has(placement)
    let cached = try await cache.package(placement)
    log("\(packageID) \(wasCached ? "in the cache" : "fetched, checked and cached") in \(caching.duration(to: .now))")
    phase = "clone"
    let cloning = ContinuousClock.now
    // Cloned beside its place and moved in whole, so a stopped install never leaves half a package.
    let parent = destination.deletingLastPathComponent()
    let staged = parent.appendingPathComponent(".repogo-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: parent, withIntermediateDirectories: true)
    do {
      try NodePackageCache.clone(cached, to: staged)
      if FileManager.default.fileExists(atPath: destination.path) { try FileManager.default.removeItem(at: destination) }
      try FileManager.default.moveItem(at: staged, to: destination)
      finished = true
      log("\(packageID) cloned in \(cloning.duration(to: .now)); package total \(started.duration(to: .now))")
    } catch {
      try? FileManager.default.removeItem(at: staged)
      throw NodeTarball.Failure(description: "\(placement.name)@\(placement.version) didn't install: \(error)")
    }
  }
}
