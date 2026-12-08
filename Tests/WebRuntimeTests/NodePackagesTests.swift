import CryptoKit
import Foundation
import NodeFS
@testable import WebRuntime
import Testing

@Suite struct NodeRangeTests {
  @Test(arguments: [
    ("^1.2.3", "1.2.3", true), ("^1.2.3", "1.9.0", true), ("^1.2.3", "2.0.0", false), ("^1.2.3", "1.2.2", false),
    ("^0.2.3", "0.2.9", true), ("^0.2.3", "0.3.0", false), ("^0.0.3", "0.0.4", false), ("^1", "1.5.0", true),
    ("~1.2.3", "1.2.9", true), ("~1.2.3", "1.3.0", false), ("~1", "1.9.9", true),
    (">=1.2 <3", "2.9.0", true), (">=1.2 <3", "3.0.0", false), (">= 1.2.0", "1.2.0", true),
    ("1.x", "1.4.0", true), ("1.x", "2.0.0", false), ("*", "4.0.0", true), ("", "1.0.0", true),
    ("1.0.0 - 2.0.0", "2.0.0", true), ("1.0.0 - 2", "2.5.0", true), ("1.0.0 - 2", "3.0.0", false),
    ("^1.0.0 || ^2.0.0", "2.1.0", true), ("^1.0.0 || ^2.0.0", "3.0.0", false),
    ("16.1.7", "16.1.7", true), ("16.1.7", "16.1.8", false),
    ("^1.2.3", "1.3.0-beta.1", false), ("^1.2.3-beta.1", "1.2.3-beta.2", true), ("^1.2.3-beta.1", "1.2.4-beta.1", false),
    ("<2", "1.9.9", true), ("<=1.2", "1.2.9", true), (">1.2", "1.3.0", true), (">1.2", "1.2.9", false),
  ])
  func satisfies(range: String, version: String, expected: Bool) {
    #expect(NodeRange(range)!.satisfies(NodeVersion(version)!) == expected)
  }

  @Test func ordersPrereleasesBeforeTheirRelease() {
    #expect(NodeVersion("1.0.0-alpha")! < NodeVersion("1.0.0-alpha.1")!)
    #expect(NodeVersion("1.0.0-alpha.2")! < NodeVersion("1.0.0-alpha.10")!)
    #expect(NodeVersion("1.0.0-rc.1")! < NodeVersion("1.0.0")!)
  }
}

@Suite struct NodeTarballTests {
  /// A package packed as npm packs it: everything under `package/`.
  private func tarball(_ files: [String: String]) throws -> Data {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    for (path, text) in files {
      let file = folder.appendingPathComponent("package/" + path)
      try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
      try Data(text.utf8).write(to: file)
    }
    let output = folder.appendingPathComponent("package.tgz")
    let tar = Process()
    tar.executableURL = URL(fileURLWithPath: "/usr/bin/tar")
    tar.arguments = ["-czf", output.path, "-C", folder.path, "package"]
    tar.environment = ["COPYFILE_DISABLE": "1"]
    try tar.run()
    tar.waitUntilExit()
    return try Data(contentsOf: output)
  }

