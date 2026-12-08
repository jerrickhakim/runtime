# Handwritten JavaScript hashes

- ID: `javascript-hashes`
- Tags: crypto, cpu
- Status: **shipped**
- Evidence scope: desktop API microbench; SHA256 rejected
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/crypto.js](../../packages/node/src/crypto.js); [benchmarks/micro/handroll/hashes.js](../../benchmarks/micro/handroll/hashes.js)
- Related: [wasm-sha256](wasm-sha256.md)

## Current conclusion

MD5 and SHA-1 improved in the historical tests; the handwritten SHA-256 did not beat noble.

## Hypothesis

Specialized JS hashing can reduce per-call overhead without a WASM boundary.

## Evidence

0.1.32: MD5 1 KB 12.0 → 3.0 µs Chromium / 11.8 → 4.2 WebKit; SHA-1 64 KB 314 → 210 / 275 → 185 µs. SHA-256 no faster. Historical large-next-app cold hashing was about 20 ms, so no seconds-level app gain follows.

- [TIMELINE.md: 2026-10-05](../../TIMELINE.md#2026-10-05)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

Startup share, 2026-10-09 (benchmarks/LOG.md, "How much a start hashes"): a next-app start makes 8 sha1 digests
through `createHash` (1.8 ms in all); nest and express none. Webpack's module hashes don't go through `crypto`.

## Decision

Keep shipped MD5/SHA-1. Retain noble SHA-256; the separate Rust trial remains disabled.

## Revisit when

Hashing becomes a measured application hotspot or an algorithm/engine changes.

## Next experiment

Collect algorithms, update sizes and total bytes from the workload before selecting a new kernel.
