import Foundation
import NodeFS
import Testing

private final class Fixture {
  let root: URL
  var site: URL { root.appendingPathComponent("Site") }

  init() throws {
    root = FileManager.default.temporaryDirectory.appendingPathComponent("NodeFS-\(UUID())")
    try write("<h1>Site</h1>", "Site/index.html")
    try write("KEY=1", "Site/.env")
    try write("export {}", "Site/src/main.js")
    try write("outside", "Other/secret.txt")
    try FileManager.default.createSymbolicLink(atPath: site.appendingPathComponent("link.js").path, withDestinationPath: "src/main.js")
    try FileManager.default.createSymbolicLink(atPath: site.appendingPathComponent("escape").path, withDestinationPath: "../Other")
  }
  deinit { try? FileManager.default.removeItem(at: root) }

  func write(_ text: String, _ file: String) throws {
    let url = root.appendingPathComponent(file)
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    try Data(text.utf8).write(to: url)
  }

  func call(_ op: String, _ path: String, method: String = "GET") throws -> NodeFSResponse {
    try #require(NodeFS.respond(to: "/__repogo/node/fs/\(op)?path=\(path)", method: method, root: site))
  }

  func json(_ op: String, _ path: String) throws -> [String: Any] {
    try #require(JSONSerialization.jsonObject(with: call(op, path).body) as? [String: Any])
  }

  func error(_ op: String, _ path: String) throws -> String {
    String(decoding: try call(op, path).body, as: UTF8.self)
  }
}

@Test func statsAreNodesFields() throws {
  let fixture = try Fixture()
  let stat = try fixture.json("stat", "/src/main.js")
  #expect(stat["size"] as? Int == 9 && stat["mtimeMs"] is Double)
  #expect((stat["mode"] as? Int ?? 0) & 0o170000 == 0o100000)
  #expect((try fixture.json("lstat", "/link.js")["mode"] as? Int ?? 0) & 0o170000 == 0o120000)
  #expect((try fixture.json("stat", "/link.js")["mode"] as? Int ?? 0) & 0o170000 == 0o100000)
  #expect((try fixture.json("stat", "/")["mode"] as? Int ?? 0) & 0o170000 == 0o040000)
}

@Test func readdirTypesEntriesWithoutFollowingLinks() throws {
  let fixture = try Fixture()
  let listing = try #require(JSONSerialization.jsonObject(with: fixture.call("readdir", "/").body) as? [[String: String]])
  #expect(listing.map { "\($0["name"]!):\($0["type"]!)" }
    == [".env:file", "escape:symlink", "index.html:file", "link.js:symlink", "src:directory"])
}

@Test func readAnswersTheFilesBytesIncludingHiddenOnes() throws {
  let fixture = try Fixture()
  let read = try fixture.call("read", "/.env")
  #expect(read.status == 200 && read.contentType == "application/octet-stream" && read.length == 5)
  #expect(try Data(contentsOf: #require(read.file)) == Data("KEY=1".utf8))
  #expect(try fixture.error("read", "/src") == #"{"code":"EISDIR"}"#)
}

@Test func realpathAnswersTheRuntimesPath() throws {
  let fixture = try Fixture()
  #expect(try fixture.json("realpath", "/link.js")["path"] as? String == "/src/main.js")
  #expect(try fixture.json("realpath", "/src/../index.html")["path"] as? String == "/index.html")
  #expect(try fixture.json("realpath", "/")["path"] as? String == "/")
}

@Test func errorsAreNodesCodesAndNoPathLeavesTheSite() throws {
  let fixture = try Fixture()
  let missing = try fixture.call("stat", "/missing.js")
  #expect(missing.status == 404 && String(decoding: missing.body, as: UTF8.self) == #"{"code":"ENOENT"}"#)
  #expect(try fixture.error("stat", "/index.html/x") == #"{"code":"ENOTDIR"}"#)
  #expect(try fixture.error("read", "/escape/secret.txt") == #"{"code":"EACCES"}"#)
  #expect(try fixture.error("read", "/../Other/secret.txt") == #"{"code":"EACCES"}"#)
  #expect(try fixture.error("stat", "src/main.js") == #"{"code":"EINVAL"}"#)
  #expect(try fixture.call("stat", "/", method: "POST").status == 405)
  #expect(try fixture.call("chmod", "/").status == 404)
  #expect(NodeFS.respond(to: "/index.html", method: "GET", root: fixture.site) == nil)
}