  @Test func unpacksWithoutThePackageFolder() throws {
    let long = String(repeating: "deep/", count: 25) + "file.js"
    let tgz = try tarball(["package.json": #"{"name":"a","version":"1.0.0"}"#, "lib/index.js": "module.exports = 1", long: "long"])
    let destination = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try NodeTarball.extract(tgz, to: destination)
    #expect(try String(contentsOf: destination.appendingPathComponent("lib/index.js"), encoding: .utf8) == "module.exports = 1")
    #expect(try String(contentsOf: destination.appendingPathComponent(long), encoding: .utf8) == "long")
    #expect(FileManager.default.fileExists(atPath: destination.appendingPathComponent("package.json").path))
  }

  /// Two projects install the same package: it's fetched once, each gets its own copy, and an edit to one
  /// leaves the cache and the other alone.
  @Test func installsFromTheSharedCache() async throws {
    let tgz = try tarball(["package.json": #"{"name":"a","version":"1.0.0"}"#, "index.js": "module.exports = 1"])
    let fetches = Fetches()
    let registry = NodeRegistry { _ in fetches.add(); return tgz }
    let base = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let cache = NodePackageCache(folder: base.appendingPathComponent("cache"), registry: registry)
    let placement = NodePlacement(path: "node_modules/a", name: "a", version: "1.0.0", tarball: URL(string: "https://r/a.tgz")!,
      integrity: "sha512-" + Data(SHA512.hash(data: tgz)).base64EncodedString())
    let projects = [base.appendingPathComponent("one"), base.appendingPathComponent("two")]
    for project in projects {
      try await NodeInstaller(cache: cache).install([placement], into: project) { _, _ in }
    }
    #expect(fetches.count == 1)
    let key = NodePackageCache.key(placement).split(separator: "/")
    #expect(key[0] == "sha512" && key[2].hasPrefix(key[1]))
    try Data("changed".utf8).write(to: projects[0].appendingPathComponent("node_modules/a/index.js"))
    let other = try String(contentsOf: projects[1].appendingPathComponent("node_modules/a/index.js"), encoding: .utf8)
    let cached = try String(contentsOf: base.appendingPathComponent("cache/packages/\(key.joined(separator: "/"))/index.js"), encoding: .utf8)
    #expect(other == "module.exports = 1" && cached == "module.exports = 1")
  }

  /// The parent's download only finishes once the nested package's has started, which would never happen if
  /// downloads waited for the depth above them.
  @Test(.timeLimit(.minutes(1))) func downloadsNestedPackagesAlongsideTheirParent() async throws {
    let parentTgz = try tarball(["package.json": #"{"name":"a","version":"1.0.0"}"#])
    let childTgz = try tarball(["package.json": #"{"name":"b","version":"1.0.0"}"#])
    let (childStarted, started) = AsyncStream<Void>.makeStream()
    let registry = NodeRegistry { url in
      if url.lastPathComponent == "b.tgz" {
        started.yield()
        return childTgz
      }
      for await _ in childStarted { break }
      return parentTgz
    }
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let placement = { (path: String, name: String, tgz: Data) in
      NodePlacement(path: path, name: name, version: "1.0.0", tarball: URL(string: "https://r/\(name).tgz")!,
        integrity: "sha512-" + Data(SHA512.hash(data: tgz)).base64EncodedString())
    }
    let placements = [placement("node_modules/a", "a", parentTgz), placement("node_modules/a/node_modules/b", "b", childTgz)]
    try await NodeInstaller(cache: NodePackageCache(folder: root.appendingPathComponent("cache"), registry: registry))
      .install(placements, into: root) { _, _ in }
    #expect(FileManager.default.fileExists(atPath: root.appendingPathComponent("node_modules/a/node_modules/b/package.json").path))
  }

  @Test func installsAgainWhenPackageJSONChanges() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    for path in ["node_modules/next", NodePackages.swcWasmPath] {
      try FileManager.default.createDirectory(at: root.appendingPathComponent(path), withIntermediateDirectories: true)
      try Data("{}".utf8).write(to: root.appendingPathComponent(path + "/package.json"))
    }
    try Data(#"{"dependencies":{"next":"16.1.7"}}"#.utf8).write(to: root.appendingPathComponent("package.json"))
    #expect(NodePackages.needsInstall(root))
    try NodeInstallRecord(inputs: NodeInstallRecord.inputs(root), packages: [:], cached: [:]).write(root)
    #expect(!NodePackages.needsInstall(root))
    try Data(#"{"dependencies":{"next":"16.1.7","framer-motion":"^12"}}"#.utf8).write(to: root.appendingPathComponent("package.json"))
    #expect(NodePackages.needsInstall(root))
  }

  @Test func aProjectWithoutNextIsInstalledOnceItsRecordMatches() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root.appendingPathComponent("node_modules/hono"), withIntermediateDirectories: true)
    try Data(#"{"scripts":{"dev":"node src/index.ts"},"dependencies":{"hono":"^4.7.0"}}"#.utf8)
      .write(to: root.appendingPathComponent("package.json"))
    #expect(NodePackages.needsInstall(root))
    try NodeInstallRecord(inputs: NodeInstallRecord.inputs(root), packages: [:], cached: [:]).write(root)
    #expect(!NodePackages.needsInstall(root))
    // Vite's Rollup has a native build the phone can't load: installed without its WebAssembly stand-in, install again.
    for path in ["node_modules/rollup", "node_modules/@rollup/wasm-node"] {
      try FileManager.default.createDirectory(at: root.appendingPathComponent(path), withIntermediateDirectories: true)
    }
    try Data("{}".utf8).write(to: root.appendingPathComponent("node_modules/rollup/package.json"))
    #expect(NodePackages.needsInstall(root))
    try Data("{}".utf8).write(to: root.appendingPathComponent("node_modules/@rollup/wasm-node/package.json"))
    #expect(!NodePackages.needsInstall(root))
  }

  /// A stand-in the resolver skips as a package for one CPU never arrives, and needsInstall asks for it on every
  /// request: @img/sharp-wasm32 names wasm32, and a project with sharp (personal-site) installed again on each reload.
  @Test(arguments: NodePackages.standIns.map(\.1))
  func keepsEveryStandInThoughItNamesWasm32(_ standIn: String) {
    #expect(!NodeRegistry.isPlatformBinary(name: standIn, os: [], cpu: ["wasm32"]))
  }

  @Test func checksIntegrity() throws {
    let data = Data("bytes".utf8)
    let good = "sha512-" + Data(SHA512.hash(data: data)).base64EncodedString()
    #expect(NodeTarball.verify(data, integrity: good))
    #expect(!NodeTarball.verify(Data("other".utf8), integrity: good))
  }

  @Test func installsVendoredArchivesWithoutRegistryAndReplacesSameVersion() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root.appendingPathComponent("vendor"), withIntermediateDirectories: true)
    try Data(#"{"dependencies":{"local":"file:vendor/local.tgz"}}"#.utf8).write(to: root.appendingPathComponent("package.json"))
    let registry = NodeRegistry { _ in throw NodeTarball.Failure(description: "Unexpected registry request") }
    let installer = NodeInstaller(cache: NodePackageCache(folder: root.appendingPathComponent("cache"), registry: registry))
    for source in ["first", "second"] {
      let bytes = try tarball(["package.json": #"{"name":"local","version":"1.0.0"}"#, "index.js": source])
      try bytes.write(to: root.appendingPathComponent("vendor/local.tgz"))
      let local = try NodeLocalPackages(root: root)
      try await installer.install(local.archives, into: root) { _, _ in }
      #expect(try String(contentsOf: root.appendingPathComponent("node_modules/local/index.js"), encoding: .utf8) == source)
    }
  }
  /// A Next start's tree and packs for an installed package come from what's stored beside its cache entry,
  /// equal to walking it live, and stay answerable from the store once built.
  @Test func storedPacksAnswerAsTheInstalledPackageDoes() async throws {
    let tgz = try tarball(["package.json": #"{"name":"a","version":"1.0.0"}"#, "lib/index.js": "module.exports = 1",
      "lib/util/é.js": "1"])
    let base = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: base) }
    let cache = NodePackageCache(folder: base.appendingPathComponent("cache"), registry: NodeRegistry { _ in tgz })
    let placement = NodePlacement(path: "node_modules/a", name: "a", version: "1.0.0", tarball: URL(string: "https://r/a.tgz")!,
      integrity: "sha512-" + Data(SHA512.hash(data: tgz)).base64EncodedString())
    let project = base.appendingPathComponent("project")
    try await NodeInstaller(cache: cache).install([placement], into: project) { _, _ in }
    try NodeInstallRecord(inputs: "", packages: [placement.path: "1.0.0"], cached: [placement.path: NodePackageCache.key(placement)])
      .write(project)
    let store = try #require(NodeStoredPacks.forProject(project, cache: cache))
    let answer = { (op: String, path: String, store: NodeFSStore?) throws -> Data in
      let response = try #require(NodeFS.respond(to: "/__repogo/node/fs/\(op)?path=\(path)", method: "GET", root: project, store: store))
      return response.body + (try response.file.map { try Data(contentsOf: $0) } ?? Data())
    }
    let entries = { (body: Data) throws -> Set<String> in
      // Clones keep the cache's contents, not its times, so the comparison leaves mtimes out.
      Set(try #require(JSONSerialization.jsonObject(with: body) as? [[String: Any]]).map { "\($0["path"]!) \($0["mode"]!) \($0["size"]!)" })
    }
    let liveTree = try entries(answer("tree", "/", nil))
    #expect(try entries(answer("tree", "/", store)) == liveTree)
    #expect(try answer("pack", "/node_modules/a", store) == answer("pack", "/node_modules/a", nil))
    #expect(try answer("pack-folder", "/node_modules/a/lib", store) == answer("pack-folder", "/node_modules/a/lib", nil))
    // Built once: with the cache entry gone, the stored answers remain.
    try FileManager.default.removeItem(at: base.appendingPathComponent("cache/packages/" + NodePackageCache.key(placement)))
    #expect(try entries(answer("tree", "/", store)) == liveTree)
    #expect(try answer("pack", "/node_modules/a", store) == answer("pack", "/node_modules/a", nil))
  }
}


@Suite struct NodeLockfileTests {
  @Test func readsPackagesAndSkipsWhatIsNotInstalled() throws {
    let lockfile = """
      {"lockfileVersion": 3, "packages": {
        "": {"name": "app"},
        "node_modules/next": {"version": "16.1.7", "resolved": "https://registry.npmjs.org/next/-/next-16.1.7.tgz", "integrity": "sha512-x"},
        "node_modules/@next/swc-darwin-arm64": {"version": "16.1.7", "resolved": "https://r/swc.tgz", "os": ["darwin"], "cpu": ["arm64"], "optional": true},
        "node_modules/a/node_modules/b": {"version": "2.0.0", "resolved": "https://r/b.tgz"},
        "node_modules/bundled": {"version": "1.0.0", "inBundle": true},
        "node_modules/workspace": {"resolved": "packages/workspace", "link": true},
        "node_modules/not-windows": {"version": "1.0.0", "resolved": "https://r/nw.tgz", "os": ["!win32"]},
        "node_modules/@oxc-parser/binding-wasm32-wasi": {"version": "0.133.0", "resolved": "https://r/oxc.tgz", "cpu": ["wasm32"], "optional": true},
        "node_modules/@tailwindcss/oxide-wasm32-wasi": {"version": "4.3.3", "resolved": "https://r/oxide.tgz", "cpu": ["wasm32"], "optional": true}
      }}
      """
    let entries = try #require(NodeLockfile.entries(Data(lockfile.utf8)))
    // The WebAssembly builds the runtime loads (oxc's) stay; others for one CPU (Tailwind's oxide) don't.
    #expect(entries.map(\.path) == ["node_modules/@oxc-parser/binding-wasm32-wasi", "node_modules/a/node_modules/b",
      "node_modules/next", "node_modules/not-windows"])
    #expect(entries[1].name == "b")
  }
}

@Suite struct NodeResolverTests {
  /// A registry with these packages: name → version → dependencies.
  private func registry(_ packages: [String: [String: [String: String]]], latest: [String: String] = [:]) -> NodeRegistry {
    NodeRegistry { url in
      let name = url.lastPathComponent.replacingOccurrences(of: "%2f", with: "/")
      guard let versions = packages[name] else { throw NodeTarball.Failure(description: "no \(name)") }
      let document: [String: Any] = [
        "dist-tags": ["latest": latest[name] ?? versions.keys.compactMap(NodeVersion.init).max()!.description],
        "versions": versions.mapValues { ["dependencies": $0, "dist": ["tarball": "https://r/\(name).tgz", "integrity": ""]] },
      ]
      return try JSONSerialization.data(withJSONObject: document)
    }
  }

  @Test func hoistsAndNestsConflicts() async throws {
    let resolver = NodeResolver(registry: registry([
      "a": ["1.0.0": ["c": "^1.0.0"]],
      "b": ["1.0.0": ["c": "^2.0.0"]],
      "c": ["1.0.0": [:], "1.5.0": [:], "2.0.0": [:]],
    ]))
    try await resolver.resolve([.init(location: "", name: "a", spec: "^1"), .init(location: "", name: "b", spec: "^1")])
    #expect(resolver.tree == ["node_modules/a": "1.0.0", "node_modules/b": "1.0.0", "node_modules/c": "1.5.0", "node_modules/b/node_modules/c": "2.0.0"])
  }

  /// A stand-in's dependencies nest inside it even where the hoisted ones would do, as install.js adds them: Rolldown
  /// 1.2.13's WebAssembly build and Astro's compiler's share @napi-rs/wasm-runtime's range, but it takes emnapi as a
  /// peer, so a shared copy gave Rolldown Astro's emnapi 1.11 beside its own 2.0 runtime.
  @Test func nestsAStandInsDependenciesInsideIt() async throws {
    let resolver = NodeResolver(registry: registry([
      "compiler-wasm": ["1.0.0": ["wasm-runtime": "^1.2.0"]],
      "rolldown-wasm": ["1.0.0": ["wasm-runtime": "^1.2.0"]],
      "wasm-runtime": ["1.2.0": ["util": "^1"]],
      "util": ["1.0.0": [:]],
    ]))
    try await resolver.resolve([.init(location: "", name: "compiler-wasm", spec: "^1")])
    try await resolver.resolve([.init(location: "", name: "rolldown-wasm", spec: "^1", isolated: true)])
    #expect(resolver.tree == ["node_modules/compiler-wasm": "1.0.0", "node_modules/wasm-runtime": "1.2.0", "node_modules/util": "1.0.0",
      "node_modules/rolldown-wasm": "1.0.0", "node_modules/rolldown-wasm/node_modules/wasm-runtime": "1.2.0",
      "node_modules/rolldown-wasm/node_modules/util": "1.0.0"])
  }

  /// A package added to package.json after its lockfile (`npm install -D typescript`, as Next runs it) is resolved from
  /// the registry; what the lockfile lists stays as it says.
  @Test func addsWhatPackageJSONAsksForAndTheLockfileDoesNotList() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    try Data(#"{"dependencies":{"a":"^1"},"devDependencies":{"typescript":"^5"}}"#.utf8).write(to: root.appendingPathComponent("package.json"))
    try Data(#"{"lockfileVersion":3,"packages":{"":{},"node_modules/a":{"version":"1.0.0","resolved":"https://r/a-1.0.0.tgz","integrity":"sha512-x"}}}"#.utf8)
      .write(to: root.appendingPathComponent("package-lock.json"))
    let packages = NodePackages(registry: registry(["a": ["1.0.0": [:], "1.9.0": [:]], "typescript": ["5.9.3": [:]]]),
      cache: root.appendingPathComponent("cache"))
    let placements = try await packages.plan(root)
    #expect(Dictionary(uniqueKeysWithValues: placements.map { ($0.path, $0.version) }) == ["node_modules/a": "1.0.0", "node_modules/typescript": "5.9.3"])
  }

  /// An install a site's process asks for writes its package.json only inside the project.
  @Test func anInstallWritesPackageJSONOnlyInTheProject() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try FileManager.default.createDirectory(at: root.appendingPathComponent("app"), withIntermediateDirectories: true)
    try NodeInstallMessages.write(#"{"devDependencies":{"typescript":"^5.9.3"}}"#, directory: "/app", root: root)
    #expect(try String(contentsOf: root.appendingPathComponent("app/package.json"), encoding: .utf8).contains("typescript"))
    #expect(throws: NodeInstallMessages.Refused.self) { try NodeInstallMessages.write("{}", directory: "/../outside", root: root) }
    #expect(throws: NodeInstallMessages.Refused.self) { try NodeInstallMessages.write("[]", directory: "/", root: root) }
  }

  @Test func prefersLatestAndFollowsAliases() async throws {
    let resolver = NodeResolver(registry: registry(["d": ["1.0.0": [:], "1.1.0": [:]]], latest: ["d": "1.0.0"]))
    try await resolver.resolve([.init(location: "", name: "e", spec: "npm:d@^1")])
    #expect(resolver.tree == ["node_modules/e": "1.0.0"])
    #expect(resolver.placements.first?.name == "d")
  }

  /// Installs a real project's packages from the registry, to try the installer from a Mac:
  /// `NODE_PACKAGES_LIVE=/path/to/project swift test --filter installsAProject`.
  @Test(.enabled(if: ProcessInfo.processInfo.environment["NODE_PACKAGES_LIVE"] != nil))
  func installsAProject() async throws {
    let root = URL(fileURLWithPath: ProcessInfo.processInfo.environment["NODE_PACKAGES_LIVE"]!)
    let cache = FileManager.default.temporaryDirectory.appendingPathComponent("npm-cache")
    let packages = NodePackages(cache: cache)
    let started = Date()
    let placements = try await packages.plan(root)
    try await NodeInstaller(cache: NodePackageCache(folder: cache, registry: .npm)).install(placements, into: root) { _, _ in }
    print("installed \(placements.count) packages in \(Int(Date().timeIntervalSince(started))) s")
    #expect(!NodePackages.needsInstall(root))
  }
}

/// How many times a test registry was asked for a tarball.
private final class Fetches: @unchecked Sendable {
  private let lock = NSLock()
  private var value = 0
  var count: Int { lock.withLock { value } }
  func add() { lock.withLock { value += 1 } }
}

@Suite struct NodeEnvironmentTests {
  private func parse(_ json: String, scripts: [String: String] = [:]) -> NodeEnvironment? {
    NodeEnvironment.parse(Data(json.utf8), scripts: scripts)
  }

  @Test func picksTheServiceThatRunsNext() {
    let json = """
      {"services": [
        {"name": "db", "cmd": "docker compose up db", "env": {"POSTGRES_PASSWORD": "x"}},
        {"name": "web", "cmd": "npm run dev", "env": {"API_URL": "http://localhost:4000", "PORT": 3000}, "envFrom": ["web-secrets"]}
      ]}
      """
    #expect(parse(json, scripts: ["dev": "next dev --webpack"])
      == NodeEnvironment(service: "web", env: ["API_URL": "http://localhost:4000", "PORT": "3000"], envFrom: ["web-secrets"]))
    #expect(parse(json, scripts: ["dev": "vite"]) == nil)
  }

  @Test func takesTheOnlyServiceOrNone() {
    #expect(parse(#"{"services": [{"name": "app", "cmd": "node server.js", "envFrom": ["s"]}]}"#)?.envFrom == ["s"])
    #expect(parse(#"{"services": [{"name": "app"}]}"#) == nil)
    #expect(parse("not json") == nil)
  }
}

@Suite struct NextStaticTests {
  @Test func findsChunksOnDiskAndRefusesTheRest() throws {
    let app = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let chunk = app.appendingPathComponent(".next/dev/static/chunks/main-app.js")
    try FileManager.default.createDirectory(at: chunk.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data("chunk".utf8).write(to: chunk)
    try Data("secret".utf8).write(to: app.appendingPathComponent("secret.txt"))

    let found = try #require(NextStatic.file("/_next/static/chunks/main-app.js?v=1791053788493", app: app))
    #expect(found.url.standardizedFileURL == chunk.standardizedFileURL && found.length == 5)
    #expect(NextStatic.contentType(found) == "application/javascript; charset=utf-8")
    #expect(NextStatic.file("/_next/static/chunks/page.js", app: app) == nil)
    #expect(NextStatic.file("/_next/static/../../secret.txt", app: app) == nil)
    #expect(NextStatic.file("/_next/static/%2E%2E/%2E%2E/secret.txt", app: app) == nil)
    #expect(NextStatic.file("/_next/image?url=x", app: app) == nil)

    NextStatic.clear(app: app)
    #expect(NextStatic.file("/_next/static/chunks/main-app.js", app: app) == nil)
  }
}

@Suite struct NodeLoaderTests {
  private func request(_ lines: String) -> ParsedRequest {
    ParsedRequest(Data((lines.replacingOccurrences(of: "\n", with: "\r\n") + "\r\n\r\n").utf8))
  }

  @Test func tellsPageNavigationsFromLinkDataAndAssets() {
    #expect(SiteResponse.isPageNavigation(request("GET /docs HTTP/1.1\nSec-Fetch-Mode: navigate\nAccept: text/html")))
    #expect(SiteResponse.isPageNavigation(request("GET / HTTP/1.1\nAccept: text/html,*/*")))
    #expect(!SiteResponse.isPageNavigation(request("GET /docs?_rsc=abc HTTP/1.1\nAccept: */*\nRSC: 1")))
    #expect(!SiteResponse.isPageNavigation(request("GET /docs HTTP/1.1\nSec-Fetch-Mode: cors\nAccept: text/html")))
    #expect(!SiteResponse.isPageNavigation(request("GET /_next/static/chunks/main-app.js HTTP/1.1\nAccept: text/html")))
    #expect(!SiteResponse.isPageNavigation(request("POST /api HTTP/1.1\nSec-Fetch-Mode: navigate")))
  }

  @Test func aSlowPageKeepsLoadingAndItsAnswerIsHandedOutOnce() async {
    let loads = NodePageLoads()
    let (gate, open) = AsyncStream<Void>.makeStream()
    let slow = await loads.answer("5173 /docs", wait: .milliseconds(100)) {
      for await _ in gate { break }
      return .text(200, "docs")
    }
    #expect(slow == nil)
    #expect(await loads.isLoading("5173 /docs"))
    open.yield()
    let finished = await loads.answer("5173 /docs", wait: .seconds(5)) { .text(500, "a second load") }
    #expect(finished.map { String(decoding: $0.head, as: UTF8.self).hasSuffix("docs") } == true)
    #expect(!(await loads.isLoading("5173 /docs")))
  }

  @Test func builtPagesAreForgottenWhenNextStartsAgain() async {
    let loads = NodePageLoads()
    await loads.markBuilt(port: 5173, path: "/docs")
    await loads.markBuilt(port: 5174, path: "/docs")
    #expect(await loads.isBuilt(port: 5173, path: "/docs"))
    #expect(!(await loads.isBuilt(port: 5173, path: "/")))
    await loads.forgetBuilt(port: 5173)
    #expect(!(await loads.isBuilt(port: 5173, path: "/docs")))
    #expect(await loads.isBuilt(port: 5174, path: "/docs"))
  }
}
