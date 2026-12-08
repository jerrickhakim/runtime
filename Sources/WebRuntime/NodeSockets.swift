import CryptoKit
import Foundation

/// A WebSocket a browser opened to Next.js's own paths on this iPhone (`/_next/hmr`, `isNextOwn`). The app
/// accepts the upgrade and keeps the pipe open; this reads the browser's frames from the bytes that follow
/// (`forward.pipe_send`). Nothing is passed on to Next: a save in the project sends Next's client `reloadPage`
/// here instead, and every step is logged. The project's own sockets go to its server.
public struct NodeSocket: Sendable {
  public let target: String
  /// The site's project folder, whose saved files reload the page.
  public let root: URL
  public let port: Int
  private var buffer = Data()

  public init(target: String, root: URL, port: Int) {
    self.target = target
    self.root = root
    self.port = port
  }

  /// Whether a Next.js site's WebSocket is Next's own (`/_next/…`, its HMR), which the app answers itself; any
  /// other is the project's (a next-ws route's `UPGRADE`), relayed to its server as any Node server's is.
  public static func isNextOwn(_ target: String) -> Bool {
    target.contains("/_next/")
  }

  /// The `101 Switching Protocols` answer to an upgrade request, or nil when it isn't one.
  public static func accept(_ headers: [(name: String, value: String)]) -> Data? {
    func value(_ name: String) -> String? { headers.first { $0.name.lowercased() == name }?.value }
    guard value("upgrade")?.lowercased() == "websocket", let key = value("sec-websocket-key") else { return nil }
    let digest = Insecure.SHA1.hash(data: Data((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").utf8))
    let lines = ["HTTP/1.1 101 Switching Protocols", "Upgrade: websocket", "Connection: Upgrade",
      "Sec-WebSocket-Accept: \(Data(digest).base64EncodedString())"]
    return Data((lines.joined(separator: "\r\n") + "\r\n\r\n").utf8)
  }

  /// One frame from the browser, unmasked.
  public struct Frame: Sendable {
    public let opcode: UInt8
    public let payload: Data

    public var kind: String {
      switch opcode {
      case 0: "continuation"
      case 1: "text"
      case 2: "binary"
      case 8: "close"
      case 9: "ping"
      case 10: "pong"
      default: "opcode \(opcode)"
      }
    }
  }

  /// The whole frames in the bytes so far; a partial one waits for the next bytes.
  public mutating func frames(_ bytes: Data) -> [Frame] {
    buffer.append(bytes)
    var frames: [Frame] = []
    while let (frame, used) = Self.frame(in: buffer) {
      frames.append(frame)
      buffer = Data(buffer.dropFirst(used))
    }
    return frames
  }

  private static func frame(in data: Data) -> (Frame, Int)? {
    let bytes = [UInt8](data.prefix(14))
    guard bytes.count >= 2 else { return nil }
    let masked = bytes[1] & 0x80 != 0
    var length = Int(bytes[1] & 0x7F)
    var offset = 2
    if length == 126 {
      guard bytes.count >= 4 else { return nil }
      length = Int(bytes[2]) << 8 | Int(bytes[3])
      offset = 4
    } else if length == 127 {
      guard bytes.count >= 10 else { return nil }
      length = bytes[2..<10].reduce(0) { $0 << 8 | Int($1) }
      offset = 10
    }
    let mask = masked ? [UInt8](bytes.dropFirst(offset).prefix(4)) : []
    if masked { offset += 4 }
    guard mask.count == (masked ? 4 : 0), data.count >= offset + length else { return nil }
    let start = data.startIndex + offset
    var payload = [UInt8](data[start..<start + length])
    if masked { for i in payload.indices { payload[i] ^= mask[i % 4] } }
    return (Frame(opcode: bytes[0] & 0x0F, payload: Data(payload)), offset + length)
  }

  /// A frame the server sends: unmasked, as the protocol asks.
  public static func frame(opcode: UInt8, _ payload: Data) -> Data {
    var head: [UInt8] = [0x80 | opcode]
    if payload.count < 126 {
      head.append(UInt8(payload.count))
    } else if payload.count <= 0xFFFF {
      head += [126, UInt8(payload.count >> 8), UInt8(payload.count & 0xFF)]
    } else {
      head.append(127)
      head += (0..<8).reversed().map { UInt8((payload.count >> ($0 * 8)) & 0xFF) }
    }
    return Data(head) + payload
  }
}
