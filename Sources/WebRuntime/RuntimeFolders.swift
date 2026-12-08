import Foundation

/// The runtimes this package ships (`bun run ship` writes them): each folder has a `version` file, a hash of
/// its contents, that the routes put in their URLs.
public enum RuntimeFolders {
  /// The Node runtime that runs `next dev` in a site's web view.
  public static let node = Bundle.module.url(forResource: "Runtime/node", withExtension: nil)!
}
