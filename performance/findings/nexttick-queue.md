# One queue for process nextTick

- ID: `nexttick-queue`
- Tags: scheduling, streams, cpu
- Status: **shipped**
- Evidence scope: desktop microbench win; app and phone timings unchanged
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/process-shim.cjs](../../packages/node/src/process-shim.cjs); [packages/node/src/process.js](../../packages/node/src/process.js)
- Related: [idle-cpu](idle-cpu.md), [benchmark-validity](benchmark-validity.md)

## Current conclusion

One shared tick queue reduces scheduling overhead. The measured application loads did not get faster.

## Hypothesis

Drain a FIFO with one promise job instead of scheduling a browser microtask for each tick.

## Evidence

f4464af / 0.1.48, Chromium 151: nextTick ~0.308 → 0.084 µs; WebKit ~0.053 → 0.045–0.046 µs. Streams also improved. Desktop next-app/Express loads overlapped. 14 Pro 0.1.47 → 0.1.48: next-app first page 5.24–5.34 vs 5.31–5.35 s; Nuxt 6.26–6.84 vs 6.33–6.34 s. SvelteKit process deaths occurred on both versions; counts do not establish causation.

- [benchmarks/LOG.md: 2026-10-08 — process.nextTick as Node's tick queue](../../benchmarks/LOG.md#2026-10-08--processnexttick-as-nodes-tick-queue)
- [benchmarks/LOG.md: 2026-10-08 — 0.1.47 vs 0.1.48 (nextTick tick queue) in RepoGo on the iPhone 14 Pro](../../benchmarks/LOG.md#2026-10-08--0147-vs-0148-nexttick-tick-queue-in-repogo-on-the-iphone-14-pro)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped. Label as a microbench improvement, not a proven app/energy gain. Historical repeated phone trials predate the current one-run rule.

## Revisit when

A tick-heavy real workload or ordering issue is observed.

## Next experiment

Profile scheduling volume, then test that workload with ordering/error behavior preserved.
