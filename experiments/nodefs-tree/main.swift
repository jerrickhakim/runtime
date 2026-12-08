import Foundation
let site = URL(fileURLWithPath: CommandLine.arguments[1])
let target = CommandLine.arguments[2]
func ms(_ t: DispatchTime) -> Double { Double(DispatchTime.now().uptimeNanoseconds - t.uptimeNanoseconds) / 1e6 }
for _ in 0..<5 {
  let t0 = DispatchTime.now()
  let url = site.appendingPathComponent(String(target.dropFirst()))
  var found: [NodeFS.TreeEntry] = []
  var stored: [Data] = []
  try! NodeFS.collectTree(url, path: target, in: site, into: &found, stored: &stored)
  let walk = ms(t0)
  let t1 = DispatchTime.now()
  let data = try! JSONEncoder().encode(found)
  let enc = ms(t1)
  let t2 = DispatchTime.now()
  let r = NodeFS.respond(to: "/__repogo/node/fs/tree?path=\(target)", method: "GET", root: site)!
  print(String(format: "entries %d walk %.1f ms, encode %.1f ms (%d bytes), respond %.1f ms (%d)", found.count, walk, enc, data.count, ms(t2), r.body.count))
}
if let out = ProcessInfo.processInfo.environment["DUMP"] {
  for op in ["tree", "tree-light", "sources", "list"] {
    let r = NodeFS.respond(to: "/__repogo/node/fs/\(op)?path=\(target)", method: "GET", root: site)!
    try! r.body.write(to: URL(fileURLWithPath: "\(out)-\(op).json"))
  }
}