@Test func treeListsEveryEntryWithLinksAsWritten() throws {
  let fixture = try Fixture()
  try FileManager.default.createSymbolicLink(atPath: fixture.site.appendingPathComponent("absolute.js").path,
    withDestinationPath: fixture.site.appendingPathComponent("src/main.js").path)
  try FileManager.default.createSymbolicLink(atPath: fixture.site.appendingPathComponent("away").path, withDestinationPath: "/tmp")
  let tree = try #require(JSONSerialization.jsonObject(with: fixture.call("tree", "/").body) as? [[String: Any]])
  let byPath = Dictionary(uniqueKeysWithValues: tree.map { ($0["path"] as! String, $0) })
  #expect(byPath.keys.sorted() == ["/", "/.env", "/absolute.js", "/away", "/escape", "/index.html", "/link.js", "/src", "/src/main.js"])
  #expect(byPath["/link.js"]?["link"] as? String == "src/main.js")
  #expect(byPath["/escape"]?["link"] as? String == "../Other")
  #expect(byPath["/absolute.js"]?["link"] as? String == "/src/main.js")
  #expect(byPath["/away"]?["outside"] as? Bool == true && byPath["/away"]?["link"] == nil)
  #expect(byPath["/src/main.js"]?["size"] as? Int == 9 && byPath["/src/main.js"]?["link"] == nil)
  #expect((byPath["/src"]?["mode"] as? Int ?? 0) & 0o170000 == 0o040000)
}

@Test func sourcesLeaveOutPackagesOutputAndGit() throws {
  let fixture = try Fixture()
  try fixture.write("{}", "Site/node_modules/a/package.json")
  try fixture.write("x", "Site/.next/cache")
  try fixture.write("ref", "Site/.git/HEAD")
  try fixture.write("x", "Site/src/node_modules/b.js")
  let sources = try #require(JSONSerialization.jsonObject(with: fixture.call("sources", "/").body) as? [[String: Any]])
  #expect(sources.map { $0["path"] as! String }.sorted() == ["/", "/.env", "/escape", "/index.html", "/link.js", "/src", "/src/main.js"])
}

@Test func lightTreeListsNodeModulesWithoutWalkingItAndListGivesOneLevel() throws {
  let fixture = try Fixture()
  try fixture.write("{}", "Site/node_modules/a/package.json")
  try fixture.write("{}", "Site/src/node_modules/b/package.json")
  let paths = { (op: String, path: String) in
    try (#require(JSONSerialization.jsonObject(with: fixture.call(op, path).body) as? [[String: Any]])).map { $0["path"] as! String }.sorted()
  }
  let light = try paths("tree-light", "/")
  #expect(light.contains("/node_modules") && light.contains("/src/node_modules") && light.contains("/src/main.js"))
  #expect(!light.contains("/node_modules/a") && !light.contains("/src/node_modules/b"))
  #expect(try paths("list", "/node_modules") == ["/node_modules", "/node_modules/a"])
}

@Test func packCarriesAFoldersFilesAfterAHeader() throws {
  let fixture = try Fixture()
  try fixture.write("module.exports = 1", "Site/node_modules/pkg/index.js")
  try fixture.write(#"{"name":"pkg"}"#, "Site/node_modules/pkg/package.json")
  try fixture.write("x", "Site/node_modules/pkg/lib/a.js")
  let body = try fixture.call("pack", "/node_modules/pkg").body
  let length = Int(body.prefix(4).reduce(0) { $0 << 8 | UInt32($1) })
  let header = try #require(JSONSerialization.jsonObject(with: body.dropFirst(4).prefix(length)) as? [[String: Any]])
  var offset = 4 + length
  var files: [String: String] = [:]
  for file in header {
    let size = file["size"] as! Int
    files[file["path"] as! String] = String(decoding: body[(body.startIndex + offset)..<(body.startIndex + offset + size)], as: UTF8.self)
    offset += size
  }
  #expect(offset == body.count)
  #expect(files == ["/node_modules/pkg/index.js": "module.exports = 1", "/node_modules/pkg/package.json": #"{"name":"pkg"}"#,
    "/node_modules/pkg/lib/a.js": "x"])
}

/// The paths a pack carries, in order.
private func packed(_ body: Data) throws -> [String] {
  let length = Int(body.prefix(4).reduce(0) { $0 << 8 | UInt32($1) })
  let header = try #require(JSONSerialization.jsonObject(with: body.dropFirst(4).prefix(length)) as? [[String: Any]])
  return header.map { $0["path"] as! String }
}

@Test func packsLeaveBigFilesOutAndRefuseTooMuch() throws {
  let fixture = try Fixture()
  let big = fixture.site.appendingPathComponent("big")
  try FileManager.default.createDirectory(at: big, withIntermediateDirectories: true)
  try Data(count: NodeFS.packFileLimit + 1).write(to: big.appendingPathComponent("blob.bin"))
  try fixture.write("small", "Site/big/small.txt")
  #expect(try packed(fixture.call("pack", "/big").body) == ["/big/small.txt"])
  for index in 0..<9 { try Data(count: NodeFS.packFileLimit).write(to: big.appendingPathComponent("part\(index).bin")) }
  let response = try fixture.call("pack", "/big")
  #expect(response.status == 413 && String(decoding: response.body, as: UTF8.self) == #"{"code":"EFBIG"}"#)
}

