import Compression
import CryptoKit
import Foundation
import Synchronization

/// A package's `.tgz` from the registry: checked against its integrity, then unpacked.
enum NodeTarball {
  struct Failure: Error, CustomStringConvertible {
    let description: String
  }

  /// Whether the bytes match an integrity string (`sha512-<base64>`, several separated by spaces), or the
  /// lockfile's older `sha1` hex shasum. One we can't check passes, as npm passes it.
  static func verify(_ data: Data, integrity: String) -> Bool {
    for entry in integrity.split(separator: " ") {
      let parts = entry.split(separator: "-", maxSplits: 1)
      guard parts.count == 2, let expected = Data(base64Encoded: String(parts[1])) else { continue }
      switch parts[0] {
      case "sha512": return Data(SHA512.hash(data: data)) == expected
      case "sha384": return Data(SHA384.hash(data: data)) == expected
      case "sha256": return Data(SHA256.hash(data: data)) == expected
      case "sha1": return Data(Insecure.SHA1.hash(data: data)) == expected
      default: continue
      }
    }
    return true
  }

  /// How long each step of an unpack took, for the install log.
  struct Timing: CustomStringConvertible {
    var gunzip = Duration.zero
    var folders = Duration.zero
    var files = Duration.zero
    var count = 0

    var description: String { "gunzip \(gunzip), folders \(folders), \(count) files \(files)" }
  }

