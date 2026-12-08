import Foundation
import Testing
@testable import NativeTools

private func project(next version: String?, hoisted: Bool = false) throws -> URL {
  let root = FileManager.default.temporaryDirectory.appendingPathComponent("native-tools-\(UUID().uuidString)")
  let app = hoisted ? root.appendingPathComponent("apps/web") : root
  try FileManager.default.createDirectory(at: app, withIntermediateDirectories: true)
  if let version {
    let next = root.appendingPathComponent("node_modules/next")
    try FileManager.default.createDirectory(at: next, withIntermediateDirectories: true)
    try Data(#"{"name":"next","version":"\#(version)"}"#.utf8).write(to: next.appendingPathComponent("package.json"))
  }
  return app
}

@Test func nativeSWCIsOnlyForTheNextVersionItWasBuiltFrom() throws {
  #expect(NativeTools.environment(for: try project(next: NativeTools.nextVersion)) == ["REPOGO_NATIVE_SWC": "1"])
  #expect(NativeTools.environment(for: try project(next: "15.5.4")).isEmpty)
  #expect(NativeTools.environment(for: try project(next: nil)).isEmpty)
}

@Test func aWorkspaceMembersNextIsFoundWhereNodeWouldFindIt() throws {
  #expect(NativeTools.environment(for: try project(next: NativeTools.nextVersion, hoisted: true)) == ["REPOGO_NATIVE_SWC": "1"])
}
