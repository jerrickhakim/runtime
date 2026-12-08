import Foundation
import NodeFS
import Testing
@testable import WebRuntime

struct NodeFSMessagesTests {
  private func site() throws -> URL {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent("nodefs-messages-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: root.appendingPathComponent(".next/cache"), withIntermediateDirectories: true)
    try Data("hello".utf8).write(to: root.appendingPathComponent("a.txt"))
    try Data(count: NodeFSMessages.limit + 1).write(to: root.appendingPathComponent("big.bin"))
    return root
  }

  @Test func answersWhatTheRouteWouldWithTheBytesAsBase64() throws {
    let root = try site()
    defer { try? FileManager.default.removeItem(at: root) }
    let read = try #require(NodeFSMessages.answer(method: "GET", target: "/__repogo/node/fs/read?path=%2Fa.txt", body: Data(), root: root))
    #expect(read.status == 200)
    #expect(Data(base64Encoded: read.body) == Data("hello".utf8))
    let missing = try #require(NodeFSMessages.answer(method: "GET", target: "/__repogo/node/fs/stat?path=%2Fnone", body: Data(), root: root))
    #expect(missing.status == 404)
    #expect(String(decoding: Data(base64Encoded: missing.body) ?? Data(), as: UTF8.self) == #"{"code":"ENOENT"}"#)
  }

  @Test func writesThroughThePersistRoutes() throws {
    let root = try site()
    defer { try? FileManager.default.removeItem(at: root) }
    let written = try #require(NodeFSMessages.answer(method: "POST", target: "/__repogo/node/fs/persist/write?path=%2F.next%2Fcache%2Fx",
      body: Data("kept".utf8), root: root))
    #expect(written.status == 200)
    #expect(try Data(contentsOf: root.appendingPathComponent(".next/cache/x")) == Data("kept".utf8))
  }

  @Test func leavesBulkRoutesLargeAnswersAndOtherTargetsToHTTP() throws {
    let root = try site()
    defer { try? FileManager.default.removeItem(at: root) }
    for op in ["tree", "tree-light", "sources", "pack", "pack-folder"] {
      #expect(NodeFSMessages.answer(method: "GET", target: "/__repogo/node/fs/\(op)?path=%2F", body: Data(), root: root) == nil)
    }
    #expect(NodeFSMessages.answer(method: "POST", target: "/__repogo/node/fs/batch", body: Data("[]".utf8), root: root) == nil)
    #expect(NodeFSMessages.answer(method: "GET", target: "/__repogo/node/fs/read?path=%2Fbig.bin", body: Data(), root: root) == nil)
    #expect(NodeFSMessages.answer(method: "GET", target: "/__repogo/node/runtime/host.html", body: Data(), root: root) == nil)
  }
}
