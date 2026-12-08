import Foundation

/// Requests the runtime's server code makes to other sites, made here with URLSession: WebKit would
/// hold them to CORS, which a server never is, and most sites don't allow it (Google Fonts refuses Next's font
/// request). The runtime posts the request's body to `/__repogo/node/fetch`, with its method, address, headers
/// and redirect mode in the `x-repogo-fetch` header (base64 JSON). The answer is always 200 so WebKit acts on
/// nothing itself: the site's status, address and headers in `x-repogo-fetch`, its body as the body. A request
/// that couldn't be made answers 502 without that header, and the runtime throws Node's "fetch failed".
public enum NodeOutbound {
  struct Request: Codable {
    let method: String
    let url: String
    let headers: [[String]]
    /// fetch's `redirect`: "follow", or "manual" and "error", which get the redirect itself.
    let redirect: String
  }

  struct Answer: Codable {
    let status: Int
    let statusText: String
    let url: String
    let redirected: Bool
    let headers: [[String]]
  }

  /// No cookies, credentials or cache of the phone's go with these requests.
  private static let session = URLSession(configuration: .ephemeral)

  /// Headers URLSession sets itself, and ones that describe bytes it has already decoded.
  private static let requestManaged: Set<String> = ["host", "content-length", "connection", "accept-encoding", "transfer-encoding"]
  private static let responseDecoded: Set<String> = ["content-encoding", "content-length", "transfer-encoding", "connection"]

  public static func respond(_ request: NodeSiteRequest) async -> NodeSiteResponse {
    guard let field = request.headers.first(where: { $0.name.lowercased() == "x-repogo-fetch" })?.value,
      let json = Data(base64Encoded: field), let described = try? JSONDecoder().decode(Request.self, from: json),
      let url = URL(string: described.url), ["http", "https"].contains(url.scheme?.lowercased()) else {
      return failure(400, "The request to make was unreadable")
    }
    var outgoing = URLRequest(url: url)
    outgoing.httpMethod = described.method
    for pair in described.headers where pair.count == 2 && !requestManaged.contains(pair[0].lowercased()) {
      outgoing.addValue(pair[1], forHTTPHeaderField: pair[0])
    }
    if !["GET", "HEAD"].contains(described.method.uppercased()), !request.body.isEmpty { outgoing.httpBody = request.body }
    let redirects = Redirects(follow: described.redirect == "follow")
    do {
      let (body, response) = try await session.data(for: outgoing, delegate: redirects)
      guard let http = response as? HTTPURLResponse else { return failure(502, "The answer wasn't HTTP") }
      let headers = http.allHeaderFields.compactMap { name, value -> [String]? in
        guard let name = name as? String, !responseDecoded.contains(name.lowercased()) else { return nil }
        return [name, "\(value)"]
      }
      let answer = Answer(status: http.statusCode, statusText: HTTPURLResponse.localizedString(forStatusCode: http.statusCode),
        url: http.url?.absoluteString ?? described.url, redirected: redirects.followed, headers: headers)
      let encoded = try JSONEncoder().encode(answer).base64EncodedString()
      return NodeSiteResponse(status: 200, headers: [(name: "x-repogo-fetch", value: encoded),
        (name: "Content-Type", value: "application/octet-stream"), (name: "Cache-Control", value: "no-store")], body: body)
    } catch {
      return failure(502, error.localizedDescription)
    }
  }

  private static func failure(_ status: Int, _ message: String) -> NodeSiteResponse {
    NodeSiteResponse(status: status, headers: [(name: "Content-Type", value: "text/plain; charset=utf-8")], body: Data(message.utf8))
  }

  /// Follows redirects only in fetch's "follow" mode; otherwise the redirect itself is the answer.
  private final class Redirects: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    let follow: Bool
    private(set) var followed = false

    init(follow: Bool) {
      self.follow = follow
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
      newRequest request: URLRequest) async -> URLRequest? {
      guard follow else { return nil }
      followed = true
      return request
    }
  }
}
