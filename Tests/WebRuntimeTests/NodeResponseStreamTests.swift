import Foundation
import Testing
@testable import WebRuntime

private actor BodySource {
  var chunks = [Data("first".utf8), Data("last".utf8)]
  var reads = 0
  var cancelled = false
  func read() -> Data? { reads += 1; return chunks.isEmpty ? nil : chunks.removeFirst() }
  func cancel() { cancelled = true }
}

struct NodeResponseStreamTests {
  @Test func bodyIsPulledAndCancellationStopsReads() async throws {
    let source = BodySource()
    let body = NodeResponseStream(read: { await source.read() }, cancel: { await source.cancel() })
    #expect(await source.reads == 0)
    #expect(try await body.next() == Data("first".utf8))
    #expect(await source.reads == 1)
    await body.cancel()
    #expect(await source.cancelled)
    #expect(try await body.next() == nil)
    #expect(await source.reads == 1)
  }

  @Test func streamingResponseUsesChunkFramingAndPreservesRepeatedHeaders() async {
    let body = NodeResponseStream(read: { nil }, cancel: {})
    let response = SiteResponse.streamed(200, headers: [("Content-Length", "100"), ("Transfer-Encoding", "gzip"),
      ("Set-Cookie", "a=1"), ("Set-Cookie", "b=2"), ("Content-Type", "text/plain")], body: body)
    let head = String(decoding: response.head, as: UTF8.self)
    #expect(!head.contains("Content-Length"))
    #expect(head.contains("Transfer-Encoding: chunked\r\n"))
    #expect(head.contains("Set-Cookie: a=1\r\nSet-Cookie: b=2"))
    #expect(SiteResponse.chunk(Data("hello".utf8)) == Data("5\r\nhello\r\n".utf8))
    await body.cancel()
  }
}
