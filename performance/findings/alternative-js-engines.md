# Replacing WKWebView or emulating Linux

- ID: `alternative-js-engines`
- Tags: architecture, wasm, javascript, ios
- Status: **rejected**
- Evidence scope: historical feasibility assessment; no runtime A/B
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [README.md](../../README.md); [Sources/WebRuntime](../../Sources/WebRuntime)
- Related: [native-swc](native-swc.md)

## Current conclusion

The project retained JS in WKWebView, compiler kernels in WASM and native file services. Prior slowdown estimates were not measurements.

## Hypothesis

Another JS engine, a full Node WASM port or emulated OS might simplify Node compatibility.

## Evidence

Timeline 2026-10-04 21:09 and 22:53, 2026-10-05 02:12: V8/libuv/OS integration and iOS JIT constraints drove rejection. The 5–100× estimate for alternatives is speculative. These notes do not establish current platform policy or every alternative engine’s performance.

- [TIMELINE.md: 2026-10-04](../../TIMELINE.md#2026-10-04)
- [TIMELINE.md: 2026-10-05](../../TIMELINE.md#2026-10-05)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Keep the existing architecture unless a concrete feasible alternative is demonstrated.

## Revisit when

A supported platform capability or measured alternative changes the constraints.

## Next experiment

Verify current platform rules and run a representative isolated feasibility prototype before proposing a rewrite.
