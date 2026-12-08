import Foundation

/// A package version as npm reads it: `1.2.3`, optionally `-beta.1`; build metadata (`+abc`) is dropped.
struct NodeVersion: Comparable, CustomStringConvertible {
  let major: Int
  let minor: Int
  let patch: Int
  let prerelease: [String]

  init(_ major: Int, _ minor: Int, _ patch: Int, prerelease: [String] = []) {
    self.major = major
    self.minor = minor
    self.patch = patch
    self.prerelease = prerelease
  }

  init?(_ text: String) {
    var text = text.trimmingCharacters(in: .whitespaces)
    if text.hasPrefix("v") || text.hasPrefix("=") { text.removeFirst() }
    text = String(text.split(separator: "+", maxSplits: 1, omittingEmptySubsequences: false).first ?? "")
    let parts = text.split(separator: "-", maxSplits: 1)
    let numbers = parts.first.map { $0.split(separator: ".", omittingEmptySubsequences: false).map { Int($0) } } ?? []
    guard numbers.count == 3, let major = numbers[0], let minor = numbers[1], let patch = numbers[2] else { return nil }
    self.init(major, minor, patch, prerelease: parts.count == 2 ? parts[1].split(separator: ".").map(String.init) : [])
  }

  var description: String {
    "\(major).\(minor).\(patch)" + (prerelease.isEmpty ? "" : "-" + prerelease.joined(separator: "."))
  }

  static func < (a: NodeVersion, b: NodeVersion) -> Bool {
    if (a.major, a.minor, a.patch) != (b.major, b.minor, b.patch) {
      return (a.major, a.minor, a.patch) < (b.major, b.minor, b.patch)
    }
    // A release sorts after its prereleases; identifiers compare as numbers when both are numbers.
    if a.prerelease.isEmpty || b.prerelease.isEmpty { return !a.prerelease.isEmpty && b.prerelease.isEmpty }
    for (x, y) in zip(a.prerelease, b.prerelease) where x != y {
      switch (Int(x), Int(y)) {
      case let (x?, y?): return x < y
      case (.some, nil): return true
      case (nil, .some): return false
      case (nil, nil): return x < y
      }
    }
    return a.prerelease.count < b.prerelease.count
  }
}

/// A version range as npm reads it: `^1.2.0`, `~1.2`, `>=1 <3`, `1.x`, `1.0.0 - 2.0.0`, `*`, joined by `||`.
struct NodeRange {
  private struct Comparator {
    enum Operation { case less, lessOrEqual, greater, greaterOrEqual, equal }
    let operation: Operation
    let version: NodeVersion

    func test(_ version: NodeVersion) -> Bool {
      switch operation {
      case .less: version < self.version
      case .lessOrEqual: version <= self.version
      case .greater: version > self.version
      case .greaterOrEqual: version >= self.version
      case .equal: version == self.version
      }
    }
  }

  /// Each set's comparators, and the versions it names with a prerelease: a prerelease satisfies a set only when
  /// the set names one on the same major.minor.patch, as npm decides.
  private let sets: [(comparators: [Comparator], prereleases: [NodeVersion])]

  init?(_ text: String) {
    var sets: [(comparators: [Comparator], prereleases: [NodeVersion])] = []
    for part in text.components(separatedBy: "||") {
      guard let set = Self.parseSet(part.trimmingCharacters(in: .whitespaces)) else { return nil }
      sets.append(set)
    }
    self.sets = sets
  }

  func satisfies(_ version: NodeVersion) -> Bool {
    sets.contains { set in
      guard set.comparators.allSatisfy({ $0.test(version) }) else { return false }
      if version.prerelease.isEmpty { return true }
      return set.prereleases.contains { ($0.major, $0.minor, $0.patch) == (version.major, version.minor, version.patch) }
    }
  }

  /// A version with missing or wildcard parts: `1`, `1.2`, `1.x`, `*`.
  private struct Partial {
    let parts: [Int]
    let prerelease: [String]

    init?(_ text: String) {
      var text = text
      if text.hasPrefix("v") { text.removeFirst() }
      text = String(text.split(separator: "+", maxSplits: 1, omittingEmptySubsequences: false).first ?? "")
      let pieces = text.split(separator: "-", maxSplits: 1)
      var parts: [Int] = []
      for piece in (pieces.first ?? "").split(separator: ".") {
        if ["x", "X", "*"].contains(piece) { break }
        guard let number = Int(piece) else { return nil }
        parts.append(number)
      }
      guard parts.count <= 3 else { return nil }
      self.parts = parts
      prerelease = parts.count == 3 && pieces.count == 2 ? pieces[1].split(separator: ".").map(String.init) : []
    }

