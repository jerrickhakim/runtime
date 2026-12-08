// swift-tools-version: 6.2
import PackageDescription

let package = Package(
  name: "NextSWC",
  platforms: [.macOS(.v26), .iOS(.v26)],
  products: [
    .library(name: "NextSWC", targets: ["NextSWC"]),
    .executable(name: "next-swc-probe", targets: ["NextSWCProbe"]),
  ],
  targets: [
    .binaryTarget(name: "CNextSWC", path: "Artifacts/CNextSWC.xcframework"),
    .target(name: "NextSWC", dependencies: ["CNextSWC"], linkerSettings: [
      .linkedLibrary("c++"), .linkedLibrary("iconv"), .linkedFramework("CoreFoundation"),
    ]),
    .executableTarget(name: "NextSWCProbe", dependencies: ["NextSWC"]),
    .testTarget(name: "NextSWCTests", dependencies: ["NextSWC", "CNextSWC"], resources: [.copy("Fixtures")]),
  ]
)
