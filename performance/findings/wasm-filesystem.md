# Rust WASM package filesystem

- ID: `wasm-filesystem`
- Tags: filesystem, wasm, transport
- Status: **rejected**
- Evidence scope: desktop replay and microbench
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/files.js](../../packages/node/src/files.js); [packages/node/src/memory.js](../../packages/node/src/memory.js)
- Related: [filesystem-resolution](filesystem-resolution.md), [shared-files](shared-files.md)

## Current conclusion

A minimal JS filesystem beat the Rust design; crossing into WASM was not justified for this workload.

## Hypothesis

A compiled read-only package index might reduce lookup and listing costs.

## Evidence

Chromium 151 / WebKit 26.5, Next read replay 315 files / 1.91 MB: populate+read JS 0.831 / 1.031 ms, Rust 1.044 / 2.500 ms. Fresh-worker JS 1.45 / 1.50 ms, Rust 2.25 / 2.00 ms, runtime 5.0 / 6.0 ms. iOS skipped. Both minimal designs suggest directory-list representation deserves study.

- [TIMELINE.md: wasm-fs](../../TIMELINE.md#wasm-fs)
- [benchmarks/LOG.md: 2026-10-05T21:56:56.832Z — Isolated Rust/Wasm package filesystem](../../benchmarks/LOG.md#2026-10-05t215656832z--isolated-rustwasm-package-filesystem)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Rejected. Do not infer that the existing JS runtime has no room to improve.

## Revisit when

Data already lives in WASM or a different access pattern changes boundary costs.

## Next experiment

First test precomputed child-name lists in JS against a realistic replay with invalidation.
