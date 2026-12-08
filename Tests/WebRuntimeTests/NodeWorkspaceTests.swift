import Foundation
@testable import WebRuntime
import Testing

@Suite struct NodeWorkspaceTests {
  private func write(_ root: URL, _ path: String, _ text: String) throws {
    let file = root.appendingPathComponent(path)
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data(text.utf8).write(to: file)
  }

  @Test func findsMonorepoLayoutAndKeepsSharedSourcesInsideMount() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try write(root, "package.json", #"{"workspaces":["apps/*","packages/*"],"dependencies":{"next":"16.3.0"}}"#)
    try write(root, "apps/web/package.json", #"{"name":"web","dependencies":{"next":"16.3.0","@sample/types":"workspace:*"}}"#)
    try write(root, "apps/web/app/page.tsx", "export default function Page() { return null }")
    try write(root, "apps/docs/package.json", #"{"name":"docs"}"#)
    try write(root, "packages/types/package.json", #"{"name":"@sample/types","version":"1.0.0","main":"src/index.ts"}"#)
    try write(root, "packages/types/src/index.ts", "export const value = 42")
    let workspace = NodeWorkspace(root: root)
    #expect(workspace.nextApps == ["apps/web"])
    #expect(usesNext(root))
    #expect(NodeWorkspace.containing(root.appendingPathComponent("apps/web")) == root.standardizedFileURL)
    let local = try NodeLocalPackages(root: root)
    #expect(!local.requests.contains { $0.spec.hasPrefix("workspace:") })
    try local.installLinks(in: root)
    #expect(try String(contentsOf: root.appendingPathComponent("node_modules/@sample/types/src/index.ts"), encoding: .utf8)
      == "export const value = 42")
    let before = NodeInstallRecord.inputs(root)
    try write(root, "packages/types/package.json", #"{"name":"@sample/types","version":"2.0.0"}"#)
    #expect(NodeInstallRecord.inputs(root) != before)
    let request = NodeSiteRequest(port: 5173, root: root, method: "GET", target: "/", headers: [], body: Data())
    #expect(request.directory == "/apps/web")
    let selected = NodeSiteRequest(port: 5174, root: root.appendingPathComponent("apps/web"), method: "GET", target: "/", headers: [], body: Data())
    #expect(selected.directory == "/apps/web")
  }

  @Test func aDevScriptMakesASiteWithoutNext() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try write(root, "package.json", #"{"scripts":{"dev":"node src/index.ts"},"dependencies":{"hono":"4.7.0"}}"#)
    #expect(hasDevScript(root))
    #expect(!usesNext(root))
    let request = NodeSiteRequest(port: 5173, root: root, method: "GET", target: "/", headers: [], body: Data())
    #expect(request.directory == "/")
    try write(root, "package.json", #"{"scripts":{"build":"tsc"}}"#)
    #expect(!hasDevScript(root))
  }

  @Test func missingWorkspaceAndEscapingArchivesFailExplicitly() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try write(root, "package.json", #"{"dependencies":{"@sample/missing":"workspace:*"}}"#)
    #expect(throws: NodeTarball.Failure.self) { try NodeLocalPackages(root: root) }
    try write(root, "package.json", #"{"dependencies":{"outside":"file:../outside.tgz"}}"#)
    #expect(throws: NodeTarball.Failure.self) { try NodeLocalPackages(root: root) }
  }

  @Test func privateWorkspacePackagesDoNotHitTheRegistry() async throws {
    let registry = NodeRegistry { _ in throw NodeTarball.Failure(description: "Unexpected registry request") }
    let resolver = NodeResolver(registry: registry, local: ["node_modules/@sample/private": "1.0.0"])
    try await resolver.resolve([.init(location: "apps/web", name: "@sample/private", spec: "^1.0.0")])
    #expect(resolver.placements.isEmpty)
  }

  @Test func workspacePatternsExcludeFoldersAndDoNotFollowOutsideLinks() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let outside = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root); try? FileManager.default.removeItem(at: outside) }
    try write(root, "package.json", #"{"workspaces":{"packages":["apps/*","!apps/skip"]}}"#)
    try write(root, "apps/web/package.json", #"{"name":"web"}"#)
    try write(root, "apps/skip/package.json", #"{"name":"skip"}"#)
    try write(outside, "package.json", #"{"name":"outside"}"#)
    try FileManager.default.createSymbolicLink(at: root.appendingPathComponent("apps/outside"), withDestinationURL: outside)
    #expect(NodeWorkspace(root: root).members == ["apps/web"])
  }

  @Test func devCommandNamesTheLockfilesPackageManager() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    try write(root, "package.json", #"{"workspaces":["apps/*"],"scripts":{"dev":"vite"}}"#)
    try write(root, "apps/site/package.json", #"{"name":"site","scripts":{"dev":"vite"}}"#)
    #expect(devCommand(for: root) == ["npm", "run", "dev"])
    try write(root, "yarn.lock", "")
    #expect(devCommand(for: root) == ["yarn", "run", "dev"])
    try write(root, "bun.lock", "{}")
    #expect(devCommand(for: root) == ["bun", "run", "dev"])
    // A member runs with its workspace's lockfile, unless it has its own.
    #expect(packageManager(for: root.appendingPathComponent("apps/site")) == "bun")
    try write(root, "apps/site/pnpm-lock.yaml", "")
    #expect(packageManager(for: root.appendingPathComponent("apps/site")) == "pnpm")
    let starting = SiteResponse.waiting(started: false, path: "/", root: root)
    #expect(starting["phase"] as? String == "starting" && starting["command"] as? String == "bun run dev" && starting["next"] as? Bool == false)
    let loading = SiteResponse.waiting(started: true, path: "/about", root: root)
    #expect(loading["phase"] as? String == "loading" && loading["path"] as? String == "/about")
  }
}
