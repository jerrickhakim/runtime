# Replacing pako with fflate

- ID: `fflate`
- Tags: compression, webkit
- Status: **rejected**
- Evidence scope: desktop microbench
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/zlib.js](../../packages/node/src/zlib.js)
- Related: [wasm-zlib](wasm-zlib.md), [native-zlib-streams](native-zlib-streams.md)

## Current conclusion

The historical replacement regressed WebKit decompression despite Chromium wins.

## Hypothesis

A smaller/faster JS compression library might lower CPU for fallback paths.

## Evidence

Historical 0.1.32 evaluation: fflate 1.4–2× faster in Chromium, but 2.3–2.8× slower decompressing in WebKit. No phone application benefit established.

- [TIMELINE.md: 2026-10-05](../../TIMELINE.md#2026-10-05)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Dropped; pako remains the JS fallback.

## Revisit when

A new version or workload changes the measured WebKit decompression result.

## Next experiment

Reproduce with real JS, incompressible data and required options in both engines before integrating.
