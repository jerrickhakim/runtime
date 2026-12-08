import Foundation
import WebKit

/// An install a site's process asks for (`npm install --save-dev typescript @types/react`, as Next runs it when a project
/// has a tsconfig.json without TypeScript): host.js's `installOnDisk` sends `{ directory, packageJSON }`, the package.json
/// with what the command added (worker.js `packageManagers`), or null for a plain install. This writes it into the
/// project and installs the project's packages with the app's installer (NodePackages), answering 0 once they're in,
/// or the failure. `root` is the folder the site's NodeFS routes serve; `directory` is the process's folder in it.
@MainActor
final class NodeInstallMessages: NSObject, WKScriptMessageHandlerWithReply {
  /// host.js looks for `webkit.messageHandlers.nodeInstall`.
  static let name = "nodeInstall"

  private let root: URL
  private let install: @Sendable (URL) async -> Bool
  private let log: NodeSiteLog

  init(root: URL, install: @escaping @Sendable (URL) async -> Bool, log: NodeSiteLog) {
    self.root = root
    self.install = install
    self.log = log
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
    // Only the runtime's own page, which is the only page its web view loads.
    guard message.frameInfo.isMainFrame, message.frameInfo.request.url?.path.hasPrefix("/__repogo/node/runtime/") == true,
      let body = message.body as? [String: Any], let directory = body["directory"] as? String else {
      replyHandler(nil, "Not an install")
      return
    }
    let packageJSON = body["packageJSON"] as? String
    let (root, install, log) = (root, install, log)
    Task {
      do {
        if let packageJSON { try Self.write(packageJSON, directory: directory, root: root) }
        log.info("npm install in \(root.lastPathComponent)\(directory == "/" ? "" : directory), asked by the site's process")
        replyHandler(await install(root) ? 0 : 1, nil)
      } catch {
        replyHandler(nil, String(describing: error))
      }
    }
  }

  struct Refused: Error, CustomStringConvertible {
    let description: String
  }

  /// package.json in `directory`, which must be in `root`.
  nonisolated static func write(_ packageJSON: String, directory: String, root: URL) throws {
    let folder = root.appendingPathComponent(String(directory.drop { $0 == "/" })).standardizedFileURL
    guard pathWithin(root.standardizedFileURL, folder) else { throw Refused(description: "\(directory) isn't in the project") }
    guard (try? JSONSerialization.jsonObject(with: Data(packageJSON.utf8))) is [String: Any] else {
      throw Refused(description: "The package.json to write isn't a JSON object")
    }
    try Data(packageJSON.utf8).write(to: folder.appendingPathComponent("package.json"), options: .atomic)
  }
}