    var floor: NodeVersion {
      NodeVersion(parts.count > 0 ? parts[0] : 0, parts.count > 1 ? parts[1] : 0, parts.count > 2 ? parts[2] : 0,
        prerelease: prerelease)
    }

    /// The first version past every version this one stands for: `1` → `2.0.0-0`, `1.2` → `1.3.0-0`.
    var ceiling: NodeVersion? {
      switch parts.count {
      case 1: NodeVersion(parts[0] + 1, 0, 0, prerelease: ["0"])
      case 2: NodeVersion(parts[0], parts[1] + 1, 0, prerelease: ["0"])
      default: nil
      }
    }
  }

  private static func parseSet(_ text: String) -> (comparators: [Comparator], prereleases: [NodeVersion])? {
    if text.isEmpty || text == "*" || text == "x" || text == "X" || text == "latest" { return ([], []) }
    let hyphen = text.components(separatedBy: " - ")
    if hyphen.count == 2 {
      guard let low = Partial(hyphen[0].trimmingCharacters(in: .whitespaces)),
        let high = Partial(hyphen[1].trimmingCharacters(in: .whitespaces)) else { return nil }
      let upper = high.ceiling.map { Comparator(operation: .less, version: $0) }
        ?? Comparator(operation: high.parts.isEmpty ? .greaterOrEqual : .lessOrEqual, version: high.floor)
      return ([Comparator(operation: .greaterOrEqual, version: low.floor), upper], [low.floor, high.floor].filter { !$0.prerelease.isEmpty })
    }
    // An operator may stand apart from its version (`>= 1.2`): join them back.
    var tokens: [String] = []
    for token in text.split(separator: " ").map(String.init) {
      if let last = tokens.last, ["<", "<=", ">", ">=", "=", "^", "~", "~>"].contains(last) {
        tokens[tokens.count - 1] = last + token
      } else {
        tokens.append(token)
      }
    }
    var comparators: [Comparator] = []
    var prereleases: [NodeVersion] = []
    for token in tokens {
      let operation = ["~>", ">=", "<=", ">", "<", "=", "^", "~"].first { token.hasPrefix($0) } ?? ""
      guard let partial = Partial(String(token.dropFirst(operation.count))) else { return nil }
      if !partial.prerelease.isEmpty { prereleases.append(partial.floor) }
      guard let expanded = expand(operation, partial) else { return nil }
      comparators += expanded
    }
    return (comparators, prereleases)
  }

  private static func expand(_ operation: String, _ partial: Partial) -> [Comparator]? {
    let floor = partial.floor
    let parts = partial.parts
    switch operation {
    case "^":
      guard !parts.isEmpty else { return [] }
      let ceiling: NodeVersion
      if parts[0] > 0 || parts.count == 1 {
        ceiling = NodeVersion(parts[0] + 1, 0, 0, prerelease: ["0"])
      } else if parts.count == 2 || parts[1] > 0 {
        ceiling = NodeVersion(0, parts[1] + 1, 0, prerelease: ["0"])
      } else {
        ceiling = NodeVersion(0, 0, parts[2] + 1, prerelease: ["0"])
      }
      return [Comparator(operation: .greaterOrEqual, version: floor), Comparator(operation: .less, version: ceiling)]
    case "~", "~>":
      guard !parts.isEmpty else { return [] }
      let ceiling = parts.count == 1 ? NodeVersion(parts[0] + 1, 0, 0, prerelease: ["0"]) : NodeVersion(parts[0], parts[1] + 1, 0, prerelease: ["0"])
      return [Comparator(operation: .greaterOrEqual, version: floor), Comparator(operation: .less, version: ceiling)]
    case ">":
      guard !parts.isEmpty else { return [Comparator(operation: .less, version: NodeVersion(0, 0, 0, prerelease: ["0"]))] }
      if let ceiling = partial.ceiling { return [Comparator(operation: .greaterOrEqual, version: ceiling)] }
      return [Comparator(operation: .greater, version: floor)]
    case ">=":
      return [Comparator(operation: .greaterOrEqual, version: floor)]
    case "<":
      return [Comparator(operation: .less, version: parts.count < 3 ? NodeVersion(floor.major, floor.minor, floor.patch, prerelease: ["0"]) : floor)]
    case "<=":
      if parts.isEmpty { return [] }
      if let ceiling = partial.ceiling { return [Comparator(operation: .less, version: ceiling)] }
      return [Comparator(operation: .lessOrEqual, version: floor)]
    default:
      if parts.isEmpty { return [] }
      if let ceiling = partial.ceiling {
        return [Comparator(operation: .greaterOrEqual, version: floor), Comparator(operation: .less, version: ceiling)]
      }
      return [Comparator(operation: .equal, version: floor)]
    }
  }
}