@Test func packFolderCarriesOnlyTheFoldersOwnFiles() throws {
  let fixture = try Fixture()
  #expect(try packed(fixture.call("pack-folder", "/").body).sorted() == ["/.env", "/index.html"])
  #expect(try packed(fixture.call("pack", "/").body).sorted() == ["/.env", "/index.html", "/src/main.js"])
}

@Test func readlinkAnswersTheTargetAsWritten() throws {
  let fixture = try Fixture()
  #expect(try fixture.json("readlink", "/link.js")["path"] as? String == "src/main.js")
  #expect(try fixture.json("readlink", "/escape")["path"] as? String == "../Other")
  #expect(try fixture.error("readlink", "/index.html") == #"{"code":"EINVAL"}"#)
  #expect(try fixture.error("readlink", "/missing") == #"{"code":"ENOENT"}"#)
}

/// A stored tree and pack, placed where the package sits, answer exactly what walking it live does; packages
/// installed inside it are still walked.
@Test func storedAnswersMatchLiveOnes() throws {
  let fixture = try Fixture()
  for file in ["package.json", "lib/index.js", "lib/é.js", #"lib/a"b.js"#] {
    try fixture.write(file, "Site/node_modules/pkg/" + file)
  }
  let package = fixture.site.appendingPathComponent("node_modules/pkg")
  let tree = try NodeFS.storedTree(package)
  // Installed inside the package after it was stored: a nested package, and one in a folder of its own
  // (as Next's WebAssembly compiler is).
  try fixture.write("1", "Site/node_modules/pkg/node_modules/inner/index.js")
  try fixture.write("1", "Site/node_modules/pkg/wasm/@next/swc/index.js")
  let pack = try NodeFS.storedPack(package, recursive: false)
  let body = fixture.root.appendingPathComponent("pack.body")
  try pack.body.write(to: body)
  let store = NodeFSStore(tree: { $0 == "/node_modules/pkg" ? tree : nil },
    pack: { $0 == "/node_modules/pkg" && !$1 ? (pack.header, body) : nil })
  let call = { (op: String, path: String, store: NodeFSStore?) in
    try #require(NodeFS.respond(to: "/__repogo/node/fs/\(op)?path=\(path)", method: "GET", root: fixture.site, store: store))
  }

  let entries = { (body: Data) in
    try #require(JSONSerialization.jsonObject(with: body) as? [[String: AnyHashable]])
  }
  let live = try entries(call("tree", "/", nil).body)
  let stored = try entries(call("tree", "/", store).body)
  #expect(Set(stored) == Set(live) && stored.count == live.count)
  for added in ["/node_modules/pkg/node_modules/inner/index.js", "/node_modules/pkg/wasm/@next/swc/index.js"] {
    #expect(stored.contains { $0["path"] as? String == added })
  }

  let packed = try call("pack-folder", "/node_modules/pkg", store)
  let sent = packed.body + (try Data(contentsOf: #require(packed.file)))
  #expect(sent == (try call("pack-folder", "/node_modules/pkg", nil)).body && packed.length == sent.count)
}

/// The runtime's copy of Next's cache reaches the disk, and nothing outside a cache folder does.
@Test func persistWritesOnlyNextCacheFolders() throws {
  let fixture = try Fixture()
  let post = { (op: String, query: String, body: String) in
    try #require(NodeFS.persist(to: "/__repogo/node/fs/persist/\(op)?\(query)", method: "POST", body: Data(body.utf8), root: fixture.site))
  }
  let cache = "/.next/dev/cache/webpack/client-development"
  #expect(try post("write", "path=\(cache)/0.pack_", "first").status == 200)
  #expect(try post("write", "path=\(cache)/0.pack_&append=1", " second").status == 200)
  #expect(try post("rename", "path=\(cache)/0.pack_&to=\(cache)/0.pack", "").status == 200)
  let file = fixture.site.appendingPathComponent(cache + "/0.pack")
  #expect(try String(contentsOf: file, encoding: .utf8) == "first second")
  #expect(try post("rm", "path=/.next/dev/cache/webpack", "").status == 200)
  #expect(!FileManager.default.fileExists(atPath: file.path))

  // Vite's cache is kept on disk, so a runtime's threads share it.
  let deps = "/node_modules/.vite/deps"
  #expect(try post("write", "path=\(deps)_temp_1/vue.js", "export default 1").status == 200)
  #expect(try post("rename", "path=\(deps)_temp_1&to=\(deps)", "").status == 200)
  #expect(try String(contentsOf: fixture.site.appendingPathComponent(deps + "/vue.js"), encoding: .utf8) == "export default 1")

  // The runtime's list of what a run fetched, in node_modules so git ignores it.
  #expect(try post("write", "path=/node_modules/.cache/repogo/fetched.json", "{}").status == 200)

  for refused in ["/.next/dev/server/page.js", "/src/main.js", "/.next/cache/../../src/main.js", "/escape/.next/cache/x",
    "/node_modules/vue/index.js", "/node_modules/.cache/other/x"] {
    #expect(try post("write", "path=\(refused)", "x").status == 403)
  }
  #expect(try String(contentsOf: fixture.site.appendingPathComponent("src/main.js"), encoding: .utf8) == "export {}")
  #expect(!FileManager.default.fileExists(atPath: fixture.root.appendingPathComponent("Other/.next").path))
}

/// A batch of copies is applied in order, each as its own route would apply it, with its status: one refused copy
/// doesn't stop the rest.
@Test func persistBatchAppliesEachCopyInOrder() throws {
  let fixture = try Fixture()
  func frame(_ header: [String: Any], _ body: String) throws -> Data {
    let head = try JSONSerialization.data(withJSONObject: header)
    let bytes = Data(body.utf8)
    func length(_ count: Int) -> Data { Data([UInt8(count >> 24 & 255), UInt8(count >> 16 & 255), UInt8(count >> 8 & 255), UInt8(count & 255)]) }
    return length(head.count) + head + length(bytes.count) + bytes
  }
  let chunk = "/.next/static/chunks/app.js"
  let body = try frame(["op": "write", "path": chunk + ".repogo-partial"], "first")
    + frame(["op": "write", "path": chunk + ".repogo-partial", "append": true], " second")
    + frame(["op": "write", "path": "/src/main.js"], "refused")
    + frame(["op": "rename", "path": chunk + ".repogo-partial", "to": chunk], "")
    + frame(["op": "mkdir", "path": "/.next/cache/images"], "")
  let response = try #require(NodeFS.persist(to: "/__repogo/node/fs/persist/batch", method: "POST", body: body, root: fixture.site))
  #expect(response.status == 200)
  #expect(String(decoding: response.body, as: UTF8.self) == "[200,200,403,200,200]")
  #expect(try String(contentsOf: fixture.site.appendingPathComponent(chunk), encoding: .utf8) == "first second")
  #expect(try String(contentsOf: fixture.site.appendingPathComponent("src/main.js"), encoding: .utf8) == "export {}")
  #expect(FileManager.default.fileExists(atPath: fixture.site.appendingPathComponent(".next/cache/images").path))
  #expect(NodeFS.persist(to: "/__repogo/node/fs/persist/batch", method: "POST", body: Data([0, 0, 0, 9, 1]), root: fixture.site)?.status == 400)
}

@Test func batchAnswersEachRequestInOrderAsItsOwnRouteWould() throws {
  let fixture = try Fixture()
  try fixture.write("module.exports = 1", "Site/node_modules/dep/index.js")
  let requests = [["list", "/node_modules"], ["tree", "/node_modules/dep"], ["pack", "/node_modules/dep"],
    ["tree", "/node_modules/missing"], ["read", "/.env"]]
  let body = try JSONSerialization.data(withJSONObject: requests)
  let response = try #require(NodeFS.batch(to: "/__repogo/node/fs/batch", method: "POST", body: body, root: fixture.site))
  #expect(response.status == 200)
  var answers: [(Int, Data)] = []
  var offset = 0
  let bytes = [UInt8](response.body)
  func number(_ at: Int) -> Int { bytes[at..<at + 4].reduce(0) { $0 << 8 | Int($1) } }
  while offset + 8 <= bytes.count {
    let length = number(offset + 4)
    answers.append((number(offset), Data(bytes[offset + 8..<offset + 8 + length])))
    offset += 8 + length
  }
  #expect(answers.count == requests.count)
  // JSON answers compare as JSON: JSONEncoder doesn't promise an order for an object's keys.
  func same(_ a: Data, _ b: Data) -> Bool {
    guard let x = try? JSONSerialization.jsonObject(with: a), let y = try? JSONSerialization.jsonObject(with: b) else { return a == b }
    return (x as? NSObject)?.isEqual(y) == true
  }
  for (index, request) in requests.prefix(4).enumerated() {
    let alone = try fixture.call(request[0], request[1])
    #expect(answers[index].0 == alone.status && same(answers[index].1, alone.body), "\(request)")
  }
  // Only the routes that load packages: a file read, such as a secret, isn't answered.
  #expect(answers[4].0 == 400)
  #expect(NodeFS.batch(to: "/__repogo/node/fs/batch", method: "GET", body: Data(), root: fixture.site)?.status == 405)
  #expect(NodeFS.batch(to: "/__repogo/node/fs/stat?path=/", method: "POST", body: body, root: fixture.site) == nil)
}
