import Darwin
import Foundation

/// Node's fs for the runtime that runs in a site's worker. The worker calls these routes with
/// synchronous XHRs for `readFileSync` and friends, so each answer is one round trip in Node's own shapes:
/// `Stats` fields, dirents, and the errno name as the error. The runtime's `/` is the site root, and no path
/// leaves it, through `..` or a symlink. `tree`, `pack` and `pack-folder` let the worker answer most calls
/// itself: the first gives every entry's metadata, the others many files' bytes in one answer. `sources` is the
/// tree without installed packages, output and git (`skippedSources`), which the worker polls for changes;
/// `tree-light` the tree with every `node_modules` folder listed but not walked, and `list` one folder's own
/// entries, which the worker uses to load installed packages as it first reaches them.
public enum NodeFS {
  public static let prefix = "/__repogo/node/fs/"
  /// The most a pack carries; past it the worker asks for smaller ones, or for each file.
  public static let packLimit = 32 << 20
  /// Files larger than this stay out of packs, read on their own, where a request's cost is small beside their size.
  public static let packFileLimit = 4 << 20

  /// The answer for a `/__repogo/node/fs/<op>?path=…` request target; nil for any other path. `store` answers
  /// for folders the app keeps stored answers for (installed packages).
  public static func respond(to target: String, method: String, root: URL, store: NodeFSStore? = nil) -> NodeFSResponse? {
    guard target.hasPrefix(prefix), let components = URLComponents(string: target) else { return nil }
    guard method == "GET" else { return .text(405, "Only GET is served here") }
    let op = String(components.path.dropFirst(prefix.count))
    let path = components.queryItems?.first { $0.name == "path" }?.value ?? ""
    do {
      let site = try real(root.path)
      switch op {
      case "stat":
        return try .json(Stat(info(locate(path, in: site, follow: true), follow: true)))
      case "lstat":
        return try .json(Stat(info(locate(path, in: site, follow: false), follow: false)))
      case "readdir":
        return try .json(entries(locate(path, in: site, follow: true)))
      case "realpath":
        let url = try locate(path, in: site, follow: true)
        return try .json(RealPath(path: url == site ? "/" : String(url.path.dropFirst(site.path.count))))
      case "read":
        let url = try locate(path, in: site, follow: true)
        let stat = try info(url, follow: true)
        guard stat.st_mode & S_IFMT == S_IFREG else { throw NodeFSError(errno: EISDIR) }
        return NodeFSResponse(status: 200, contentType: "application/octet-stream", body: Data(), file: url,
          length: Int(stat.st_size))
      case "readlink":
        // As written, or as the runtime's path when it's absolute; a link out of the site is refused.
        let url = try locate(path, in: site, follow: false)
        guard try info(url, follow: false).st_mode & S_IFMT == S_IFLNK else { throw NodeFSError(errno: EINVAL) }
        let target = try linkTarget(url)
        guard target.hasPrefix("/") else { return try .json(RealPath(path: target)) }
        let resolved = URL(fileURLWithPath: target).standardizedFileURL
        guard within(site, resolved) else { throw NodeFSError(errno: EACCES) }
        return try .json(RealPath(path: runtimePath(resolved, in: site)))
      case "tree", "sources", "tree-light", "list":
        let url = try locate(path, in: site, follow: true)
        let top = runtimePath(url, in: site)
        var found = [TreeEntry(path: top, info: try info(url, follow: false), link: nil)]
        var stored: [Data] = []
        try collectTree(url, path: top, in: site, skipping: op == "sources" ? skippedSources : [],
          pruning: op == "tree-light" ? ["node_modules"] : [], deep: op != "list",
          store: op == "tree" ? store : nil, into: &found, stored: &stored)
        let live = try JSONEncoder().encode(found)
        guard !stored.isEmpty else { return .init(status: 200, contentType: "application/json", body: live) }
        // The stored entries join the live ones in the same array.
        let body = live.dropLast() + Data(",".utf8) + stored.joined(separator: Data(",".utf8)) + Data("]".utf8)
        return .init(status: 200, contentType: "application/json", body: Data(body))
      case "pack", "pack-folder":
        let url = try locate(path, in: site, follow: true)
        let top = runtimePath(url, in: site)
        if let kept = store?.pack(top, op == "pack") {
          // The stored header with this folder's path, then the stored bytes straight from their file.
          let header = try placed(kept.header, at: top)
          var length = UInt32(header.count).bigEndian
          let size = try info(kept.body, follow: true).st_size
          return NodeFSResponse(status: 200, contentType: "application/octet-stream",
            body: Data(bytes: &length, count: 4) + header, file: kept.body, length: 4 + header.count + Int(size))
        }
        return NodeFSResponse(status: 200, contentType: "application/octet-stream",
          body: try pack(url, path: top, recursive: op == "pack"))
      default:
        return .text(404, "Not found")
      }
    } catch let error as NodeFSError {
      return NodeFSResponse(status: error.status, contentType: "application/json", body: Data(#"{"code":"\#(error.code)"}"#.utf8))
    } catch {
      return NodeFSResponse(status: 400, contentType: "application/json", body: Data(#"{"code":"EIO"}"#.utf8))
    }
  }

  /// The requests `batch` answers: what a run loads installed packages with, and the files they hold.
  public static let batchOps: Set<String> = ["tree", "list", "pack", "pack-folder"]

  /// Many answers in one round trip: at its start, the worker asks for what the site's last run needed (cached.js)
  /// instead of making a request for each. `batch`, POST, the body a JSON array of `[op, path]` (`batchOps`); each
  /// answer follows in order as its status and length (4 bytes each, big-endian), then its bytes. nil for any
  /// other request target.
  public static func batch(to target: String, method: String, body: Data, root: URL, store: NodeFSStore? = nil) -> NodeFSResponse? {
    guard target.hasPrefix(prefix + "batch"), URLComponents(string: target)?.path == prefix + "batch" else { return nil }
    guard method == "POST" else { return .text(405, "Only POST is served here") }
    guard let requests = try? JSONDecoder().decode([[String]].self, from: body) else { return .text(400, "Expected [[op, path]]") }
    var answers = Data()
    func append(_ status: Int, _ bytes: Data) {
      var header = [UInt32(status).bigEndian, UInt32(bytes.count).bigEndian]
      answers.append(Data(bytes: &header, count: 8))
      answers.append(bytes)
    }
    for request in requests {
      var components = URLComponents()
      components.path = prefix + (request.first ?? "")
      components.queryItems = [URLQueryItem(name: "path", value: request.count == 2 ? request[1] : "")]
      guard request.count == 2, batchOps.contains(request[0]), let one = components.string,
        let answer = respond(to: one, method: "GET", root: root, store: store) else {
        append(400, Data(#"{"code":"EINVAL"}"#.utf8))
        continue
      }
      // A stored pack's bytes follow its header from their file.
      guard let file = answer.file else {
        append(answer.status, answer.body)
        continue
      }
      guard let rest = try? Data(contentsOf: file, options: .mappedIfSafe) else {
        append(500, Data(#"{"code":"EIO"}"#.utf8))
        continue
      }
      append(answer.status, answer.body + rest)
    }
    return NodeFSResponse(status: 200, contentType: "application/octet-stream", body: answers)
  }

  /// Writes the runtime copies to disk so a dev server's cache outlives it: Next's webpack cache in
  /// `.next/cache` or `.next/dev/cache`, and its static output in `.next/static` or
  /// `.next/dev/static`, which the app serves from disk; Vite's cache, `node_modules/.vite`, which the runtime
  /// keeps only on disk so its threads share it (shared.js); and the runtime's list of what a run fetched,
  /// `node_modules/.cache/repogo` (cached.js `warm`). Everything else the runtime writes stays in its memory, and
  /// these routes refuse any other path. `persist/<op>?path=…`, POST: `write` (the body; `append=1`), `mkdir`,
  /// `rm` and `rename` (`to=…`), and `batch` (persistBatch). nil for any other request target.
  public static func persist(to target: String, method: String, body: Data, root: URL) -> NodeFSResponse? {
    let routes = prefix + "persist/"
    guard target.hasPrefix(routes), let components = URLComponents(string: target) else { return nil }
    guard method == "POST" else { return .text(405, "Only POST is served here") }
    let op = String(components.path.dropFirst(routes.count))
    let query = { (name: String) in components.queryItems?.first { $0.name == name }?.value }
    let site: URL
    do { site = try real(root.path) } catch { return failure(error) }
    if op == "batch" { return persistBatch(body, site: site) }
    return persistOne(op: op, path: query("path") ?? "", append: query("append") == "1", to: query("to"), body: body, site: site)
  }

  /// `persist/batch`, POST: many copies in one request, applied in order, so a dev server's writes cost one round trip
  /// rather than one each. The body is each copy framed: a 4-byte big-endian length, a JSON header
  /// `{"op","path","append"?,"to"?}`, a 4-byte length, its bytes. Answers a JSON array of each copy's status.
  static func persistBatch(_ body: Data, site: URL) -> NodeFSResponse {
    let bytes = [UInt8](body)
    var statuses: [Int] = []
    var offset = 0
    func length() -> Int? {
      guard offset + 4 <= bytes.count else { return nil }
      let value = bytes[offset..<offset + 4].reduce(0) { $0 << 8 | Int($1) }
      offset += 4
      return value
    }
    while offset < bytes.count {
      guard let headerLength = length(), offset + headerLength <= bytes.count,
        let header = try? JSONSerialization.jsonObject(with: Data(bytes[offset..<offset + headerLength])) as? [String: Any],
        let op = header["op"] as? String, let path = header["path"] as? String else { return .text(400, "Invalid batch") }
      offset += headerLength
      guard let bodyLength = length(), offset + bodyLength <= bytes.count else { return .text(400, "Invalid batch") }
      let one = Data(bytes[offset..<offset + bodyLength])
      offset += bodyLength
      statuses.append(persistOne(op: op, path: path, append: header["append"] as? Bool ?? false, to: header["to"] as? String,
        body: one, site: site).status)
    }
    return NodeFSResponse(status: 200, contentType: "application/json", body: Data("[\(statuses.map(String.init).joined(separator: ","))]".utf8))
  }

  static func persistOne(op: String, path: String, append: Bool, to: String?, body: Data, site: URL) -> NodeFSResponse {
    do {
      let url = try persisted(path, in: site)
      let files = FileManager.default
      switch op {
      case "write":
        try files.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        let file = open(url.path, O_WRONLY | O_CREAT | (append ? O_APPEND : O_TRUNC), 0o644)
        guard file >= 0 else { throw NodeFSError(errno: errno) }
        defer { close(file) }
        let written = body.withUnsafeBytes { Darwin.write(file, $0.baseAddress, $0.count) }
        guard written == body.count else { throw NodeFSError(errno: errno) }
      case "mkdir":
        try files.createDirectory(at: url, withIntermediateDirectories: true)
      case "rm":
        if files.fileExists(atPath: url.path) { try files.removeItem(at: url) }
      case "rename":
        let to = try persisted(to ?? "", in: site)
        try files.createDirectory(at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
        // rename(2) replaces a file but not a folder that has entries.
        if let existing = try? info(to, follow: false), existing.st_mode & S_IFMT == S_IFDIR { try files.removeItem(at: to) }
        guard rename(url.path, to.path) == 0 else { throw NodeFSError(errno: errno) }
      default:
        return .text(404, "Not found")
      }
      return NodeFSResponse(status: 200, contentType: "application/json", body: Data("{}".utf8))
    } catch {
      return failure(error)
    }
  }

  static func failure(_ error: Error) -> NodeFSResponse {
    if let error = error as? NodeFSError {
      return NodeFSResponse(status: error.status, contentType: "application/json", body: Data(#"{"code":"\#(error.code)"}"#.utf8))
    }
    return NodeFSResponse(status: 400, contentType: "application/json", body: Data(#"{"code":"EIO"}"#.utf8))
  }

  /// Whether a runtime path is in a folder the runtime keeps on disk, at any depth: a Next cache folder,
  /// Next's static output, Vite's cache, or the runtime's own.
  public static func isPersisted(_ path: String) -> Bool {
    ["/.next/cache/", "/.next/dev/cache/", "/.next/static/", "/.next/dev/static/", "/node_modules/.vite/",
     "/node_modules/.cache/repogo/"]
      .contains { (path + "/").contains($0) }
  }

  /// The file a persisted path names below the site; EACCES for any other path, or one through `..` or a link.
  static func persisted(_ path: String, in site: URL) throws -> URL {
    guard path.hasPrefix("/"), !path.contains("\0"), isPersisted(path),
      !path.split(separator: "/").contains(where: { $0 == ".." || $0 == "." }) else { throw NodeFSError(errno: EACCES) }
    let url = URL(fileURLWithPath: site.path + path)
    // No folder on the way may be a link, so nothing written lands outside the site.
    var folder = site
    for part in path.split(separator: "/").dropLast() {
      folder = folder.appendingPathComponent(String(part))
      if let found = try? info(folder, follow: false), found.st_mode & S_IFMT == S_IFLNK { throw NodeFSError(errno: EACCES) }
    }
    return url
  }

  /// Node's `Stats` fields the runtime uses; the file's type is in `mode`'s `S_IFMT` bits, and `mtimeMs` keeps
  /// its fraction, as in Node.
  struct Stat: Encodable {
    let mode: UInt16
    let size: Int64
    let mtimeMs: Double

    init(_ info: stat) {
      mode = info.st_mode
      size = info.st_size
      mtimeMs = Double(info.st_mtimespec.tv_sec) * 1000 + Double(info.st_mtimespec.tv_nsec) / 1_000_000
    }
  }

  /// A `readdir` entry with `withFileTypes`' type: file, directory, symlink or other.
  struct Dirent: Encodable {
    let name: String
    let type: String
  }

  struct RealPath: Encodable {
    let path: String
  }

  /// One entry below the folder, as lstat sees it. A link carries its target as written, so the worker resolves
  /// it as the kernel would; an absolute target is given as the runtime's path, or `outside` when it leaves the site.
  struct TreeEntry: Encodable {
    let path: String
    let mode: UInt16
    let size: Int64
    let mtimeMs: Double
    var link: String?
    var outside: Bool?

    init(path: String, info: stat, link: String?) {
      let stat = Stat(info)
      self.path = path
      mode = stat.mode
      size = stat.size
      mtimeMs = stat.mtimeMs
      self.link = link
    }
  }

  /// A file in a pack's header; its bytes follow the header in the same order.
  struct PackFile: Encodable {
    let path: String
    let size: Int
  }

  static func runtimePath(_ url: URL, in site: URL) -> String {
    url == site ? "/" : String(url.path.dropFirst(site.path.count))
  }

  /// A child's runtime path, joined from the name readdir gave, so the name keeps its bytes (APFS keeps a
  /// name's Unicode form, and Foundation's paths may not).
  static func child(_ path: String, _ name: String) -> String {
    (path == "/" ? "" : path) + "/" + name
  }

  /// Folders `sources` leaves out, at any depth, themselves included.
  static let skippedSources: Set<String> = ["node_modules", ".next", ".git"]

  /// Every entry below `folder` (`path` in the runtime), links not followed, no folder named in `skipping`,
  /// and none of the folder's own entries named in `except`. A folder named in `pruning` is listed but not
  /// walked, and with `deep` false no folder is. A folder `store` keeps a tree for adds its stored entries to
  /// `stored`, and only what was added to it since (packages installed inside it) is walked.
  static func collectTree(_ folder: URL, path: String, in site: URL, skipping: Set<String> = [], except: Set<String> = [],
    pruning: Set<String> = [], deep: Bool = true,
    store: NodeFSStore? = nil, into found: inout [TreeEntry], stored: inout [Data]) throws {
    let descriptor = open(folder.path, O_RDONLY | O_DIRECTORY | O_CLOEXEC)
    guard descriptor >= 0 else { throw NodeFSError(errno: errno) }
    defer { close(descriptor) }
    try collectTree(descriptor, path: path, in: site, skipping: skipping, except: except, pruning: pruning, deep: deep,
      store: store, into: &found, stored: &stored)
  }

  /// The walk itself, on an open folder: each entry looked at by its name in it (`fstatat`, `openat`), which on an
  /// iPhone took next's 9,240 entries several times faster than a URL and a whole path for each.
  static func collectTree(_ folder: Int32, path: String, in site: URL, skipping: Set<String>, except: Set<String>,
    pruning: Set<String>, deep: Bool,
    store: NodeFSStore?, into found: inout [TreeEntry], stored: inout [Data]) throws {
    for name in try entryNames(folder) where !except.contains(name) {
      var info = stat()
      guard fstatat(folder, name, &info, AT_SYMLINK_NOFOLLOW) == 0 else { throw NodeFSError(errno: errno) }
      var entry = TreeEntry(path: child(path, name), info: info, link: nil)
      switch info.st_mode & S_IFMT {
      case S_IFLNK:
        let target = try linkTarget(folder, name)
        if !target.hasPrefix("/") {
          entry.link = target
        } else if within(site, URL(fileURLWithPath: target).standardizedFileURL) {
          entry.link = runtimePath(URL(fileURLWithPath: target).standardizedFileURL, in: site)
        } else {
          entry.outside = true
        }
        found.append(entry)
      case S_IFDIR:
        if skipping.contains(name) { continue }
        found.append(entry)
        if !deep || pruning.contains(name) { continue }
        let inside = child(path, name)
        let kept = store?.tree(inside)
        if let kept, !kept.entries.isEmpty { stored.append(try placed(kept.entries, at: inside)) }
        let descriptor = openat(folder, name, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard descriptor >= 0 else { throw NodeFSError(errno: errno) }
        defer { close(descriptor) }
        try collectTree(descriptor, path: inside, in: site, skipping: skipping, except: kept?.names ?? [], pruning: pruning,
          deep: deep, store: store, into: &found, stored: &stored)
      default:
        found.append(entry)
      }
    }
  }

  /// An open folder's entry names, sorted as `entries` sorts them; the folder stays open.
  static func entryNames(_ folder: Int32) throws -> [String] {
    let own = dup(folder)
    guard own >= 0, let listing = fdopendir(own) else {
      let error = errno
      if own >= 0 { close(own) }
      throw NodeFSError(errno: error)
    }
    defer { closedir(listing) }
    var names: [String] = []
    while let entry = readdir(listing) {
      var raw = entry.pointee.d_name
      let name = withUnsafeBytes(of: &raw) { bytes in String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self) }
      if name == "." || name == ".." { continue }
      names.append(name)
    }
    return names.sorted()
  }

  static func linkTarget(_ folder: Int32, _ name: String) throws -> String {
    var buffer = [UInt8](repeating: 0, count: Int(PATH_MAX))
    let count = buffer.withUnsafeMutableBufferPointer { readlinkat(folder, name, $0.baseAddress, $0.count) }
    guard count >= 0 else { throw NodeFSError(errno: errno) }
    return String(decoding: buffer[..<count], as: UTF8.self)
  }

  /// What stored answers' paths start with, standing for wherever the folder sits: no file name holds it.
  public static let storedRoot = "\0"

  /// The folder's entries for storing, its own entry left out (JSON objects joined by commas), and the names
  /// at its top they come under. Its top `node_modules` is left out: packages installed inside a folder are
  /// walked as they're installed, as is anything else at its top that isn't one of `names`.
  public static func storedTree(_ folder: URL) throws -> (entries: Data, names: Set<String>) {
    var found: [TreeEntry] = []
    var unused: [Data] = []
    try collectTree(folder, path: storedRoot, in: folder, except: ["node_modules"], into: &found, stored: &unused)
    let names = Set(try entries(folder).map(\.name)).subtracting(["node_modules"])
    return (Data(try JSONEncoder().encode(found).dropFirst().dropLast()), names)
  }

  /// The folder's pack for storing, split into its header (paths from `storedRoot`) and its files' bytes.
  public static func storedPack(_ folder: URL, recursive: Bool) throws -> (header: Data, body: Data) {
    let whole = try pack(folder, path: storedRoot, recursive: recursive)
    let length = Int(whole.prefix(4).reduce(UInt32(0)) { $0 << 8 | UInt32($1) })
    return (Data(whole[4..<4 + length]), Data(whole[(4 + length)...]))
  }

  /// A stored answer with its paths moved from `storedRoot` to `path`.
  static func placed(_ stored: Data, at path: String) throws -> Data {
    let marker = Data(#""\u0000"#.utf8)
    // The path as JSON writes it, with its opening quote and without its closing one.
    let start = try JSONEncoder().encode(path).dropLast()
    var result = Data(capacity: stored.count + stored.count / 8)
    var rest = stored.startIndex
    while let found = stored.range(of: marker, in: rest..<stored.endIndex) {
      result.append(stored[rest..<found.lowerBound])
      result.append(start)
      rest = found.upperBound
    }
    result.append(stored[rest...])
    return result
  }

  static func linkTarget(_ url: URL) throws -> String {
    var buffer = [UInt8](repeating: 0, count: Int(PATH_MAX))
    let count = buffer.withUnsafeMutableBufferPointer { readlink(url.path, $0.baseAddress, $0.count) }
    guard count >= 0 else { throw NodeFSError(errno: errno) }
    return String(decoding: buffer[..<count], as: UTF8.self)
  }

  /// The folder's (`path` in the runtime) regular files up to `packFileLimit`, its subfolders' too when
  /// `recursive`, links not followed: a 4-byte big-endian header length, the header (each file's runtime path
  /// and size, as JSON), then the files' bytes in that order.
  static func pack(_ folder: URL, path: String, recursive: Bool) throws -> Data {
    var files: [PackFile] = []
    var bytes = Data()
    var folders = [(folder, path)]
    while let (next, nextPath) = folders.popLast() {
      for name in try entries(next).map(\.name) {
        let url = next.appendingPathComponent(name)
        let info = try info(url, follow: false)
        switch info.st_mode & S_IFMT {
        case S_IFDIR where recursive:
          folders.append((url, child(nextPath, name)))
        case S_IFREG where info.st_size <= packFileLimit:
          guard bytes.count + Int(info.st_size) <= packLimit else { throw NodeFSError(errno: EFBIG) }
          let data = try Data(contentsOf: url)
          files.append(PackFile(path: child(nextPath, name), size: data.count))
          bytes.append(data)
        default:
          continue
        }
      }
    }
    // Sorted keys, so a stored header and a live one are the same bytes.
    let encoder = JSONEncoder()
    encoder.outputFormatting = .sortedKeys
    let header = try encoder.encode(files)
    var length = UInt32(header.count).bigEndian
    return Data(bytes: &length, count: 4) + header + bytes
  }

  /// The file `path` names below the site. `follow` false keeps a final symlink itself, for `lstat`.
  static func locate(_ path: String, in site: URL, follow: Bool) throws -> URL {
    guard path.hasPrefix("/"), !path.contains("\0") else { throw NodeFSError(errno: EINVAL) }
    let raw = URL(fileURLWithPath: site.path + path).standardizedFileURL
    guard within(site, raw) else { throw NodeFSError(errno: EACCES) }
    let url = follow || raw == site ? try real(raw.path)
      : try real(raw.deletingLastPathComponent().path).appendingPathComponent(raw.lastPathComponent)
    guard within(site, url) else { throw NodeFSError(errno: EACCES) }
    return url
  }

  static func real(_ path: String) throws -> URL {
    guard let bytes = realpath(path, nil) else { throw NodeFSError(errno: errno) }
    defer { free(bytes) }
    return URL(fileURLWithPath: String(cString: bytes)).standardizedFileURL
  }

  static func within(_ root: URL, _ url: URL) -> Bool {
    url.path == root.path || url.path.hasPrefix(root.path == "/" ? "/" : root.path + "/")
  }

  static func info(_ url: URL, follow: Bool) throws -> stat {
    var info = stat()
    guard fstatat(AT_FDCWD, url.path, &info, follow ? 0 : AT_SYMLINK_NOFOLLOW) == 0 else { throw NodeFSError(errno: errno) }
    return info
  }

  /// The folder's entries by name, typed from `readdir`'s `d_type` so no entry needs its own stat.
  static func entries(_ url: URL) throws -> [Dirent] {
    guard let folder = opendir(url.path) else { throw NodeFSError(errno: errno) }
    defer { closedir(folder) }
    var found: [Dirent] = []
    while let entry = readdir(folder) {
      var raw = entry.pointee.d_name
      let name = withUnsafeBytes(of: &raw) { bytes in String(decoding: bytes.prefix { $0 != 0 }, as: UTF8.self) }
      if name == "." || name == ".." { continue }
      let type = switch Int32(entry.pointee.d_type) {
      case DT_REG: "file"
      case DT_DIR: "directory"
      case DT_LNK: "symlink"
      default: "other"
      }
      found.append(Dirent(name: name, type: type))
    }
    return found.sorted { $0.name < $1.name }
  }
}

/// Answers the app keeps for folders whose files don't change (installed packages), their paths
/// starting at `NodeFS.storedRoot`. nil from either means it has none, and the folder is read live.
public struct NodeFSStore: Sendable {
  /// The stored entries below the folder at this runtime path and the names at its top they cover, from
  /// `NodeFS.storedTree`; the folder's other entries are walked.
  public let tree: @Sendable (_ path: String) -> (entries: Data, names: Set<String>)?
  /// The folder's stored pack, whole (`recursive`) or its own files only: the header from `NodeFS.storedPack`
  /// and the file holding the bytes.
  public let pack: @Sendable (_ path: String, _ recursive: Bool) -> (header: Data, body: URL)?

  public init(tree: @escaping @Sendable (_ path: String) -> (entries: Data, names: Set<String>)?,
    pack: @escaping @Sendable (_ path: String, _ recursive: Bool) -> (header: Data, body: URL)?) {
    self.tree = tree
    self.pack = pack
  }
}

/// One answer: a body, then a file whose bytes the server sends after it; `length` counts both.
public struct NodeFSResponse: Sendable, Equatable {
  public let status: Int
  public let contentType: String
  public let body: Data
  public var file: URL?
  public var length: Int

  public init(status: Int, contentType: String, body: Data, file: URL? = nil, length: Int? = nil) {
    self.status = status
    self.contentType = contentType
    self.body = body
    self.file = file
    self.length = length ?? body.count
  }

  static func text(_ status: Int, _ message: String) -> Self {
    .init(status: status, contentType: "text/plain; charset=utf-8", body: Data(message.utf8))
  }

  static func json(_ value: some Encodable) throws -> Self {
    .init(status: 200, contentType: "application/json", body: try JSONEncoder().encode(value))
  }
}

/// A failed fs call as Node names it, so the worker throws the error Node would.
struct NodeFSError: Error {
  let code: String

  init(errno value: Int32) {
    code = switch value {
    case ENOENT: "ENOENT"
    case ENOTDIR: "ENOTDIR"
    case EISDIR: "EISDIR"
    case EACCES: "EACCES"
    case EPERM: "EPERM"
    case ELOOP: "ELOOP"
    case EINVAL: "EINVAL"
    case ENAMETOOLONG: "ENAMETOOLONG"
    case EFBIG: "EFBIG"
    default: "EIO"
    }
  }

  var status: Int {
    switch code {
    case "ENOENT", "ENOTDIR": 404
    case "EACCES", "EPERM": 403
    case "EFBIG": 413
    default: 400
    }
  }
}
