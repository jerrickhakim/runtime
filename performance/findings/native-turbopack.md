# Turbopack as native code instead of webpack in the runtime

- ID: `native-turbopack`
- Tags: turbopack, webpack, native, compilation, first-open
- Status: **proposed**
- Evidence scope: native Node on the Mac only (webpack against Turbopack, next-app cold, 3+3); no feasibility build for iOS, no phone measurement
- Last checked: 2026-10-09 at `68f75db` (exploratory probe; the runtime wasn't involved)
- Implementation or relevant code: none. The runtime runs `next dev --webpack` because Turbopack has no WASM build; native code can be reached from the web view as [native-swc](native-swc.md) does
- Related: [native-swc](native-swc.md), [webpack-filesystem-cache](webpack-filesystem-cache.md), [shared-swc-cache](shared-swc-cache.md)

## Current conclusion

Not worth building for speed alone yet: even fully native on the Mac, Turbopack opened next-app about 2.7× faster than
webpack, which would leave a phone first open several seconds long, far from a 10× goal. Revisit if the phone's
webpack compile turns out much worse relative to native than the Mac's, or for a bigger project where the gap grows.

## Hypothesis

The first open's longest stage is webpack's compile of the first page (5.1 s of ~11.2 s on the iPad Pro 11" 2018,
next-app, 0.1.64), single-threaded in the runtime's worker. Turbopack (Rust, multi-threaded, incremental) run natively
in the app, reading the project's real files, would take that compile off the JS thread. Worth a port only if the
compile is several times faster natively; the port itself (Next's napi binding surface, tokio, file watching, an iOS
build) is large.

## Evidence

2026-10-09, macOS on the M3 Pro, Node 22.19.0, Next 16.3.8, a copy of `apps/demo/examples/next-app` (its own
`@next/swc-darwin-arm64`), `.next` removed before each start, `next dev --webpack` and `--turbopack` alternated, 3
each, launch to `GET /` 200 polled every 50 ms: webpack 7.26 / 3.82 / 3.24 s (median 3.82; the first likely paid cold
OS caches), Turbopack 1.54 / 1.41 / 1.43 s (median 1.43); Next's own first-page compile 3.5 / 2.6 / 2.1 s against
0.87 / 0.93 / 0.93 s. Another session's earlier native webpack cold start was 2.79 s (median of 3).

- [benchmarks/LOG.md: 2026-10-09 — Turbopack against webpack in native Node](../../benchmarks/LOG.md#2026-10-09--turbopack-against-webpack-in-native-node-27-faster-not-10)

Unknown: whether Turbopack builds for `aarch64-apple-ios`, its size and memory there, and how its ratio to the
runtime's webpack looks on a phone, where webpack runs in JavaScriptCore on one thread.

## Decision

Proposed; not started.

## Revisit when

A goal needs the first open's compile cut by more than reopen caching can, or a phone measurement shows the runtime's
webpack far slower relative to native Turbopack than on the Mac.

## Next experiment

Feasibility only: `cargo build` of Next's napi bindings (Turbopack included) for `aarch64-apple-ios`, and its linked
size. Then native Turbopack's next-app compile time on the device, against the runtime's webpack stage.
