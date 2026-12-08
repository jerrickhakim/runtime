import Foundation
import UniformTypeIdentifiers

// What a project folder serves on the phone and how: plain files (`siteKind`, `SiteResponse(request:root:)`). A Node
// project's requests, Vite apps' included, go to `SiteResponse.node` instead (NodeSites.swift). The app answers each
// request with these, on the port it gives the folder.

/// Folders below `root` holding an `index.html`, as paths ending in "/" ("/" is the root itself).
/// Hidden folders and `node_modules` are skipped.
public func pages(in root: URL, limit: Int) -> [String] {
  var found: [String] = []
  // Each folder carries its path from the root; Foundation may spell the root itself differently (/private/var).
  var queue: [(folder: URL, path: String, depth: Int)] = [(root, "/", 0)]
  var visited = 0
  while !queue.isEmpty, found.count < limit, visited < LocalSitesSearch.entries {
    let (folder, path, depth) = queue.removeFirst()
    let items = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.isDirectoryKey],
      options: .skipsHiddenFiles)) ?? []
    visited += items.count
    if items.contains(where: { $0.lastPathComponent == "index.html" }) {
      found.append(path)
    }
    guard depth < LocalSitesSearch.depth else { continue }
    for item in items.sorted(by: { $0.path < $1.path })
    where item.lastPathComponent != "node_modules" && (try? item.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true {
      queue.append((item, path + item.lastPathComponent + "/", depth + 1))
    }
  }
  return found
}

/// Bounds a page search so a large checkout cannot stall a list.
private enum LocalSitesSearch {
  static let depth = 3
  static let entries = 5000
}

public enum SiteKind: String, Sendable {
  /// Files as they are on disk.
  case `static`
  /// A Node project, run in the Node runtime the app keeps for the site (NodeSites.swift, NodeSiteHosts.swift): a Next.js app, or
  /// any project whose `dev` script the runtime runs, Vite apps included.
  case node
}

/// What a project folder serves: a Next.js app, or any other project with a `dev` script, in the Node runtime when
/// it's there (a Vite app runs real Vite); else plain files when a page sits near its top. A Vite app the runtime
/// can't run serves nothing: as plain files its `index.html` would load source the browser cannot run.
///
/// Vite apps were built in the page by the bundler (`packages/bundler`) up to 0.1.62; it no longer ships.
public func siteKind(_ folder: URL, node: Bool = false) -> SiteKind? {
  if node && usesNext(folder) { return .node }
  if node && hasDevScript(folder) { return .node }
  if usesVite(folder) { return nil }
  return pages(in: folder, limit: 1).isEmpty ? nil : .static
}

/// Whether the folder's package.json depends on Vite.
public func usesVite(_ folder: URL) -> Bool {
  guard let data = try? Data(contentsOf: folder.appendingPathComponent("package.json")),
    let package = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return false }
  return ["dependencies", "devDependencies"].contains { (package[$0] as? [String: Any])?["vite"] != nil }
}

extension SiteResponse {
  /// GET and HEAD for files below `root`, in v1's order (`LocalPreviewService`): a folder redirects to its
  /// trailing slash and answers its `index.html`; a missing file tries `<path>.html`, then, for a path with no
  /// extension, the root `index.html` so a single-page app's router gets it. The root without an `index.html` lists
  /// the site's pages. Hidden paths (`.git`, `.env`) and anything resolving outside the root answer 404.
  public init(request: Data, root: URL) {
    let line = String(decoding: request.prefix { $0 != 0x0D && $0 != 0x0A }, as: UTF8.self).split(separator: " ")
    guard line.count >= 2 else { self = .text(400, "Bad request"); return }
    let method = String(line[0])
    guard method == "GET" || method == "HEAD" else { self = .text(405, "Only GET and HEAD are served here"); return }
    let target = String(line[1]).split(separator: "?", maxSplits: 1).first.map(String.init) ?? "/"
    guard let path = target.removingPercentEncoding, path.hasPrefix("/"), !path.contains("\0") else {
      self = .text(400, "Bad path"); return
    }
    let parts = path.split(separator: "/").map(String.init)
    guard !parts.contains(where: { $0.hasPrefix(".") }), let site = realPath(root.path) else {
      self = .text(404, "Not found"); return
    }

    var file = resolve(parts, in: site)
    if let folder = file, isFolder(folder) {
      guard path.hasSuffix("/") else { self = .text(301, "Moved", headers: ["Location: \(target)/"]); return }
      file = resolve(parts + ["index.html"], in: site)
      if file == nil, folder == site {
        self = .text(200, pageList(pages(in: site, limit: 50)), contentType: "text/html; charset=utf-8"); return
      }
      guard file != nil else { self = .text(404, "Not found"); return }
    }
    let extensionless = (path as NSString).pathExtension.isEmpty
    if file == nil, extensionless, let last = parts.last {
      file = resolve(parts.dropLast() + [last + ".html"], in: site)
    }
    if file == nil, extensionless { file = resolve(["index.html"], in: site) }
    guard let file else { self = .text(404, "Not found"); return }

    let length = fileSize(file)
    self.init(head: Self.head(200, contentType: contentType(file), length: length), file: method == "GET" ? file : nil)
  }
}

/// The existing file `parts` names below `root`, resolved through symlinks and kept inside it.
private func resolve<Parts: Sequence>(_ parts: Parts, in root: URL) -> URL? where Parts.Element == String {
  guard let url = realPath(parts.reduce(root) { $0.appendingPathComponent($1) }.path),
    pathWithin(root, url) else { return nil }
  return url
}

private func contentType(_ file: URL) -> String {
  let ext = file.pathExtension.lowercased()
  if ext == "js" || ext == "mjs" { return "text/javascript; charset=utf-8" }
  guard let type = UTType(filenameExtension: ext), let mime = type.preferredMIMEType else {
    return "application/octet-stream"
  }
  return type.conforms(to: .text) ? mime + "; charset=utf-8" : mime
}

private func pageList(_ pages: [String]) -> String {
  let links = pages.map { page -> String in
    let escaped = page.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
    return "<li><a href=\"\(escaped)\">\(escaped)</a></li>"
  }.joined()
  return """
    <!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Pages</title><body style="font:17px -apple-system;padding:20px"><h1>Pages</h1><ul>\(links)</ul>
    """
}


// MARK: - Paths

/// The path with every link resolved, as realpath(3) gives it; nil when nothing is there.
private func realPath(_ path: String) -> URL? {
  guard path.hasPrefix("/"), !path.contains("\0"), let bytes = realpath(path, nil) else { return nil }
  defer { free(bytes) }
  return URL(fileURLWithPath: String(cString: bytes)).standardizedFileURL
}

private func isFolder(_ url: URL) -> Bool {
  var folder: ObjCBool = false
  return FileManager.default.fileExists(atPath: url.path, isDirectory: &folder) && folder.boolValue
}

private func fileSize(_ url: URL) -> Int {
  (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int) ?? 0
}
