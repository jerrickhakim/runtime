import AppKit
import Foundation
import Network
import NodeFS
import WebKit

// nodefs-serve --root <project> --static <folder> [--port <n>] [--host <address>] [--open <page>]
// Answers NodeFS's routes for <project> and any other path from <folder>, on 127.0.0.1, so the runtime is
// tested against the real routes outside the app. Prints "ready <port>" once it listens. With --open, loads
// <page> in an offscreen WKWebView (the system's WebKit, as on the iPhone), prints "result <json>" when the
// page posts to its `done` handler, and exits. A page elsewhere (the simulator's Safari) reports the same way
// by POSTing to /__test/report. NODEFS_LOG=1 prints each request to stderr. `--host 0.0.0.0` listens on the
// network, so a phone can open the page; there, `.env` files are refused and only node_modules folders are
// packed, since anyone on the network can ask.

let arguments = CommandLine.arguments
func value(_ flag: String) -> String? {
  guard let index = arguments.firstIndex(of: flag), arguments.indices.contains(index + 1) else { return nil }
  return arguments[index + 1]
}
guard let root = value("--root"), let staticFolder = value("--static") else {
  FileHandle.standardError.write(Data("usage: nodefs-serve --root <project> --static <folder> [--port <n>] [--host <address>] [--open <page>]\n".utf8))
  exit(2)
}
let rootURL = URL(fileURLWithPath: root)
let staticURL = URL(fileURLWithPath: staticFolder).standardizedFileURL
let port = value("--port").flatMap { UInt16($0) }.flatMap { NWEndpoint.Port(rawValue: $0) } ?? .any
let page = value("--open")
let pageRun = PageRun()

let host = value("--host") ?? "127.0.0.1"
let onNetwork = host != "127.0.0.1"
let parameters = NWParameters.tcp
if host != "0.0.0.0" { parameters.requiredLocalEndpoint = .hostPort(host: NWEndpoint.Host(host), port: port) }
let listener = try host == "0.0.0.0" ? NWListener(using: parameters, on: port) : NWListener(using: parameters)
listener.newConnectionHandler = { connection in
  connection.start(queue: .global())
  receive(connection, Data())
}
listener.stateUpdateHandler = { state in
  switch state {
  case .ready:
    let port = listener.port?.rawValue ?? 0
    print("ready \(port)")
    fflush(stdout)
    if let page, let url = URL(string: "http://127.0.0.1:\(port)\(page)") {
      DispatchQueue.main.async { pageRun.open(url) }
    }
  case .failed(let error):
    FileHandle.standardError.write(Data("listen failed: \(error)\n".utf8))
    exit(1)
  default:
    break
  }
}

/// Reads the request's head and its `Content-Length` body. Connections are kept alive, so a run of sync calls
/// pays for one TCP connection, not one each; set NODEFS_CLOSE=1 to close after every answer.
func receive(_ connection: NWConnection, _ buffer: Data) {
  connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { data, _, done, error in
    var buffer = buffer
    if let data { buffer.append(data) }
    if let end = buffer.range(of: Data("\r\n\r\n".utf8)), buffer.count - end.upperBound >= contentLength(buffer[..<end.lowerBound]) {
      answer(connection, head: buffer[..<end.lowerBound], body: Data(buffer[end.upperBound...]))
    } else if done || error != nil {
      connection.cancel()
    } else {
      receive(connection, buffer)
    }
  }
}

func contentLength(_ head: Data) -> Int {
  let lines = String(decoding: head, as: UTF8.self).components(separatedBy: "\r\n")
  let field = lines.first { $0.lowercased().hasPrefix("content-length:") }
  return field.flatMap { Int($0.dropFirst("content-length:".count).trimmingCharacters(in: .whitespaces)) } ?? 0
}

