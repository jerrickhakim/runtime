# Compression through browser streams

- ID: `native-zlib-streams`
- Tags: compression, streams, cpu
- Status: **shipped**
- Evidence scope: desktop microbench
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/zlib.js](../../packages/node/src/zlib.js)
- Related: [wasm-zlib](wasm-zlib.md), [fflate](fflate.md)

## Current conclusion

Native compression streams improved asynchronous compression workloads in the historical tests.

## Hypothesis

Use native stream implementations where their format and option semantics match Node.

## Evidence

0.1.32, Chromium / WebKit: createGzip 1 MB 38 → 14 / 26 → 14 ms; createGunzip 7.5 → 1.5 / 6 → 1 ms. These results concern streams, not synchronous zlib or whole Next loads.

- [TIMELINE.md: 2026-10-05](../../TIMELINE.md#2026-10-05)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped; preserve fallbacks for unsupported options and behavior.

## Revisit when

A compression-heavy application or browser change exposes remaining stream costs.

## Next experiment

Check output, backpressure, cancellation, errors and option handling before a real streaming workload A/B.
