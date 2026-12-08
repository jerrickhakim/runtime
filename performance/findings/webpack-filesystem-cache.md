# Webpack filesystem cache

- ID: `webpack-filesystem-cache`
- Tags: webpack, compilation, memory, reopen
- Status: **rejected**
- Evidence scope: desktop app tests and iPhone Lab failures
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/app/worker.js](../../packages/node/app/worker.js)
- Related: [swc-transform-cache](swc-transform-cache.md), [source-maps](source-maps.md), [rolldown-memory](rolldown-memory.md)

## Current conclusion

Keep webpack memory caching. The persistent-cache trial failed on the phone; memory pressure is a hypothesis rather than a proven cause.

## Hypothesis

Persisting the module graph could skip work remaining after SWC cache hits.

## Evidence

7170c90+wt, 14 Pro / iOS 26.6 / Lab, 4+4 alternating: filesystem 0/4 completed (three process deaths, one timeout); memory 3/4 completed, edits 1.66–1.73 s and restarts 6.9–7.1 s. Earlier Chromium tests also found filesystem cold +~1 s and edits 802 ms versus 117–156 ms with memory.

- [benchmarks/LOG.md: 2026-10-06 — Webpack's filesystem cache on the iPhone 14 Pro: **the page dies before the first page finishes**; memory stays](../../benchmarks/LOG.md#2026-10-06--webpacks-filesystem-cache-on-the-iphone-14-pro-the-page-dies-before-the-first-page-finishes-memory-stays)
- [TIMELINE.md: 2026-10-04](../../TIMELINE.md#2026-10-04)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Memory cache remains forced. Reject this implementation, not every possible smaller persistent cache.

## Revisit when

Termination diagnostics or a smaller serialization design supports a safe retry.

## Next experiment

First measure termination and serialization memory behavior; then trial bounded metadata/cache contents, preserving all failure outcomes.
