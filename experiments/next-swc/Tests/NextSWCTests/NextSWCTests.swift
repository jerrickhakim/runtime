import CNextSWC
import Foundation
import NextSWC
import Testing

private struct Fixture: Decodable, Sendable {
  let name: String
  let source: String
  let expectError: Bool
  let errorContains: String?
}

@Test func matchesNextWasmFixtures() throws {
  let folder = Bundle.module.resourceURL!.appendingPathComponent("Fixtures")
  let files = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
    .filter { $0.pathExtension == "json" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
  #expect(files.count == 10)
  for file in files {
    let data = try Data(contentsOf: file)
    let fixture = try JSONDecoder().decode(Fixture.self, from: data)
    let object = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
    let options = try JSONSerialization.data(withJSONObject: object["options"]!)
    if fixture.expectError {
      do {
        _ = try NextSWC.transform(source: fixture.source, optionsJSON: options)
        Issue.record("Expected failure for \(fixture.name)")
      } catch let failure as NextSWC.Failure {
        #expect(failure.description.contains(try #require(fixture.errorContains)))
      }
    } else {
      let output = try NextSWC.transform(source: fixture.source, optionsJSON: options)
      let expected = try #require(object["expected"] as? [String: Any])
      let result = try #require(JSONSerialization.jsonObject(with: output.json) as? [String: Any])
      #expect(NSDictionary(dictionary: result).isEqual(to: expected), "\(fixture.name) differs from Next WASM")
    }
  }
}

@Test func concurrentCallsOwnTheirCompilerState() async throws {
  let options = Data(#"{"filename":"/project/example.ts","jsc":{"parser":{"syntax":"typescript"},"target":"es2022"}}"#.utf8)
  try await withThrowingTaskGroup(of: Void.self) { group in
    for n in 0..<24 {
      group.addTask {
        let output = try NextSWC.transform(source: "export const value: number = \(n);", optionsJSON: options)
        #expect(output.code.contains("value = \(n);"))
      }
    }
    try await group.waitForAll()
  }
}

@Test func errorsDoNotPoisonLaterCalls() throws {
  let options = Data(#"{"jsc":{"parser":{"syntax":"typescript"}}}"#.utf8)
  for _ in 0..<10 {
    #expect(throws: NextSWC.Failure.self) { try NextSWC.transform(source: "const =", optionsJSON: options) }
    let output = try NextSWC.transform(source: "export const ok: boolean = true;", optionsJSON: options)
    #expect(output.code.contains("true"))
  }
}

@Test func rejectsPluginsAndNonObjectOptions() {
  #expect(throws: NextSWC.Failure.self) {
    try NextSWC.transform(source: "export {};", optionsJSON: Data("[]".utf8))
  }
  #expect(throws: NextSWC.Failure.self) {
    try NextSWC.transform(source: "export {};", optionsJSON: Data(#"{"jsc":{"experimental":{"plugins":[["unknown",{}]]}}}"#.utf8))
  }
}

@Test func cBoundaryHandlesMalformedInput() throws {
  let pointer = try #require(next_swc_transform(nil, 0, nil, 0))
  defer { next_swc_free(pointer) }
  #expect(String(cString: pointer).contains("null request"))
  let invalid = Data([0xff, 0x00, 0x7b])
  let error = invalid.withUnsafeBytes { next_swc_transform($0.bindMemory(to: UInt8.self).baseAddress, $0.count, $0.bindMemory(to: UInt8.self).baseAddress, $0.count) }
  let result = try #require(error)
  defer { next_swc_free(result) }
  #expect(String(cString: result).contains("error"))
}
