// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "Runtime",
  platforms: [.macOS(.v26), .iOS(.v26)],
  products: [
    .library(name: "NodeFS", targets: ["NodeFS"]),
    .library(name: "WebRuntime", targets: ["WebRuntime"]),
    .executable(name: "nodefs-serve", targets: ["nodefs-serve"]),
  ],
  targets: [
    .target(name: "NodeFS"),
    // Serves NodeFS's routes over loopback HTTP, for the browser tests and the demo site.
    .executableTarget(name: "nodefs-serve", dependencies: ["NodeFS"], swiftSettings: [.swiftLanguageMode(.v5)]),
    // The Node runtime and the Vite bundler as an app ships them (`bun run ship` writes Runtime/), and the Swift
    // that serves them to a site's web view.
    .target(name: "WebRuntime", dependencies: ["NodeFS"], resources: [.copy("Runtime")]),
    .testTarget(name: "NodeFSTests", dependencies: ["NodeFS"]),
    .testTarget(name: "WebRuntimeTests", dependencies: ["WebRuntime", "NodeFS"]),
  ]
)