func answer(_ connection: NWConnection, head: Data, body requestBody: Data) {
  let line = String(decoding: head.prefix { $0 != 0x0D }, as: UTF8.self).split(separator: " ")
  let method = line.first.map(String.init) ?? ""
  let target = line.count > 1 ? String(line[1]) : "/"
  if ProcessInfo.processInfo.environment["NODEFS_LOG"] != nil { FileHandle.standardError.write(Data("\(method) \(target)\n".utf8)) }
  if method == "POST" && target == "/__test/report" {
    print("result \(String(decoding: requestBody, as: UTF8.self))")
    fflush(stdout)
    let ok = Data("HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n".utf8)
    connection.send(content: ok, completion: .contentProcessed { _ in exit(0) })
    return
  }
  let response = onNetwork && refusedOnNetwork(target) ? NodeFSResponse(status: 403, contentType: "application/json",
    body: Data(#"{"code":"EACCES"}"#.utf8)) : NodeFS.persist(to: target, method: method, body: requestBody, root: rootURL)
      ?? NodeFS.batch(to: target, method: method, body: requestBody, root: rootURL)
      ?? NodeFS.respond(to: target, method: method, root: rootURL) ?? staticFile(target)
  let body = response.body + (response.file.flatMap { try? Data(contentsOf: $0) } ?? Data())
  let reasons = [200: "OK", 400: "Bad Request", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed"]
  let close = ProcessInfo.processInfo.environment["NODEFS_CLOSE"] != nil
  let lines = ["HTTP/1.1 \(response.status) \(reasons[response.status] ?? "Error")", "Content-Type: \(response.contentType)",
    "Content-Length: \(body.count)", "Cache-Control: no-store", close ? "Connection: close" : "Connection: keep-alive"]
  let bytes = Data((lines.joined(separator: "\r\n") + "\r\n\r\n").utf8) + (method == "HEAD" ? Data() : body)
  connection.send(content: bytes, completion: .contentProcessed { _ in
    if close { connection.cancel() } else { receive(connection, Data()) }
  })
}

/// A `.env` file anywhere in the requested path, or a pack outside node_modules (which could carry one); both
/// stay off the network.
@Sendable func refusedOnNetwork(_ target: String) -> Bool {
  // A batch carries packs of any folder, which the network may not have; its requests go one by one instead.
  if URLComponents(string: target)?.path == NodeFS.prefix + "batch" { return true }
  guard target.hasPrefix(NodeFS.prefix), let components = URLComponents(string: target),
    let path = components.queryItems?.first(where: { $0.name == "path" })?.value else { return false }
  let packs = [NodeFS.prefix + "pack", NodeFS.prefix + "pack-folder"]
  if packs.contains(components.path) && !path.contains("/node_modules/") { return true }
  return path.split(separator: "/").contains { $0.hasPrefix(".env") }
}

/// The test page and the runtime's scripts, from the static folder.
@Sendable func staticFile(_ target: String) -> NodeFSResponse {
  let path = target.split(separator: "?", maxSplits: 1).first.map(String.init)?.removingPercentEncoding ?? "/"
  let url = URL(fileURLWithPath: staticURL.path + path).standardizedFileURL
  guard url.path.hasPrefix(staticURL.path + "/"), let data = try? Data(contentsOf: url) else {
    return NodeFSResponse(status: 404, contentType: "text/plain", body: Data("Not found".utf8))
  }
  let types = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "mjs": "text/javascript; charset=utf-8"]
  return NodeFSResponse(status: 200, contentType: types[url.pathExtension] ?? "application/octet-stream", body: data)
}

/// The page in an offscreen window, so WebKit runs it as it runs a visible one.
final class PageRun: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
  private var window: NSWindow?

  func open(_ url: URL) {
    let configuration = WKWebViewConfiguration()
    configuration.userContentController.add(self, name: "done")
    configuration.userContentController.add(self, name: "log")
    // The page's console and errors reach stdout, since nothing else shows an offscreen page.
    configuration.userContentController.addUserScript(WKUserScript(source: """
      for (const level of ['log', 'warn', 'error']) {
        const original = console[level]
        console[level] = (...args) => { webkit.messageHandlers.log.postMessage(level + ': ' + args.join(' ')); original(...args) }
      }
      addEventListener('error', (event) => webkit.messageHandlers.log.postMessage('error: ' + event.message))
      addEventListener('unhandledrejection', (event) => webkit.messageHandlers.log.postMessage('rejection: ' + event.reason))
      """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    let webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 800, height: 600), configuration: configuration)
    webView.navigationDelegate = self
    let window = NSWindow(contentRect: NSRect(x: -10_000, y: -10_000, width: 800, height: 600), styleMask: .borderless,
      backing: .buffered, defer: false)
    window.contentView = webView
    window.orderBack(nil)
    self.window = window
    webView.load(URLRequest(url: url))
    print("page opening \(url)")
    fflush(stdout)
    DispatchQueue.main.asyncAfter(deadline: .now() + 60) { self.fail("the page did not report within 60 s") }
  }

  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    if message.name == "log" {
      print("page \(message.body)")
      fflush(stdout)
      return
    }
    print("result \(message.body as? String ?? "null")")
    fflush(stdout)
    exit(0)
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail("WebKit's content process ended") }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    print("page loaded")
    fflush(stdout)
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { fail("\(error)") }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    fail("\(error)")
  }

  private func fail(_ message: String) {
    FileHandle.standardError.write(Data("page failed: \(message)\n".utf8))
    exit(1)
  }
}

listener.start(queue: .main)
if page == nil {
  dispatchMain()
} else {
  NSApplication.shared.setActivationPolicy(.accessory)
  NSApplication.shared.run()
}
