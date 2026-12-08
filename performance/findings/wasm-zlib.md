# Rust WASM zlib

- ID: `wasm-zlib`
- Tags: compression, wasm, cpu
- Status: **shipped**
- Evidence scope: desktop microbench and dedicated application validation
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/zlib.js](../../packages/node/src/zlib.js); [packages/node/zlib-rs](../../packages/node/zlib-rs); [packages/node/app/zlib-rs.wasm](../../packages/node/app/zlib-rs.wasm)
- Related: [benchmark-validity](benchmark-validity.md), [wasm-sha256](wasm-sha256.md), [native-zlib-streams](native-zlib-streams.md), [fflate](fflate.md)

## Current conclusion

Rust zlib is enabled with a pako fallback. Confirm the WASM path actually loads before using API benchmark numbers.

## Hypothesis

Compiled compression kernels can reduce compute enough to offset copies and module startup.

## Evidence

Isolated 1 MB real-JS gzip: 2.66× Chromium / 1.95× WebKit, output +0.33%; gunzip 3.93× / 3.27×. Random raw inflate regressed (0.88× / 0.57×). Dedicated zlib-next app, 29aa275+wt, Chromium 151 / WebKit 26.5, 4+4 alternating: no module-load freeze; timings had spread and failures on baseline too. iOS skipped for that app trial.

- [TIMELINE.md: wasm-zlib](../../TIMELINE.md#wasm-zlib)
- [benchmarks/LOG.md: 2026-10-05 — Rust zlib in a whole app: **no freeze, nothing worse**; and the tab crashes aren't the direct store's](../../benchmarks/LOG.md#2026-10-05--rust-zlib-in-a-whole-app-no-freeze-nothing-worse-and-the-tab-crashes-arent-the-direct-stores)
- [benchmarks/LOG.md: 2026-10-08 — Probes for 2.5× on Buffer functions, and the microbench's zlib gap](../../benchmarks/LOG.md#2026-10-08--probes-for-25-on-buffer-functions-and-the-microbenchs-zlib-gap)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Enabled since 0.1.34; current RUST_ZLIB=true. Pako answers before readiness and for unsupported options.

## Revisit when

Workload mix, module startup, or fallback behavior changes.

## Next experiment

Fix/verify the API harness WASM serving, prove the active kernel with counters, then measure end-to-end compression use.
