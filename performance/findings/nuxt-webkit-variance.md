# Nuxt first-page variance in WebKit

- ID: `nuxt-webkit-variance`
- Tags: nuxt, webkit, latency
- Status: **investigating**
- Evidence scope: desktop application comparison; cause unknown
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [apps/demo/scripts/bench.mjs](../../apps/demo/scripts/bench.mjs); [packages/node/app/worker.js](../../packages/node/app/worker.js)
- Related: [shared-files](shared-files.md), [benchmark-validity](benchmark-validity.md)

## Current conclusion

Nuxt exhibited both fast and slow WebKit first pages on both compared builds; the recorded comparison does not attribute it to shared files.

## Hypothesis

An unclassified wait or execution path may explain the roughly 5 s versus 22 s first-page modes.

## Evidence

After shared-files changes, WebKit old cold 30.7/24.0/30.5/30.1 s versus new 30.2/34.5/31.0/15.0 s; warm old 12.1/29.0/13.2/24.4 vs new 11.5/17.1/28.0/28.3 s. Both builds showed both speeds. These totals include more than the first-page handler.

- [benchmarks/LOG.md: 2026-10-07 — After the shared filesystem's first steps: **the default path is unchanged**; Nuxt in WebKit swings on both commits](../../benchmarks/LOG.md#2026-10-07--after-the-shared-filesystems-first-steps-the-default-path-is-unchanged-nuxt-in-webkit-swings-on-both-commits)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Unresolved diagnostic lead; no targeted fix or speedup established.

## Revisit when

A current pinned Nuxt run reproduces the two modes.

## Next experiment

Trace readiness, imports, worker scheduling and HTTP waits in one fast/slow desktop pair without changing the runtime; separate registry install from page timing.
