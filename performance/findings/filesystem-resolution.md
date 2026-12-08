# Filesystem resolution and package caches

- ID: `filesystem-resolution`
- Tags: filesystem, loader, cache, cpu
- Status: **shipped**
- Evidence scope: desktop microbench and app A/B; phone inconclusive
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/cached.js](../../packages/node/src/cached.js); [packages/node/src/module.js](../../packages/node/src/module.js); [packages/node/src/memory.js](../../packages/node/src/memory.js)
- Related: [eager-compilation](eager-compilation.md), [http-compression](http-compression.md), [filesystem-objects](filesystem-objects.md)

## Current conclusion

Avoided repeated missing-folder probes, broad invalidation, redundant directory stats and package-cache churn. The combined round helped the Mac; phone benefit was not measurable.

## Hypothesis

Reduce repeated path work and evictions without changing lookup results or write invalidation.

## Evidence

40fcc50 → 26533e4, Chromium 151 / WebKit 26.5: resolve 5.7× / 6.1×, readdir 3.8× / 3.0×; pack fetches 330 → 300. Chromium large-next-app reopen 7.18 → 6.70 s (2+2). Air Lab restarts overlapped; thermal state rose to 1–2. These are a combined change, not isolated effects for each optimization.

- [benchmarks/LOG.md: 2026-10-05 — Round 1 of the line-by-line review: **3–6× in micro-benchmarks, 7% on the Mac, nothing measurable on the iPhone**](../../benchmarks/LOG.md#2026-10-05--round-1-of-the-line-by-line-review-36-in-micro-benchmarks-7-on-the-mac-nothing-measurable-on-the-iphone)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped in 0.1.31. Eager compilation and Accept-Encoding changes were reverted; see their findings.

## Revisit when

Profiles show lookup or eviction work again, especially with larger package graphs.

## Next experiment

Replay a real graph with observed hit/miss rates and writes; compare lookup results before timing a targeted change.
