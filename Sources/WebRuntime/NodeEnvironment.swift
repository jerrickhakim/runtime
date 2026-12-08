import Foundation

/// What a Next.js project's committed `environment.json` gives Next on this iPhone: the variables
/// of the service that runs Next, written out (`env`) and named by handle (`envFrom`), whose values the app
/// asks for as a host's services do. The phone runs that one service, so the other services, their commands
/// and the `ENVIRONMENT_*` peer variables a host sets don't apply here.
public struct NodeEnvironment: Equatable, Sendable {
  public static let file = "environment.json"

  /// The service's name, as environment.json gives it.
  public let service: String
  public let env: [String: String]
  public let envFrom: [String]

  /// The project's Next.js service, or nil when there is no environment.json or no service in it runs Next.
  public static func read(_ root: URL) -> NodeEnvironment? {
    guard let data = try? Data(contentsOf: root.appendingPathComponent(file)) else { return nil }
    return parse(data, scripts: scripts(root))
  }

  /// The service running Next: one whose command names `next`, or runs a package.json script that does
  /// (`npm run dev`, `bun dev`); otherwise the only service, when there is one.
  static func parse(_ data: Data, scripts: [String: String]) -> NodeEnvironment? {
    guard let document = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let services = document["services"] as? [[String: Any]] else { return nil }
    let runnable = services.filter { ($0["name"] as? String)?.isEmpty == false && ($0["cmd"] as? String)?.isEmpty == false }
    let chosen = runnable.first { runsNext($0["cmd"] as? String ?? "", scripts: scripts) } ?? (runnable.count == 1 ? runnable.first : nil)
    guard let chosen, let name = chosen["name"] as? String else { return nil }
    let env = (chosen["env"] as? [String: Any] ?? [:]).compactMapValues { value -> String? in
      switch value {
      case let text as String: text
      case let number as NSNumber: number.stringValue
      default: nil
      }
    }
    return NodeEnvironment(service: name, env: env, envFrom: chosen["envFrom"] as? [String] ?? [])
  }

  private static func runsNext(_ command: String, scripts: [String: String]) -> Bool {
    let words = command.split(whereSeparator: \.isWhitespace).map(String.init)
    if words.contains(where: { $0 == "next" || $0.hasSuffix("/next") }) { return true }
    // `npm run dev`, `pnpm dev`, `yarn dev`, `bun run dev`: the script's own command.
    guard let runner = words.first, ["npm", "pnpm", "yarn", "bun"].contains(runner) else { return false }
    let rest = words.dropFirst().filter { $0 != "run" && !$0.hasPrefix("-") }
    guard let script = rest.first.flatMap({ scripts[$0] }) else { return false }
    return script.split(whereSeparator: \.isWhitespace).contains { $0 == "next" }
  }

  private static func scripts(_ root: URL) -> [String: String] {
    guard let data = try? Data(contentsOf: root.appendingPathComponent("package.json")),
      let package = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
    return package["scripts"] as? [String: String] ?? [:]
  }
}
