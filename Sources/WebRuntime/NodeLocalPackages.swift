import CryptoKit
import Foundation

/// Local workspace links and vendored npm archives are resolved before any registry requests.
struct NodeLocalPackages {
  var links: [String: String] = [:]
  var versions: [String: String] = [:]
  var archives: [NodePlacement] = []
  var requests: [NodeResolver.Request] = []

  init(root: URL) throws {
    let workspace = NodeWorkspace(root: root)
    let members = workspace.members
    for path in members {
      let package = NodeWorkspace.package(root.appendingPathComponent(path))
      guard let name = package["name"] as? String, Self.validName(name) else {
        throw NodeTarball.Failure(description: "Workspace \(path) has no valid package name")
      }
      let destination = "node_modules/" + name
      guard links[destination] == nil else { throw NodeTarball.Failure(description: "Duplicate workspace package \(name)") }
      links[destination] = path
      versions[destination] = package["version"] as? String ?? "0.0.0"
    }
    for path in [""] + members {
      let package = NodeWorkspace.package(root.appendingPathComponent(path))
      let dependencies = ["dependencies", "devDependencies"].reduce(into: [String: String]()) { result, key in
        result.merge(package[key] as? [String: String] ?? [:]) { first, _ in first }
      }
      for (name, spec) in dependencies.sorted(by: { $0.key < $1.key }) {
        guard Self.validName(name) else { throw NodeTarball.Failure(description: "Invalid dependency name \(name)") }
        if spec.hasPrefix("workspace:") {
          guard let version = versions["node_modules/" + name] else {
            throw NodeTarball.Failure(description: "Workspace package \(name) was not found")
          }
          let range = String(spec.dropFirst("workspace:".count))
          guard ["*", "^", "~"].contains(range) || NodeVersion(version).map({ NodeRange(range)?.satisfies($0) == true }) == true else {
            throw NodeTarball.Failure(description: "Workspace \(name)@\(version) does not satisfy \(spec)")
          }
          continue
        }
        if spec.hasPrefix("file:") {
          let relative = String(spec.dropFirst(5))
          let archive = root.appendingPathComponent(path).appendingPathComponent(relative).standardizedFileURL.resolvingSymlinksInPath()
          guard !relative.hasPrefix("/"), pathWithin(root.resolvingSymlinksInPath(), archive),
            archive.pathExtension == "tgz" || archive.lastPathComponent.hasSuffix(".tar.gz") else {
            throw NodeTarball.Failure(description: "\(name): local dependencies must be npm archives inside this repository")
          }
          let data = try Data(contentsOf: archive)
          let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
          defer { try? FileManager.default.removeItem(at: temporary) }
          try NodeTarball.extract(data, to: temporary)
          let manifest = NodeWorkspace.package(temporary)
          guard let version = manifest["version"] as? String else {
            throw NodeTarball.Failure(description: "\(name)'s archive has no package version")
          }
          let destination = (path.isEmpty ? "" : path + "/") + "node_modules/" + name
          archives.append(NodePlacement(path: destination, name: name, version: version, tarball: archive,
            integrity: "sha512-" + Data(SHA512.hash(data: data)).base64EncodedString()))
          versions[destination] = version
          for (dependency, range) in manifest["dependencies"] as? [String: String] ?? [:] {
            guard !range.hasPrefix("file:"), !range.hasPrefix("workspace:") else {
              throw NodeTarball.Failure(description: "\(name)'s archive contains an unsupported local dependency: \(dependency)")
            }
            requests.append(.init(location: destination, name: dependency, spec: range))
          }
          for (dependency, range) in manifest["optionalDependencies"] as? [String: String] ?? [:] {
            requests.append(.init(location: destination, name: dependency, spec: range, optional: true))
          }
          let peerOptions = manifest["peerDependenciesMeta"] as? [String: [String: Any]] ?? [:]
          for (dependency, range) in manifest["peerDependencies"] as? [String: String] ?? [:]
            where peerOptions[dependency]?["optional"] as? Bool != true {
            requests.append(.init(location: path, name: dependency, spec: range, peer: true))
          }
        } else {
          requests.append(.init(location: path, name: name, spec: spec))
        }
      }
    }
  }

  static func validName(_ name: String) -> Bool {
    let parts = name.split(separator: "/", omittingEmptySubsequences: false)
    return (parts.count == 1 || (parts.count == 2 && name.hasPrefix("@"))) && parts.allSatisfy {
      !$0.isEmpty && $0 != "." && $0 != ".." && !$0.contains("\\")
    }
  }

  func installLinks(in root: URL) throws {
    for (destination, source) in links.sorted(by: { $0.key < $1.key }) {
      let link = root.appendingPathComponent(destination)
      let depth = destination.split(separator: "/").count - 1
      let target = String(repeating: "../", count: depth) + source
      if (try? FileManager.default.destinationOfSymbolicLink(atPath: link.path)) == target { continue }
      try FileManager.default.createDirectory(at: link.deletingLastPathComponent(), withIntermediateDirectories: true)
      if (try? FileManager.default.attributesOfItem(atPath: link.path)) != nil { try FileManager.default.removeItem(at: link) }
      try FileManager.default.createSymbolicLink(atPath: link.path, withDestinationPath: target)
    }
  }
}
