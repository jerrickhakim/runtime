import Foundation
import NextSWC

// One JSON request per line, so parity and timing include the Swift/C boundary without process startup per file.
while let line = readLine() {
  do {
    guard let request = try JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any],
      let source = request["source"] as? String, let options = request["options"] as? [String: Any] else {
      throw ProbeFailure.invalidRequest
    }
    let start = ContinuousClock.now
    let output = try NextSWC.transform(source: source, optionsJSON: JSONSerialization.data(withJSONObject: options))
    let elapsed = start.duration(to: .now).components
    let seconds = Double(elapsed.seconds) + Double(elapsed.attoseconds) / 1e18
    let result = try JSONSerialization.jsonObject(with: output.json)
    let data = try JSONSerialization.data(withJSONObject: ["result": result, "seconds": seconds], options: [.sortedKeys])
    print(String(decoding: data, as: UTF8.self))
  } catch {
    let data = try! JSONSerialization.data(withJSONObject: ["error": String(describing: error)])
    print(String(decoding: data, as: UTF8.self))
  }
}

enum ProbeFailure: Error { case invalidRequest }
