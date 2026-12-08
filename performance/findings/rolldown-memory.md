# Rolldown initial memory and worker count

- ID: `rolldown-memory`
- Tags: rolldown, wasm, memory, ios
- Status: **shipped**
- Evidence scope: desktop and phone observations; intermittent failures remain
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/module.js](../../packages/node/src/module.js); [packages/node/app/worker.js](../../packages/node/app/worker.js)
- Related: [idle-site-memory](idle-site-memory.md), [swc-worker-count](swc-worker-count.md), [webpack-filesystem-cache](webpack-filesystem-cache.md)

## Current conclusion

Reduced initial shared memory and async pool size allowed a recorded isolated phone load, but did not eliminate process deaths.

## Hypothesis

Lower per-site memory reservations and worker duplication during dependency bundling.

## Evidence

3e94fa5 / 0.1.46: initial memory 1 GiB → 128 MiB (2048 pages); async pool 4 → 2 unless overridden. 14 Pro alone first page 28.0 s, Vite ready 10.8 s; with other sites still running it ended again. Later 0.1.47/0.1.48 runs include intermittent SvelteKit deaths. Desktop single cold runs 16.9 s Chromium / 18.6 s WebKit are not proof of faster startup.

- [TIMELINE.md: 2026-10-07 19:30 — Rolldown starts smaller: 128 MiB of memory, two async threads (0.1.46)](../../TIMELINE.md#2026-10-07-1930--rolldown-starts-smaller-128-mib-of-memory-two-async-threads-0146)
- [benchmarks/LOG.md: At a glance](../../benchmarks/LOG.md#at-a-glance)
- [benchmarks/LOG.md: 2026-10-08 — 0.1.47 vs 0.1.48 (nextTick tick queue) in RepoGo on the iPhone 14 Pro](../../benchmarks/LOG.md#2026-10-08--0147-vs-0148-nexttick-tick-queue-in-repogo-on-the-iphone-14-pro)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped; current constants confirm 2048 pages and two async workers. Memory-pressure causality/remaining limits need stronger evidence.

## Revisit when

New Rolldown versions or measured peaks suggest another safe memory/worker adjustment.

## Next experiment

Record threads and process terminations on the supported phone procedure; test the minimum valid memory and compatibility before changing the loader rewrite.
