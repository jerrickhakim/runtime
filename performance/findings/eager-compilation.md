# Eager V8 compilation wrapper

- ID: `eager-compilation`
- Tags: loader, compilation, chromium
- Status: **rejected**
- Evidence scope: desktop microbench and review experiment
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/module.js](../../packages/node/src/module.js)
- Related: [filesystem-resolution](filesystem-resolution.md), [source-maps](source-maps.md)

## Current conclusion

The tested wrapper did not improve compile time in either engine.

## Hypothesis

Changing the generated function wrapper might encourage earlier or cheaper compilation.

## Evidence

Round 1 tried a return(function wrapper. Next webpack bundle 2.6 MB remained 130 → 130 ms Chromium and 151 → 151 ms WebKit.

- [benchmarks/LOG.md: 2026-10-05 — Round 1 of the line-by-line review: **3–6× in micro-benchmarks, 7% on the Mac, nothing measurable on the iPhone**](../../benchmarks/LOG.md#2026-10-05--round-1-of-the-line-by-line-review-36-in-micro-benchmarks-7-on-the-mac-nothing-measurable-on-the-iphone)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Reverted; no measured benefit.

## Revisit when

An engine-specific explanation and current profile support a different compilation strategy.

## Next experiment

Use a controlled representative module graph with cold and warm measurements, not only one wrapper microcase.
