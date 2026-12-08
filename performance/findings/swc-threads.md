# SWC compiled with WASM threads

- ID: `swc-threads`
- Tags: swc, wasm, workers, memory
- Status: **rejected**
- Evidence scope: desktop and phone isolated batch comparisons
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/app/swc-pool.js](../../packages/node/app/swc-pool.js)
- Related: [swc-worker-count](swc-worker-count.md), [swc-wasm-opt](swc-wasm-opt.md), [native-swc](native-swc.md)

## Current conclusion

The threaded build was slower and used more memory than the published compiler in independent workers.

## Hypothesis

Shared WASM state and parallel transforms might reduce worker/module duplication.

## Evidence

Branch experiment/wasm-threads-swc at fc86ae5: 96/96 outputs identical. Large batch four workers: threaded 62 vs 35 ms Chromium, 85 vs 33 ms WebKit; phone best threaded 88 vs 81 ms for two ordinary workers. Recorded memories 40–60 MB vs 16 MB; allocator contention required per-thread heaps.

- [benchmarks/LOG.md: 2026-10-05 — SWC as Wasm threads: slower than the worker pool (branch `experiment/wasm-threads-swc`)](../../benchmarks/LOG.md#2026-10-05--swc-as-wasm-threads-slower-than-the-worker-pool-branch-experimentwasm-threads-swc)
- [TIMELINE.md: swc-startup](../../TIMELINE.md#swc-startup)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Not merged; retain the published SWC worker pool.

## Revisit when

A materially different allocator/task model or compiler build changes the bottleneck.

## Next experiment

Recover the experiment branch and reproduce output equivalence and full-batch time/memory before integration.
