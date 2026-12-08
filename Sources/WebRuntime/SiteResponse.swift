import Foundation

/// One HTTP response: the head with any short body, followed by an optional file or chunked stream.
public struct SiteResponse: Sendable {
  public var head: Data
  public var file: URL?
  public var stream: NodeResponseStream?

  public init(head: Data, file: URL? = nil, stream: NodeResponseStream? = nil) {
    self.head = head
    self.file = file
    self.stream = stream
  }

  /// HTTP/1.1 chunk framing lets the browser distinguish a completed body from a dropped connection.
  public static func streamed(_ status: Int, headers: [(name: String, value: String)], body: NodeResponseStream) -> SiteResponse {
    let dropped: Set<String> = ["content-length", "connection", "transfer-encoding", "keep-alive"]
    let reason = HTTPURLResponse.localizedString(forStatusCode: status).capitalized
    let lines = ["HTTP/1.1 \(status) \(reason)"]
      + headers.filter { !dropped.contains($0.name.lowercased()) }.map { "\($0.name): \($0.value)" }
      + ["Transfer-Encoding: chunked", "Connection: close"]
    return SiteResponse(head: Data((lines.joined(separator: "\r\n") + "\r\n\r\n").utf8), stream: body)
  }

  public static func chunk(_ bytes: Data) -> Data {
    Data((String(bytes.count, radix: 16) + "\r\n").utf8) + bytes + Data("\r\n".utf8)
  }

  public static func text(_ status: Int, _ message: String, contentType: String = "text/plain; charset=utf-8",
    headers: [String] = []) -> SiteResponse {
    data(status, Data(message.utf8), contentType: contentType, headers: headers)
  }

  public static func data(_ status: Int, _ body: Data, contentType: String, headers: [String] = []) -> SiteResponse {
    SiteResponse(head: Self.head(status, contentType: contentType, length: body.count, headers: headers) + body)
  }

  /// `no-cache` so an edit shows on the next load; `close` because each connection carries one request.
  public static func head(_ status: Int, contentType: String, length: Int, headers: [String] = [],
    cache: String = "no-cache") -> Data {
    let reasons = [200: "OK", 301: "Moved Permanently", 400: "Bad Request", 404: "Not Found", 405: "Method Not Allowed",
      413: "Content Too Large", 422: "Unprocessable Content"]
    let lines = ["HTTP/1.1 \(status) \(reasons[status] ?? "Error")",
      "Content-Type: \(contentType)", "Content-Length: \(length)", "Cache-Control: \(cache)", "Connection: close"]
      + headers
    return Data((lines.joined(separator: "\r\n") + "\r\n\r\n").utf8)
  }
}
