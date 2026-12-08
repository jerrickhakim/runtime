# Persisting SWC transform results

- ID: `swc-transform-cache`
- Tags: swc, compilation, cache, reopen
- Status: **shipped**
- Evidence scope: desktop and iPhone application A/B
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/app/swc-pool.js](../../packages/node/app/swc-pool.js); [packages/node/app/worker.js](../../packages/node/app/worker.js)
- Related: [opfs-invalidation](opfs-invalidation.md), [webpack-filesystem-cache](webpack-filesystem-cache.md), [sucrase-rewrite-cache](sucrase-rewrite-cache.md)

## Current conclusion

Persisted transforms improved repeat starts on WebKit and iPhone; cold starts were unchanged in the measured workload.

## Hypothesis

Reuse transforms keyed by source, options and compiler version across runtime starts.

## Evidence

7170c90 / 0.1.37, 14 Pro / iOS 26.6 / Lab, alternating 2+2: restart median 8.17 → 7.00 s; 658 hits in 45–76 ms, no transforms. Cold 22.0–22.7 s both sides. Store grew 180.4 → 193.7 MB. Desktop 5+5: next-app WebKit restart 4.04 → 3.15 s, Chromium 2.76 → 2.95 s within spread.

- [benchmarks/LOG.md: 2026-10-06 — The SWC transform cache on the iPhone 14 Pro: **large-next-app restarts 8.2 → 7.0 s**, cold unchanged](../../benchmarks/LOG.md#2026-10-06--the-swc-transform-cache-on-the-iphone-14-pro-large-next-app-restarts-82--70-s-cold-unchanged)
- [benchmarks/LOG.md: 2026-10-06 — SWC transforms kept across starts: **next-app restarts 0.9 s faster in WebKit, no change in Chrome**](../../benchmarks/LOG.md#2026-10-06--swc-transforms-kept-across-starts-next-app-restarts-09-s-faster-in-webkit-no-change-in-chrome)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped in 0.1.37; SWC_CACHE=true in current source.

## Revisit when

Compiler version/options, cache size or invalidation changes.

## Next experiment

Verify hit rate and correct invalidation before attributing a reopen regression to compilation.
