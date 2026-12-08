# Batching previously fetched packages

- ID: `warm-package-batch`
- Tags: filesystem, transport, cache
- Status: **shipped**
- Evidence scope: historical rollout and desktop app A/B
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/cached.js](../../packages/node/src/cached.js); [packages/node/app/worker.js](../../packages/node/app/worker.js)
- Related: [opfs-package-cache](opfs-package-cache.md), [whole-package-tree](whole-package-tree.md)

## Current conclusion

Prefetching prior package requests can reduce bridge calls, but must wait for and skip data already in the persistent store.

## Hypothesis

One bounded request can replace many repeated package/listing fetches on restart.

## Evidence

2277284 / 0.1.25 shipped without a clean phone A/B. Earlier batch fetched 54.9 MB in 4.1 s before OPFS opened. Round 2 skipped store hits: store reads 256 → 184 ms; Chromium reopen 6.05/6.03 → 5.93/5.65 s.

- [TIMELINE.md: 2026-10-05](../../TIMELINE.md#2026-10-05)
- [benchmarks/LOG.md: 2026-10-05 — Round 2 of the line-by-line review, on Chromium and WebKit: **a Mac reopen 6.50 → ~5.8 s**](../../benchmarks/LOG.md#2026-10-05--round-2-of-the-line-by-line-review-on-chromium-and-webkit-a-mac-reopen-650--58-s)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Retain bounded batching and store-first ordering; no standalone phone speedup claim for the initial release.

## Revisit when

Profiles show duplicate prefetch, low reuse, or oversized batches.

## Next experiment

Record batch bytes, hit rates and fetch ordering; compare against on-demand reads for the same graph.
