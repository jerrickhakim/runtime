import CryptoKit
import Darwin
import Foundation

/// Packages unpacked once for every project on the phone, each in a folder named for its tarball's
/// digest: `packages/sha512/ab/ab93f2…`. Projects get clones of them (APFS copy-on-write), so a package's
/// files take their space once and a project installs again in moments. It lives in Caches: iOS may empty it,
/// and a package that's gone is fetched again.
struct NodePackageCache: Sendable {
  let folder: URL
  let registry: NodeRegistry

  /// Whether the package is in the cache already.
  func has(_ placement: NodePlacement) -> Bool {
    FileManager.default.fileExists(atPath: folder.appendingPathComponent("packages/" + Self.key(placement)).path)
  }

  /// The package's folder in the cache; fetched, checked and unpacked first when it isn't there.
  func package(_ placement: NodePlacement, log: @Sendable (String) -> Void = { _ in }) async throws -> URL {
    let entry = folder.appendingPathComponent("packages/" + Self.key(placement))
    if FileManager.default.fileExists(atPath: entry.path) { return entry }
    let fetching = ContinuousClock.now
    let tgz: Data
    if placement.tarball.isFileURL {
      tgz = try Data(contentsOf: placement.tarball)
    } else {
      tgz = try await registry.fetch(placement.tarball)
    }
    let checking = ContinuousClock.now
    guard NodeTarball.verify(tgz, integrity: placement.integrity) else {
      throw NodeTarball.Failure(description: "\(placement.name)@\(placement.version) doesn't match its integrity")
    }
    // Unpacked aside and renamed in, so the cache never holds half a package; when two installs fetch one at
    // once, the first rename wins and the other's copy is dropped.
    let unpacking = folder.appendingPathComponent("tmp/" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: unpacking) }
    let extracting = ContinuousClock.now
    let unpacked: NodeTarball.Timing
    do {
      try FileManager.default.createDirectory(at: unpacking, withIntermediateDirectories: true)
      try FileManager.default.createDirectory(at: entry.deletingLastPathComponent(), withIntermediateDirectories: true)
      unpacked = try NodeTarball.extract(tgz, to: unpacking)
    } catch {
      throw NodeTarball.Failure(description: "\(placement.name)@\(placement.version) didn't unpack: \(error)")
    }
    if rename(unpacking.path, entry.path) != 0, !FileManager.default.fileExists(atPath: entry.path) {
      throw NodeTarball.Failure(description: "\(placement.name)@\(placement.version) couldn't be cached: \(String(cString: strerror(errno)))")
    }
    log("\(placement.name)@\(placement.version) downloaded \(tgz.count) bytes in \(fetching.duration(to: checking)), "
      + "checked in \(checking.duration(to: extracting)), unpacked in \(extracting.duration(to: .now)) (\(unpacked))")
    return entry
  }

  /// `<algorithm>/<first two hex digits>/<hex digest>`, from the strongest digest in the integrity. A package
  /// without one (a git or tarball URL dependency) is keyed by its tarball's address instead.
  static func key(_ placement: NodePlacement) -> String {
    let strength = ["sha1": 1, "sha256": 2, "sha384": 3, "sha512": 4]
    let digests = placement.integrity.split(separator: " ").compactMap { entry -> (algorithm: String, digest: Data)? in
      let parts = entry.split(separator: "-", maxSplits: 1)
      guard parts.count == 2, strength[String(parts[0])] != nil, let digest = Data(base64Encoded: String(parts[1])) else { return nil }
      return (String(parts[0]), digest)
    }
    let best = digests.max { strength[$0.algorithm]! < strength[$1.algorithm]! }
      ?? ("url", Data(SHA256.hash(data: Data(placement.tarball.absoluteString.utf8))))
    let hex = best.digest.map { String(format: "%02x", $0) }.joined()
    return "\(best.algorithm)/\(hex.prefix(2))/\(hex)"
  }

  /// Puts a copy of a cached package at `destination`, which must not exist: a clone, sharing the cache's
  /// blocks until either changes. A copy where clones aren't possible (another volume).
  static func clone(_ source: URL, to destination: URL) throws {
    if clonefile(source.path, destination.path, 0) == 0 { return }
    try FileManager.default.copyItem(at: source, to: destination)
  }
}

/// What the last install put in a project's node_modules (`.repogo-install.json`): a digest of package.json
/// and the lockfile it followed, each package's path and version, and the cache entry each was cloned from
/// (`NodePackageCache.key`). A different digest means the project's packages changed since, and the next
/// install removes the paths no longer wanted.
struct NodeInstallRecord: Codable, Equatable {
  static let path = "node_modules/.repogo-install.json"

  let inputs: String
  let packages: [String: String]
  let cached: [String: String]

  static func read(_ root: URL) -> NodeInstallRecord? {
    (try? Data(contentsOf: root.appendingPathComponent(path))).flatMap { try? JSONDecoder().decode(Self.self, from: $0) }
  }

  func write(_ root: URL) throws {
    try JSONEncoder().encode(self).write(to: root.appendingPathComponent(Self.path), options: .atomic)
  }

  /// Manifests and local archive metadata invalidate installs without hashing large archives on each request.
  static func inputs(_ root: URL) -> String {
    var hash = SHA256()
    let members = NodeWorkspace(root: root).members
    for name in ["package.json", "package-lock.json"] + members.map({ $0 + "/package.json" }) {
      hash.update(data: Data(name.utf8))
      hash.update(data: (try? Data(contentsOf: root.appendingPathComponent(name))) ?? Data())
      hash.update(data: Data([0]))
    }
    for path in [""] + members {
      let folder = root.appendingPathComponent(path)
      let package = NodeWorkspace.package(folder)
      for key in ["dependencies", "devDependencies"] {
        for (name, spec) in (package[key] as? [String: String] ?? [:]).sorted(by: { $0.key < $1.key }) where spec.hasPrefix("file:") {
          let archive = folder.appendingPathComponent(String(spec.dropFirst(5))).standardizedFileURL.resolvingSymlinksInPath()
          guard pathWithin(root.resolvingSymlinksInPath(), archive) else { continue }
          let attributes = try? FileManager.default.attributesOfItem(atPath: archive.path)
          let size = attributes?[.size] as? NSNumber
          let modified = attributes?[.modificationDate] as? Date
          hash.update(data: Data("\(path)/\(name):\(size?.int64Value ?? -1):\(modified?.timeIntervalSince1970 ?? -1)".utf8))
        }
      }
    }
    return hash.finalize().map { String(format: "%02x", $0) }.joined()
  }
}