  /// Unpacks the tarball's files into `folder`, without the top folder npm packs them in (`package/`). Each
  /// folder is made once, then the files are written straight from the unzipped bytes on every core.
  @discardableResult
  static func extract(_ tgz: Data, to folder: URL) throws -> Timing {
    var timing = Timing()
    var step = ContinuousClock.now
    let tar = try gunzip(tgz)
    timing.gunzip = step.duration(to: .now)

    step = ContinuousClock.now
    // Each file's path below `folder` and its bytes in `tar`; a path packed twice keeps its last copy.
    var files: [String: Range<Int>] = [:]
    var folders: Set<String> = []
    var offset = 0
    var longName: String?
    while offset + 512 <= tar.count {
      let header = tar.subdata(in: offset..<offset + 512)
      if header.allSatisfy({ $0 == 0 }) { break }
      let size = number(header, 124, 12)
      let type = header[156]
      let start = offset + 512
      offset = start + (size + 511) / 512 * 512
      guard start + size <= tar.count else { throw Failure(description: "The tarball ends early") }
      switch type {
      case UInt8(ascii: "x"):
        longName = paxPath(tar.subdata(in: start..<start + size)) ?? longName
        continue
      case UInt8(ascii: "L"):
        longName = String(decoding: tar.subdata(in: start..<start + size).prefix { $0 != 0 }, as: UTF8.self)
        continue
      case UInt8(ascii: "g"), UInt8(ascii: "K"):
        continue
      default: break
      }
      var name = longName ?? field(header, 0, 100)
      longName = nil
      let prefix = field(header, 345, 155)
      if !prefix.isEmpty, field(header, 257, 5) == "ustar", name == field(header, 0, 100) { name = prefix + "/" + name }
      // Only files and folders: npm packs nothing else, and a link could point out of the package.
      let isFile = type == 0 || type == UInt8(ascii: "0") || type == UInt8(ascii: "7")
      guard isFile || type == UInt8(ascii: "5") else { continue }
      let components = name.split(separator: "/").dropFirst()
      guard !components.isEmpty, !components.contains(".."), !components.contains(".") else { continue }
      let path = components.joined(separator: "/")
      var parent = isFile ? components.dropLast() : components
      while !parent.isEmpty, folders.insert(parent.joined(separator: "/")).inserted { parent = parent.dropLast() }
      if isFile { files[path] = start..<start + size }
    }
    // Sorted, a folder comes before the folders inside it.
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    for path in folders.sorted() where mkdir(folder.path + "/" + path, 0o755) != 0 && errno != EEXIST {
      throw Failure(description: "Couldn't make \(path): \(String(cString: strerror(errno)))")
    }
    timing.folders = step.duration(to: .now)

    step = ContinuousClock.now
    let entries = Array(files)
    let failure = Mutex<String?>(nil)
    let lanes = min(entries.count, ProcessInfo.processInfo.activeProcessorCount)
    tar.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
      // Only read, and only until concurrentPerform returns, inside withUnsafeBytes.
      nonisolated(unsafe) let base = raw.baseAddress!
      DispatchQueue.concurrentPerform(iterations: lanes) { lane in
        for index in stride(from: lane, to: entries.count, by: lanes) {
          let (path, range) = entries[index]
          if let error = write(base + range.lowerBound, count: range.count, to: folder.path + "/" + path) {
            failure.withLock { $0 = $0 ?? "Couldn't write \(path): \(error)" }
            return
          }
        }
      }
    }
    if let failure = failure.withLock({ $0 }) { throw Failure(description: failure) }
    timing.files = step.duration(to: .now)
    timing.count = entries.count
    return timing
  }

  /// Writes the bytes to a new file at `path`; the error's description when it fails.
  private static func write(_ bytes: UnsafeRawPointer, count: Int, to path: String) -> String? {
    let file = open(path, O_WRONLY | O_CREAT | O_TRUNC, 0o644)
    guard file >= 0 else { return String(cString: strerror(errno)) }
    defer { close(file) }
    var written = 0
    while written < count {
      let result = Darwin.write(file, bytes + written, count - written)
      if result < 0, errno == EINTR { continue }
      guard result > 0 else { return String(cString: strerror(errno)) }
      written += result
    }
    return nil
  }

  /// A header's text field, up to its first zero byte.
  private static func field(_ header: Data, _ start: Int, _ length: Int) -> String {
    String(decoding: header.subdata(in: start..<start + length).prefix { $0 != 0 }, as: UTF8.self)
  }

  /// A header's number: octal text, or big-endian binary when the first byte's high bit is set.
  private static func number(_ header: Data, _ start: Int, _ length: Int) -> Int {
    let bytes = header.subdata(in: start..<start + length)
    if let first = bytes.first, first & 0x80 != 0 {
      return bytes.dropFirst().reduce(Int(first & 0x7F)) { $0 << 8 | Int($1) }
    }
    return Int(field(header, start, length).trimmingCharacters(in: .whitespaces), radix: 8) ?? 0
  }

  /// The `path` record of a pax header: lines of `<length> <key>=<value>\n`.
  private static func paxPath(_ body: Data) -> String? {
    for line in String(decoding: body, as: UTF8.self).split(separator: "\n") {
      guard let space = line.firstIndex(of: " ") else { continue }
      let record = line[line.index(after: space)...]
      if record.hasPrefix("path=") { return String(record.dropFirst(5)) }
    }
    return nil
  }

  /// A gzip file's contents: its header skipped, then the raw deflate stream the Compression framework reads.
  static func gunzip(_ data: Data) throws -> Data {
    guard data.count > 18, data[0] == 0x1F, data[1] == 0x8B, data[2] == 8 else { throw Failure(description: "Not a gzip file") }
    let flags = data[3]
    var start = 10
    if flags & 4 != 0 { start += 2 + (Int(data[start]) | Int(data[start + 1]) << 8) }
    if flags & 8 != 0 { start = (data[start...].firstIndex(of: 0) ?? data.count) + 1 }
    if flags & 16 != 0 { start = (data[start...].firstIndex(of: 0) ?? data.count) + 1 }
    if flags & 2 != 0 { start += 2 }
    guard start < data.count else { throw Failure(description: "The gzip header runs past the file") }

    let stream = UnsafeMutablePointer<compression_stream>.allocate(capacity: 1)
    defer { stream.deallocate() }
    guard compression_stream_init(stream, COMPRESSION_STREAM_DECODE, COMPRESSION_ZLIB) == COMPRESSION_STATUS_OK else {
      throw Failure(description: "Couldn't start decompressing")
    }
    defer { compression_stream_destroy(stream) }
    var output = Data()
    let chunk = 1 << 16
    let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: chunk)
    defer { buffer.deallocate() }
    try data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
      let base = raw.bindMemory(to: UInt8.self).baseAddress!
      stream.pointee.src_ptr = base + start
      stream.pointee.src_size = data.count - start
      while true {
        stream.pointee.dst_ptr = buffer
        stream.pointee.dst_size = chunk
        let status = compression_stream_process(stream, Int32(COMPRESSION_STREAM_FINALIZE.rawValue))
        output.append(buffer, count: chunk - stream.pointee.dst_size)
        if status == COMPRESSION_STATUS_END { return }
        guard status == COMPRESSION_STATUS_OK else { throw Failure(description: "The gzip data is damaged") }
      }
    }
    return output
  }
}
