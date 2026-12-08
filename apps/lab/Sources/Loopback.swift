import Foundation
import Network
import WebRuntime

struct Reply {
  var status: Int = 200
  var headers: [String: String] = [:]
  var body = Data()
  var stream: NodeResponseStream?
}

/// A separate loopback listener per run; no LAN or RepoGo transport access.
final class Loopback {
  var handler: ((String, String, [String: String], Data) async -> Reply)?
  private var listener: NWListener?
  private let queue = DispatchQueue(label: "runtime-lab.http")

  func start() async throws -> UInt16 {
    let parameters = NWParameters.tcp
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
    let listener = try NWListener(using: parameters)
    self.listener = listener
    listener.newConnectionHandler = { [weak self] connection in
      guard let self else { return }
      connection.start(queue: self.queue)
      self.receive(connection, buffer: Data())
    }
    return try await withCheckedThrowingContinuation { continuation in
      var resumed = false
      listener.stateUpdateHandler = { state in
        guard !resumed else { return }
        switch state {
        case .ready:
          resumed = true
          continuation.resume(returning: listener.port!.rawValue)
        case .failed(let error):
          resumed = true
          continuation.resume(throwing: error)
        default: break
        }
      }
      listener.start(queue: queue)
    }
  }

  /// An open WebSocket: a ping is answered, a close ends it, anything else is read and dropped.
  private func hold(_ connection: NWConnection, _ socket: NodeSocket, pending: Data) {
    var socket = socket
    for frame in socket.frames(pending) {
      if frame.opcode == 9 { connection.send(content: NodeSocket.frame(opcode: 10, frame.payload), completion: .contentProcessed { _ in }) }
      if frame.opcode == 8 {
        connection.send(content: NodeSocket.frame(opcode: 8, frame.payload.prefix(2)), completion: .contentProcessed { _ in connection.cancel() })
        return
      }
    }
    connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) { [weak self] data, _, done, error in
      guard let self, !done, error == nil else { connection.cancel(); return }
      self.hold(connection, socket, pending: data ?? Data())
    }
  }

  private func send(_ connection: NWConnection, _ bytes: Data) async throws {
    try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
      connection.send(content: bytes, completion: .contentProcessed { error in
        if let error { continuation.resume(throwing: error) }
        else { continuation.resume() }
      })
    }
  }

  private func receive(_ connection: NWConnection, buffer: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] data, _, done, error in
      guard let self else { connection.cancel(); return }
      var bytes = buffer
      if let data { bytes.append(data) }
      guard bytes.count <= 32 << 20 else { connection.cancel(); return }
      guard let end = bytes.range(of: Data("\r\n\r\n".utf8)) else {
        if done || error != nil { connection.cancel() }
        else { self.receive(connection, buffer: bytes) }
        return
      }
      let lines = String(decoding: bytes[..<end.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
      let first = lines[0].split(separator: " ")
      guard first.count >= 2 else { connection.cancel(); return }
      var headers: [String: String] = [:]
      for line in lines.dropFirst() {
        let fields = line.split(separator: ":", maxSplits: 1)
        if fields.count == 2 { headers[fields[0].lowercased()] = fields[1].trimmingCharacters(in: .whitespaces) }
      }
      // A WebSocket (Next's hot reload, `/_next/hmr` or `/_next/webpack-hmr`): accepted and held open as RepoGo's
      // LocalSites does, so Next's client doesn't keep reloading the page. Nothing is passed on to Next.
      if headers["upgrade"]?.lowercased() == "websocket",
        let accept = NodeSocket.accept(headers.map { (name: $0.key, value: $0.value) }) {
        connection.send(content: accept, completion: .contentProcessed { _ in })
        self.hold(connection, NodeSocket(target: String(first[1]), root: URL(fileURLWithPath: "/"), port: 0),
          pending: Data(bytes[end.upperBound...]))
        return
      }
      guard headers["transfer-encoding"] == nil,
        let length = Int(headers["content-length"] ?? "0"), length >= 0, length <= 32 << 20 else {
        connection.cancel(); return
      }
      if bytes.count - end.upperBound < length {
        if done || error != nil { connection.cancel() }
        else { self.receive(connection, buffer: bytes) }
        return
      }
      let body = Data(bytes[end.upperBound..<(end.upperBound + length)])
      Task {
        let reply = await self.handler?(String(first[0]), String(first[1]), headers, body) ?? Reply(status: 503)
        var headers = reply.headers.filter { !["content-length", "connection", "transfer-encoding"].contains($0.key.lowercased()) }
        if reply.stream != nil && first[0] != "HEAD" && ![204, 205, 304].contains(reply.status) {
          headers["Transfer-Encoding"] = "chunked"
        } else { headers["Content-Length"] = String(reply.body.count) }
        headers["Connection"] = "close"
        headers["Cache-Control"] = "no-store"
        let head = "HTTP/1.1 \(reply.status) Response\r\n" + headers.map { "\($0.key): \($0.value)\r\n" }.joined() + "\r\n"
        if let stream = reply.stream {
          // A peer disconnect cancels a pending read, including an idle SSE response.
          connection.receive(minimumIncompleteLength: 1, maximumLength: 1) { _, _, done, error in
            if done || error != nil { Task { await stream.cancel() } }
          }
          do {
            try await self.send(connection, Data(head.utf8))
            if first[0] != "HEAD" && ![204, 205, 304].contains(reply.status) {
              while let chunk = try await stream.next() {
                if !chunk.isEmpty { try await self.send(connection, SiteResponse.chunk(chunk)) }
              }
              try await self.send(connection, Data("0\r\n\r\n".utf8))
            }
          } catch { /* Closing without the final chunk tells the client the response failed. */ }
          await stream.cancel()
          connection.cancel()
        } else {
          connection.send(content: Data(head.utf8) + (first[0] == "HEAD" ? Data() : reply.body), completion: .contentProcessed { _ in connection.cancel() })
        }
      }
    }
  }
}
