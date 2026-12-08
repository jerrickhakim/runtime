import Foundation
import NextSWC
import WebKit

/// What an app does to let the runtime use native tools: `register` the handlers on the runtime's web view before its
/// page loads (NodeSiteHosts' `attach`), and add `environment(for:)` to a site's environment. Without both, the runtime
/// runs its WebAssembly builds, as it does in an app that doesn't link this package.
public enum NativeTools {
  /// The Next version native SWC's transforms come from: a project on another version keeps SWC's WebAssembly build.
  public static let nextVersion = NextSWC.version

  /// Adds the runtime page's handlers for the native tools (host.js looks for `nodeSWC`).
  @MainActor public static func register(on controller: WKUserContentController) {
    controller.addScriptMessageHandler(NativeSWCMessages(), contentWorld: .page, name: NativeSWCMessages.name)
  }

  /// The variables that turn native tools on for the project at `root`, for those its packages match:
  /// REPOGO_NATIVE_SWC=1 when it installs Next at `nextVersion` (swc-pool.js `native`).
  public static func environment(for root: URL) -> [String: String] {
    installedVersion("next", from: root) == nextVersion ? ["REPOGO_NATIVE_SWC": "1"] : [:]
  }

  /// The version of `package` that Node would load from `root`: its node_modules, then each parent folder's.
  static func installedVersion(_ package: String, from root: URL) -> String? {
    var folder = root.standardizedFileURL.path
    while true {
      let manifest = URL(fileURLWithPath: folder).appendingPathComponent("node_modules/\(package)/package.json")
      if let data = try? Data(contentsOf: manifest),
        let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
        return json["version"] as? String
      }
      // "/" is its own parent here, where URL's deletingLastPathComponent would give "/..".
      let parent = (folder as NSString).deletingLastPathComponent
      if parent == folder || parent.isEmpty { return nil }
      folder = parent
    }
  }
}

/// The runtime's `nodeSWC` handler (host.js): Next's async transforms compiled by native SWC instead of SWC's
/// WebAssembly build, each on a background task, so several run at once. The reply is SWC's whole result as JSON
/// (`json`) or its error, with the compile's milliseconds (`ms`) and each hop's wall-clock stamp (`swiftIn`, `start`,
/// `end`, `swiftOut`), which swc-pool.js reports per stage.
@MainActor final class NativeSWCMessages: NSObject, WKScriptMessageHandlerWithReply {
  static let name = "nodeSWC"

  nonisolated static func now() -> Double { Date().timeIntervalSince1970 * 1000 }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
    guard let body = message.body as? [String: Any], let source = body["source"] as? String,
      let options = body["options"] as? String else { replyHandler(nil, "No source or options"); return }
    let swiftIn = Self.now()
    Task.detached(priority: .userInitiated) {
      let start = Self.now()
      let reply: [String: Any]
      do {
        let output = try NextSWC.transform(source: source, optionsJSON: Data(options.utf8))
        reply = ["json": String(decoding: output.json, as: UTF8.self)]
      } catch {
        reply = ["error": String(describing: error)]
      }
      let end = Self.now()
      await MainActor.run {
        let stamps: [String: Any] = ["ms": end - start, "swiftIn": swiftIn, "start": start, "end": end, "swiftOut": Self.now()]
        replyHandler(reply.merging(stamps) { first, _ in first }, nil)
      }
    }
  }
}
