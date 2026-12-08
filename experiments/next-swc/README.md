# NextSWC — native compiler experiment

Swift calls Next 16.3.8's Rust `next-custom-transforms` through a C ABI. The package is independent of webpack; RepoGo's Debug app optionally calls it through a local HTTP bridge. The Clip does not link it. It produces JavaScript; it does not execute it or replace a Next server.

## Build and test

Requires Apple Silicon, Xcode (iOS 26 SDK or newer), rustup, Node 22 and Python 3.

```sh
rustup toolchain install nightly-2026-07-29 --profile minimal --target aarch64-apple-ios
bash Scripts/build.sh all
swift test -c release
xcodebuild -scheme NextSWC -destination 'generic/platform=iOS' -configuration Release -derivedDataPath .build/ios-package CODE_SIGNING_ALLOWED=NO build
npm install --prefix .build/reference --ignore-scripts --no-package-lock --no-audit --no-fund @next/swc-wasm-nodejs@16.3.8
python3 Scripts/compare.py
bash Scripts/size.sh
```

`build.sh mac` produces only the macOS artifact for faster local work. `all` includes the physical iPhone slice. Artifacts and build output are ignored; Cargo.lock is checked in. The first Cargo build downloads Next's git repository and a sizeable compiler dependency graph. No simulator is needed.

### The build's tuning (2026-10-09)

The release build links with full LTO and one codegen unit, uses mimalloc as its allocator, and serializes each result
once. On this Mac it compiles a 305-file corpus of next-app's files about 17% faster than the untuned build (84 against
102 ms), and on the iPad about 20% faster per call (1.2 against 1.5 ms); the linked iOS probe adds 26.33 MiB instead of
37.31 MiB. To compare builds: `python3 Scripts/corpus.py <next-app> corpus.jsonl`, build each variant and copy its
`.build/release/next-swc-probe` aside, then `python3 Scripts/builds.py corpus.jsonl <probe> <probe>…` (it checks that
every output matches the first build's). Results: `benchmarks/LOG.md` (`native-swc`).

## API

```swift
let output = try NextSWC.transform(
  source: "export const value: number = 42;",
  optionsJSON: Data(#"{"filename":"/project/value.ts","jsc":{"parser":{"syntax":"typescript"},"target":"es2022"}}"#.utf8)
)
```

`output.code` and `output.map` expose the common fields. `output.json` retains the entire Rust result for the runtime bridge. Calls are synchronous CPU work and may run concurrently on background tasks; each creates independent compiler state. The C API borrows source/options bytes and returns allocated JSON, released by `next_swc_free`.

Next is pinned to commit `b0fad0d45eb4c4430fda5eeeb442e8a5af08a5f6` (v16.3.8), SWC core 73.0.0, and a locked dependency graph. The transform sequence follows Next's WASM binding. Compiler configuration file discovery is disabled; options must be supplied by the caller. Arbitrary SWC plugins are rejected. This is a transform API only: parse/minify/Turbopack/native Node addons are not exposed. It is not a sandbox: an app bridge must constrain any options that trigger filesystem access and preserve project isolation.

## Verification scope

Fixtures cover TypeScript, TSX/source maps, client-component proxies, server actions, dynamic imports, next/font, styled-jsx and Pages static props; two invalid inputs must fail. Swift compares successful results with checked-in outputs from the matching published WASM compiler, and tests concurrency, invalid FFI input, plugin rejection and recovery after errors. The comparison script also checks a generated 40 KB TSX module and saves `.build/comparison.json`.

Benchmarks run on macOS: native timings include Swift/C handling, while WASM runs in Node. They are not iPhone/WebKit results or measurements of complete Next startup. The app bridge adds transport costs, which are logged separately from native handling. Passing fixtures does not establish compatibility with all Next options or versions.

## Upstream

Next.js and SWC are MIT-licensed. See `THIRD_PARTY_NOTICES.md`. Native dependencies are pinned in `Native/Cargo.lock`; review their licenses before distributing the artifact.

Measured results and limits: [2026-10-03 results](Bench/2026-10-03-results.md).

## Not in the app

Apps don't link this package by default: Next on the iPhone uses SWC's WebAssembly build (`packages/node/app/swc-pool.js`). Runtime Lab links it through `NativeTools` as an opt-in switch (`--native-swc`). The package stays a tested native transform; run the checks above to build and test it.
