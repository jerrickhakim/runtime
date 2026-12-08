# Custom SWC toolchain and wasm opt

- ID: `swc-wasm-opt`
- Tags: swc, wasm, compiler
- Status: **rejected**
- Evidence scope: desktop microbench and output equivalence; phone skipped
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/app/swc-pool.js](../../packages/node/app/swc-pool.js)
- Related: [swc-threads](swc-threads.md), [native-swc](native-swc.md)

## Current conclusion

Custom optimized WASM was smaller, not faster; the published compiler remained the best measured choice.

## Hypothesis

A custom Rust build or wasm-opt pass might reduce compilation/execution cost.

## Evidence

fc86ae5+wt, experiment/swc-wasm-opt, Chromium 151 / WebKit 26.5: 31.6 MB → 23.5–24.4 MB; Chromium within ~1%, WebKit 4–5% slower after wasm-opt. Published WebKit large single-worker warm 112.2 ms vs custom 126.4 and optimized 131.2–132.3 ms. All 17,280 outputs per engine matched. iOS skipped.

- [benchmarks/LOG.md: 2026-10-06 — SWC built with another toolchain or `wasm-opt`: **nothing faster than the published build**; `wasm-opt` only makes it smaller](../../benchmarks/LOG.md#2026-10-06--swc-built-with-another-toolchain-or-wasm-opt-nothing-faster-than-the-published-build-wasm-opt-only-makes-it-smaller)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Dropped; retain @next/swc-wasm-nodejs.

## Revisit when

A toolchain change shows an execution/startup benefit large enough to justify maintaining a custom build.

## Next experiment

Use the recorded branch commands and the same published-version fixtures; separate binary size from execution and load time.
