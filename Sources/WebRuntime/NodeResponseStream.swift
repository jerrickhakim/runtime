import Foundation
import WebKit

/// A pull-driven body. Consumers request the next chunk only after sending the previous one, and cancel
/// when their connection closes. No task pumps the body into an unbounded Swift buffer.
public actor NodeResponseStream {
  private let read: @Sendable () async throws -> Data?
  private let stop: @Sendable () async -> Void
  private var ended = false
  private var reading = false

  public init(read: @escaping @Sendable () async throws -> Data?, cancel: @escaping @Sendable () async -> Void) {
    self.read = read
    self.stop = cancel
  }

  deinit {
    if !ended {
      let stop = stop
      Task { await stop() }
    }
  }

  public func next() async throws -> Data? {
    guard !ended else { return nil }
    guard !reading else { throw StreamFailure(message: "A response read is already in progress") }
    reading = true
    defer { reading = false }
    do {
      let bytes = try await withTaskCancellationHandler {
        try Task.checkCancellation()
        return try await read()
      } onCancel: {
        Task { await self.cancel() }
      }
      try Task.checkCancellation()
      if ended { return nil }
      if bytes == nil { ended = true }
      return bytes
    } catch {
      await cancel()
      throw error
    }
  }

  public func cancel() async {
    guard !ended else { return }
    ended = true
    await stop()
  }
}

private struct StreamFailure: Error, LocalizedError {
  let message: String
  var errorDescription: String? { message }
}

extension NodeSiteResponse {
  /// The same host.js stream used by browser sessions, pulled through WebKit in bounded base64 chunks.
  @MainActor
  public static func openStream(in webView: WKWebView, request: [String: Any]) async throws -> NodeSiteResponse {
    let result = try await webView.callAsyncJavaScript("return await window.repogoStreamOpen(request)",
      arguments: ["request": request], contentWorld: .page)
    guard let answer = result as? [String: Any], let status = answer["status"] as? Int,
      let stream = answer["stream"] as? Int else { throw StreamFailure(message: "The server's answer had no stream") }
    let headers = (answer["headers"] as? [[String]] ?? []).compactMap { $0.count == 2 ? (name: $0[0], value: $0[1]) : nil }
    let body = NodeResponseStream(read: { @MainActor in
      let result = try await webView.callAsyncJavaScript("return await window.repogoStreamRead(stream)",
        arguments: ["stream": stream], contentWorld: .page)
      guard let answer = result as? [String: Any] else { throw StreamFailure(message: "Invalid stream chunk") }
      if answer["done"] as? Bool == true { return nil }
      guard let encoded = answer["body"] as? String, let bytes = Data(base64Encoded: encoded) else {
        throw StreamFailure(message: "Invalid stream bytes")
      }
      return bytes
    }, cancel: { @MainActor in
      _ = try? await webView.callAsyncJavaScript("return await window.repogoStreamCancel(stream)",
        arguments: ["stream": stream], contentWorld: .page)
    })
    return NodeSiteResponse(status: status, headers: headers, body: Data(), stream: body)
  }
}
