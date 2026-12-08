# Answering missing Next paths locally

- ID: `next-missing-paths`
- Tags: filesystem, next, transport
- Status: **shipped**
- Evidence scope: 14 Pro Lab A/B and RepoGo observations
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/cached.js](../../packages/node/src/cached.js)
- Related: [filesystem-resolution](filesystem-resolution.md), [shared-files](shared-files.md)

## Current conclusion

Avoiding Swift trips for known absent .next paths improved first-page latency.

## Hypothesis

Use snapshot knowledge for misses while preserving exceptions for disk-backed cache/static paths.

## Evidence

3fb9e41 / 0.1.20: 14 Pro Lab cold 19.90 → 18.79 s, misses to Swift 396 → 67. RepoGo failed checks 788 → 50, round trips 1215/6.7 s → 445/3.9 s, first page 7.0 → 6.0 s. Server readiness remained 4.3 s.

- [benchmarks/LOG.md: 2026-10-05 — Shipped in 0.1.20: `.next` misses answered in the worker — **−1.1 s cold in the lab** ✅](../../benchmarks/LOG.md#2026-10-05--shipped-in-0120-next-misses-answered-in-the-worker--11-s-cold-in-the-lab-)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped; correctness depends on writes and cross-worker visibility invalidating stale knowledge.

## Revisit when

New Next output paths or shared-file modes bypass the snapshot assumptions.

## Next experiment

Classify miss sources and test newly created output visibility before broadening negative caching.
