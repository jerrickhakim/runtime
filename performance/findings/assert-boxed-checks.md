# Avoiding exceptions in equality checks

- ID: `assert-boxed-checks`
- Tags: assert, util, errors, cpu
- Status: **shipped**
- Evidence scope: desktop API microbench
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/scripts/bundle.mjs](../../packages/node/scripts/bundle.mjs)
- Related: None recorded.

## Current conclusion

Exception-driven boxed-primitive detection was expensive; removing it improved deep equality checks.

## Hypothesis

Avoid five thrown exceptions per ordinary object during boxed-primitive detection.

## Evidence

0.1.32 work: deepStrictEqual 29.5 → 0.88 µs Chromium, 8.4 → 2.0 µs WebKit. The Round 3 profile says the slow built-ins as a group accounted for only ~0–20 ms in large-next-app startup; no standalone phone application gain was established.

- [TIMELINE.md: 2026-10-05](../../TIMELINE.md#2026-10-05)
- [benchmarks/LOG.md: 2026-10-05 — Round 3, and every Node API against Node: **a Mac reopen 5.88 → 5.43 s**](../../benchmarks/LOG.md#2026-10-05--round-3-and-every-node-api-against-node-a-mac-reopen-588--543-s)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped; maintain correctness for boxed primitives and equality semantics.

## Revisit when

An assertion-heavy workload makes this material again.

## Next experiment

Benchmark that workload and compare relevant primitive/object edge cases with Node.
