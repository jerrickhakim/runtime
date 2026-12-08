// swift-tools-version: 6.2
import PackageDescription

// Native builds of the compilers the Node runtime otherwise runs as WebAssembly, for an app that opts in: its own
// package, apart from the root one, so nothing that links WebRuntime links these (README.md). SWC first.
let package = Package(
  name: "NativeTools",
  platforms: [.macOS(.v26), .iOS(.v26)],
  products: [.library(name: "NativeTools", targets: ["NativeTools"])],
  dependencies: [.package(path: "../experiments/next-swc")],
  targets: [
    .target(name: "NativeTools", dependencies: [.product(name: "NextSWC", package: "next-swc")]),
    .testTarget(name: "NativeToolsTests", dependencies: ["NativeTools"]),
  ]
)
