import CNextSWC
import Foundation

/// Next 16.3.8's transform pipeline. Each call owns its compiler state and can run on a background task.
public enum NextSWC {
  public static let version = "16.3.8"

  public struct Output: Sendable {
    public let code: String
    public let map: String?
    /// Complete SWC result, including Next-specific metadata, for a future runtime bridge.
    public let json: Data
  }

  public struct Failure: Error, Sendable, CustomStringConvertible {
    public let description: String
  }

  private struct Response: Decodable {
    let code: String?
    let map: String?
    let error: String?
  }

  /// Synchronous CPU work; callers choose the executor. Configuration is supplied as JSON.
  public static func transform(source: String, optionsJSON: Data) throws -> Output {
    let source = Data(source.utf8)
    let pointer = source.withUnsafeBytes { bytes in
      optionsJSON.withUnsafeBytes { options in
        next_swc_transform(bytes.bindMemory(to: UInt8.self).baseAddress, bytes.count,
          options.bindMemory(to: UInt8.self).baseAddress, options.count)
      }
    }
    guard let pointer else { throw Failure(description: "compiler returned no response") }
    defer { next_swc_free(pointer) }
    let data = Data(bytes: pointer, count: strlen(pointer))
    let response = try JSONDecoder().decode(Response.self, from: data)
    if let error = response.error { throw Failure(description: error) }
    guard let code = response.code else { throw Failure(description: "compiler returned no code") }
    return Output(code: code, map: response.map, json: data)
  }
}
