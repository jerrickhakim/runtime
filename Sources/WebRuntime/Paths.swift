import Foundation

/// Whether `path` is `root` or below it.
func pathWithin(_ root: URL, _ path: URL) -> Bool {
  path.path == root.path || path.path.hasPrefix(root.path == "/" ? "/" : root.path + "/")
}
