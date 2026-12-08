import CryptoKit
import Foundation
import NodeFS
import Synchronization

/// The answers kept for a project's installed packages, so Next's start reads one stored file per
/// package instead of opening thousands. They sit beside each package's entry in the shared cache, in
/// `<entry>.store/`: `tree` and `tree.names`, `pack.head` and `pack.body` (the whole package), and `folders/<sha256 of the
/// folder>.head` and `.body` (one folder, for packages past the pack limit, like Next). Each is built the first
/// time a request needs it, then read by every project with that package. Nothing on the phone edits a package
/// folder, so a stored answer is never checked against the files; a new install rewrites the record, which is
/// what says which package is where.
struct NodeStoredPacks: Sendable {
  let cache: NodePackageCache
  /// Each package's runtime path (`/node_modules/next`) → its cache key.
  let packages: [String: String]

  /// The store for the project at `mount`, from its install record; nil when it has none.
  static func forProject(_ mount: URL, cache: NodePackageCache) -> NodeFSStore? {
    let record = mount.appendingPathComponent(NodeInstallRecord.path)
    guard let modified = (try? FileManager.default.attributesOfItem(atPath: record.path))?[.modificationDate] as? Date else { return nil }
    // A Next start asks hundreds of times; the record is read again only once an install rewrites it.
    if let known = known.withLock({ $0[mount.path] }), known.modified == modified { return known.packs.store }
    guard let cached = NodeInstallRecord.read(mount)?.cached else { return nil }
    let packs = NodeStoredPacks(cache: cache, packages: Dictionary(uniqueKeysWithValues: cached.map { ("/" + $0.key, $0.value) }))
    known.withLock { $0[mount.path] = (modified, packs) }
    return packs.store
  }

  private static let known = Mutex<[String: (modified: Date, packs: NodeStoredPacks)]>([:])

  var store: NodeFSStore {
    NodeFSStore(tree: { tree($0) }, pack: { pack($0, recursive: $1) })
  }

  /// The package's stored entries and the names at its top they cover, when `path` is where a package was
  /// installed.
  func tree(_ path: String) -> (entries: Data, names: Set<String>)? {
    guard let key = packages[path] else { return nil }
    let entries = folder(key).appendingPathComponent("tree")
    let names = folder(key).appendingPathComponent("tree.names")
    if let stored = try? Data(contentsOf: names), let list = try? JSONDecoder().decode([String].self, from: stored),
      let kept = try? Data(contentsOf: entries) {
      return (kept, Set(list))
    }
    guard let built = try? NodeFS.storedTree(entry(key)), let list = try? JSONEncoder().encode(built.names.sorted()) else { return nil }
    // The entries first, so the names are only ever there with them.
    try? save([(entries, built.entries), (names, list)])
    return built
  }

  /// A stored pack: the whole package (`recursive`, at the package's own path), or one folder in it.
  func pack(_ path: String, recursive: Bool) -> (header: Data, body: URL)? {
    guard let (package, key) = owner(path), !recursive || package == path else { return nil }
    let inside = String(path.dropFirst(package.count).drop { $0 == "/" })
    let name = recursive ? "pack" : "folders/" + SHA256.hash(data: Data(inside.utf8)).map { String(format: "%02x", $0) }.joined()
    let head = folder(key).appendingPathComponent(name + ".head")
    let body = folder(key).appendingPathComponent(name + ".body")
    if let header = try? Data(contentsOf: head), FileManager.default.fileExists(atPath: body.path) { return (header, body) }
    // A pack past the limit isn't stored; the live answer refuses it as before.
    guard let built = try? NodeFS.storedPack(entry(key).appendingPathComponent(inside), recursive: recursive) else { return nil }
    // The bytes first, so a header is only ever there with its body.
    guard (try? save([(body, built.body), (head, built.header)])) != nil else { return nil }
    return (built.header, body)
  }

  /// The innermost installed package holding `path`, and its key.
  private func owner(_ path: String) -> (String, String)? {
    var candidate = path
    while !candidate.isEmpty {
      if let key = packages[candidate] { return (candidate, key) }
      guard let slash = candidate.lastIndex(of: "/") else { break }
      candidate = String(candidate[..<slash])
    }
    return nil
  }

  private func entry(_ key: String) -> URL {
    cache.folder.appendingPathComponent("packages/" + key)
  }

  private func folder(_ key: String) -> URL {
    cache.folder.appendingPathComponent("packages/" + key + ".store")
  }

  /// Writes each file whole (another request may build the same one at once; either copy is right).
  private func save(_ files: [(URL, Data)]) throws {
    for (file, data) in files {
      try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
      try data.write(to: file, options: .atomic)
    }
  }
}
