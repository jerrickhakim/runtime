import Foundation
@testable import WebRuntime
import Network
import Testing

/// A site on loopback: `/echo` answers 201 with the request's body and its user-agent, `/moved` redirects to
/// `/final`, which answers "done".
private final class Site: @unchecked Sendable {
  let listener: NWListener
  var port: Int { Int(listener.port?.rawValue ?? 0) }

  init() async throws {
    listener = try NWListener(using: .tcp, on: .any)
    listener.newConnectionHandler = { connection in
      connection.start(queue: .global())
      Self.read(connection, Data())
    }
    await withCheckedContinuation { (ready: CheckedContinuation<Void, Never>) in
      listener.stateUpdateHandler = { if case .ready = $0 { ready.resume() } }
      listener.start(queue: .global())
    }
  }

  deinit { listener.cancel() }

  private static func read(_ connection: NWConnection, _ received: Data) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, done, _ in
      let all = received + (data ?? Data())
      guard let end = all.range(of: Data("\r\n\r\n".utf8)) else { return done ? connection.cancel() : read(connection, all) }
      let head = String(decoding: all[..<end.lowerBound], as: UTF8.self).split(separator: "\r\n").map(String.init)
      let field = { (name: String) in head.first { $0.lowercased().hasPrefix(name + ":") }.map { String($0.dropFirst(name.count + 1)).trimmingCharacters(in: .whitespaces) } }
      let length = Int(field("content-length") ?? "0") ?? 0
      let body = all[end.upperBound...]
      guard body.count >= length else { return read(connection, all) }
      let path = head[0].split(separator: " ")[1]
      let answer: (String, [String], Data) = switch path {
      case "/echo": ("201 Created", ["X-UA: \(field("user-agent") ?? "")"], Data(body))
      case "/moved": ("302 Found", ["Location: /final"], Data())
      default: ("200 OK", [], Data("done".utf8))
      }
      let lines = ["HTTP/1.1 \(answer.0)"] + answer.1 + ["Content-Length: \(answer.2.count)", "Connection: close", "", ""]
      connection.send(content: Data(lines.joined(separator: "\r\n").utf8) + answer.2, completion: .contentProcessed { _ in connection.cancel() })
    }
  }
}

private func request(_ method: String, _ url: String, headers: [[String]] = [], redirect: String = "follow", body: Data = Data()) throws -> NodeSiteRequest {
  let described = try JSONEncoder().encode(NodeOutbound.Request(method: method, url: url, headers: headers, redirect: redirect))
  return NodeSiteRequest(port: 0, root: URL(fileURLWithPath: "/"), method: "POST", target: "/__repogo/node/fetch",
    headers: [(name: "x-repogo-fetch", value: described.base64EncodedString())], body: body)
}

private func site(_ response: NodeSiteResponse) throws -> NodeOutbound.Answer {
  let field = try #require(response.headers.first { $0.name == "x-repogo-fetch" }?.value)
  return try JSONDecoder().decode(NodeOutbound.Answer.self, from: #require(Data(base64Encoded: field)))
}

@Suite struct NodeOutboundTests {
  /// The site gets the method, body and the headers a browser would keep for itself; its status comes back as it is.
  @Test func makesTheRequestAsGiven() async throws {
    let server = try await Site()
    let response = await NodeOutbound.respond(try request("POST", "http://127.0.0.1:\(server.port)/echo",
      headers: [["User-Agent", "Mozilla/5.0 Next"]], body: Data("hello".utf8)))
    #expect(response.status == 200 && response.body == Data("hello".utf8))
    let answer = try site(response)
    #expect(answer.status == 201 && answer.headers.contains { $0 == ["X-UA", "Mozilla/5.0 Next"] })
  }

  /// "follow" ends at the redirect's target; "manual" gets the redirect itself.
  @Test func followsRedirectsOnlyWhenAsked() async throws {
    let server = try await Site()
    let followed = try site(await NodeOutbound.respond(try request("GET", "http://127.0.0.1:\(server.port)/moved")))
    #expect(followed.status == 200 && followed.redirected && followed.url.hasSuffix("/final"))
    let manual = try site(await NodeOutbound.respond(try request("GET", "http://127.0.0.1:\(server.port)/moved", redirect: "manual")))
    #expect(manual.status == 302 && !manual.redirected)
  }

  /// Only http and https, and a request that can't be made answers without the site's header.
  @Test func refusesOtherSchemesAndReportsFailures() async throws {
    let file = await NodeOutbound.respond(try request("GET", "file:///etc/hosts"))
    #expect(file.status == 400 && !file.headers.contains { $0.name == "x-repogo-fetch" })
    let closed = await NodeOutbound.respond(try request("GET", "http://127.0.0.1:1/"))
    #expect(closed.status == 502 && !closed.headers.contains { $0.name == "x-repogo-fetch" })
  }
}
