# Rust WASM SHA256

- ID: `wasm-sha256`
- Tags: crypto, wasm, startup, webkit
- Status: **disabled**
- Evidence scope: desktop and phone microbench; whole-app WebKit regression
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/crypto.js](../../packages/node/src/crypto.js); [packages/node/app/sha256.wasm](../../packages/node/app/sha256.wasm)
- Related: [javascript-hashes](javascript-hashes.md), [wasm-zlib](wasm-zlib.md)

## Current conclusion

Faster individual hashes did not justify a severe module-loading regression. RUST_SHA256 is false in current source.

## Hypothesis

RustCrypto SHA-256 should reduce hashing CPU after accounting for copies and initialization.

## Evidence

Isolated hashes 1.3–2× faster (14 Pro ~1.3×); historical large-next-app hashing ~20 ms cold. Whole-app loading mid-start stalled WebKit about 12 s, even when the module was not called; next-app ~4.4 → 16 s, real Safari +24–34 s. Hiding sha256.wasm removed the slowdown. The engine-side cause remains unknown.

- [TIMELINE.md: wasm-sha256](../../TIMELINE.md#wasm-sha256)
- [benchmarks/LOG.md: 2026-10-05 — `RUST_SHA256` off: **next-app in WebKit back to 7.9 s**, and real Safari shows the same freeze](../../benchmarks/LOG.md#2026-10-05--rust_sha256-off-next-app-in-webkit-back-to-79-s-and-real-safari-shows-the-same-freeze)
- [benchmarks/LOG.md: 2026-10-05 — Every example in Chrome and WebKit with the Rust modules on: **next-app in WebKit 3.5× slower, from `sha256.wasm`**](../../benchmarks/LOG.md#2026-10-05--every-example-in-chrome-and-webkit-with-the-rust-modules-on-next-app-in-webkit-35-slower-from-sha256wasm)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Disabled in 0.1.34; retain JS SHA-256.

## Revisit when

The loading stall has a reproducible explanation/fix or a tested loading strategy avoids it.

## Next experiment

Isolate module compilation/loading in a whole WebKit app before another hash-kernel optimization; preserve the module-hidden control.
