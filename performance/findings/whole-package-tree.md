# Fetching all package metadata upfront

- ID: `whole-package-tree`
- Tags: filesystem, transport, startup
- Status: **rejected**
- Evidence scope: 14 Pro Lab application A/B; scaling risk estimated
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/cached.js](../../packages/node/src/cached.js); [Sources/NodeFS](../../Sources/NodeFS)
- Related: [warm-package-batch](warm-package-batch.md), [filesystem-resolution](filesystem-resolution.md)

## Current conclusion

An eager whole-tree snapshot improved the tested app but introduced unacceptable projected startup work for large repositories.

## Hypothesis

Replace hundreds of metadata requests with one tree walk.

## Evidence

Historical 14 Pro Lab 2+2, approximately 8b7e5ed+wt: cold 20.34 → 18.33 s, round trips 1149 → 780. Walking 23,500 entries cost ~2 s; the ~15 s estimate for 200k entries was an extrapolation, not a measured monorepo result.

- [TIMELINE.md: 2026-10-04](../../TIMELINE.md#2026-10-04)
- [benchmarks/LOG.md: 2026-10-04 — Next.js cold start on an iPhone 14 Pro](../../benchmarks/LOG.md#2026-10-04--nextjs-cold-start-on-an-iphone-14-pro)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Not shipped as an unconditional whole-tree fetch.

## Revisit when

A bounded/size-aware traversal or prefetch can avoid delaying large projects.

## Next experiment

Compare metadata volume and startup on small and large package graphs; require a bounded worst case.
