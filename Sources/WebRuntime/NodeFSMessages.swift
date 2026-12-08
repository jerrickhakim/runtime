import Foundation
import NodeFS
import WebKit

/// NodeFS's small answers without HTTP: host.js relays a worker's synchronous call (loopback.js, waiting on Atomics)
/// to this script message handler, which answers with the reply, the bytes as base64. On the iPhone 14 Pro that took
/// 0.38–0.52 ms against a synchronous XHR's ~2 ms up to 4 KiB (performance/findings/message-handler-transport.md).
/// Bulk answers (trees, packs, batches) stay on the HTTP routes, where they're sent from their file; so does any
/// answer over `limit`, for which the reply is `{ fallback: true }` and the worker asks by XHR. The routes and their
/// answers are NodeFS's own, from `root`, the folder the site's NodeFS routes serve.
@MainActor
public final class NodeFSMessages: NSObject, WKScriptMessageHandlerWithReply {
  /// host.js looks for `webkit.messageHandlers.nodeFS`.
  public static let name = "nodeFS"
  /// The most one answer carries (loopback.js's NATIVE_LIMIT): a larger one goes by XHR. With 4 MiB, next-app's cold
  /// start on the 14 Pro sent 54 MB of reads through the page as base64, and its XHRs for packs then took ~1 s longer.
  nonisolated static let limit = 64 << 10
  nonisolated static let bulk: Set<String> = ["tree", "sources", "tree-light", "pack", "pack-folder", "batch"]

  private let root: URL

  public init(root: URL) {
    self.root = root
  }

  public func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
    // Only the runtime's own page, which is the only page its web view loads.
    guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.path.hasPrefix("/__repogo/node/runtime/") == true,
      let call = message.body as? [String: Any], let method = call["method"] as? String, let target = call["target"] as? String else {
      replyHandler(nil, "Not a NodeFS call")
      return
    }
    let body = (call["body"] as? String).flatMap { Data(base64Encoded: $0) } ?? Data()
    let root = root
    Task {
      // Off the main actor, as the HTTP routes are answered.
      let answer = await Task.detached { Self.answer(method: method, target: target, body: body, root: root) }.value
      replyHandler(answer.map { ["status": $0.status, "body": $0.body] } ?? ["fallback": true], nil)
    }
  }

  /// The status and base64 bytes for a NodeFS request target, as its HTTP route answers it; nil when it goes by HTTP
  /// instead: a bulk route, an answer over `limit`, or a target that isn't NodeFS's.
  nonisolated static func answer(method: String, target: String, body: Data, root: URL) -> (status: Int, body: String)? {
    guard target.hasPrefix(NodeFS.prefix) else { return nil }
    let op = String(target.dropFirst(NodeFS.prefix.count).prefix { $0 != "?" })
    guard !bulk.contains(op),
      let response = NodeFS.persist(to: target, method: method, body: body, root: root)
        ?? NodeFS.respond(to: target, method: method, root: root),
      response.length <= limit else { return nil }
    var bytes = response.body
    if let file = response.file {
      guard let rest = try? Data(contentsOf: file) else { return nil }
      bytes += rest
    }
    return (response.status, bytes.base64EncodedString())
  }
}
