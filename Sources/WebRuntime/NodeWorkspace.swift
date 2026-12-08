import Darwin
import Foundation

/// Workspace paths remain relative to the selected repository, which is also the NodeFS boundary.
public struct NodeWorkspace: Sendable {
  let root: URL

  /// Opening a member directly still mounts its owning workspace, never crossing a repository boundary.
  public static func containing(_ folder: URL) -> URL {
    let selected = folder.standardizedFileURL
    var candidate = selected
    while candidate.path != "/" {
      if candidate != selected {
        let relative = String(selected.path.dropFirst(candidate.path.count + 1))
        if NodeWorkspace(root: candidate).members.contains(relative) { return candidate }
      }
      if FileManager.default.fileExists(atPath: candidate.appendingPathComponent(".git").path) { break }
      candidate.deleteLastPathComponent()
    }
    return selected
  }

  static func package(_ folder: URL) -> [String: Any] {
    guard let data = try? Data(contentsOf: folder.appendingPathComponent("package.json")),
      let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
    return object
  }

  var patterns: [String] {
    let value = Self.package(root)["workspaces"]
    return (value as? [String]) ?? ((value as? [String: Any])?["packages"] as? [String]) ?? []
  }

  var members: [String] {
    var found = Set<String>()
    for pattern in patterns where !pattern.hasPrefix("!") {
      let parts = pattern.split(separator: "/").map(String.init)
      guard !parts.isEmpty, !pattern.hasPrefix("/"), !parts.contains("..") else { continue }
      expand(parts[...], at: "", into: &found)
    }
    let excluded = patterns.filter { $0.hasPrefix("!") }.map { String($0.dropFirst()) }
    return found.filter { path in !excluded.contains { fnmatch($0, path, 0) == 0 } }.sorted()
  }

  private func expand(_ parts: ArraySlice<String>, at path: String, into found: inout Set<String>) {
    let folder = root.appendingPathComponent(path)
    guard pathWithin(root.resolvingSymlinksInPath(), folder.resolvingSymlinksInPath()),
      (try? folder.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink) != true else { return }
    guard let first = parts.first else {
      if !path.isEmpty, !Self.package(folder).isEmpty { found.insert(path) }
      return
    }
    if first == "**" { expand(parts.dropFirst(), at: path, into: &found) }
    for name in (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] {
      guard !name.hasPrefix("."), name != "node_modules", name != "vendor",
        first == "**" || fnmatch(first, name, 0) == 0 else { continue }
      let child = path.isEmpty ? name : path + "/" + name
      var directory: ObjCBool = false
      guard FileManager.default.fileExists(atPath: root.appendingPathComponent(child).path, isDirectory: &directory),
        directory.boolValue else { continue }
      expand(first == "**" ? parts : parts.dropFirst(), at: child, into: &found)
    }
  }

  static func hasNext(_ folder: URL) -> Bool {
    let package = package(folder)
    return ["dependencies", "devDependencies"].contains { (package[$0] as? [String: Any])?["next"] != nil }
  }

  /// Root dependencies may include Next just for hoisting; a route directory identifies the actual app.
  var nextApps: [String] {
    let candidates = ([""] + members).filter { Self.hasNext(root.appendingPathComponent($0)) }
    let apps = candidates.filter { path in
      ["app", "pages", "src/app", "src/pages"].contains {
        var directory: ObjCBool = false
        return FileManager.default.fileExists(atPath: root.appendingPathComponent(path).appendingPathComponent($0).path,
          isDirectory: &directory) && directory.boolValue
      }
    }
    return apps.isEmpty ? candidates : apps
  }
}
