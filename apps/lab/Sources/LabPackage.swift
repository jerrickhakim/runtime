import Foundation
import zlib

/// Streams a lab-only file pack into a fresh sandbox folder before timing begins.
enum LabPackage {
  /// A file and its size, or a link (`link`: its relative target, which must stay in the project).
  struct Entry: Decodable { let path: String; let size: Int; let link: String? }
  static func unpack(_ file: URL, to root: URL) throws {
    guard let input = gzopen(file.path, "rb") else { throw CocoaError(.fileReadCorruptFile) }
    defer { gzclose(input) }
    func read(_ count: Int) throws -> Data {
      var data = Data(count: count)
      let received = data.withUnsafeMutableBytes { gzread(input, $0.baseAddress, UInt32(count)) }
      guard received == count else { throw CocoaError(.fileReadCorruptFile) }
      return data
    }
    let prefix = try read(4)
    let size = prefix.reduce(0) { ($0 << 8) | Int($1) }
    guard size > 0, size <= 64 << 20 else { throw CocoaError(.fileReadCorruptFile) }
    let entries = try JSONDecoder().decode([Entry].self, from: read(size))
    try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    for entry in entries {
      let components = entry.path.split(separator: "/", omittingEmptySubsequences: false)
      guard entry.size >= 0, !entry.path.hasPrefix("/"), !components.contains(".."), !components.contains(""),
        ["project", "runtime", "case.json", "files.json"].contains(String(components[0])) else { throw CocoaError(.fileReadCorruptFile) }
      let target = root.appendingPathComponent(entry.path)
      try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
      if let link = entry.link {
        let project = root.appendingPathComponent("project").standardizedFileURL.path + "/"
        let resolved = URL(fileURLWithPath: link, relativeTo: target.deletingLastPathComponent()).standardizedFileURL.path
        guard !link.hasPrefix("/"), components[0] == "project", resolved.hasPrefix(project) else { throw CocoaError(.fileReadCorruptFile) }
        try FileManager.default.createSymbolicLink(atPath: target.path, withDestinationPath: link)
        continue
      }
      FileManager.default.createFile(atPath: target.path, contents: nil)
      let output = try FileHandle(forWritingTo: target)
      do {
        var remaining = entry.size
        while remaining > 0 {
          let data = try read(min(remaining, 1 << 20))
          try output.write(contentsOf: data)
          remaining -= data.count
        }
        try output.close()
      } catch { try? output.close(); throw error }
    }
  }
}
