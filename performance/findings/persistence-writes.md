# Reducing blocking persistence writes

- ID: `persistence-writes`
- Tags: filesystem, transport, cpu, startup
- Status: **investigating**
- Evidence scope: shipped batching; newer desktop profile is diagnostic; 1 MiB batches not promoted (desktop A/B, branch only)
- Last checked: 2026-10-13 at `62cd7c0` (documentation review: the 2026-10-07 batch-size A/B copied from its branch; no new benchmark)
- Implementation or relevant code: [packages/node/src/loopback.js](../../packages/node/src/loopback.js); [packages/node/src/memory.js](../../packages/node/src/memory.js); [experiments/profile/desktop.mjs](../../experiments/profile/desktop.mjs)
- Related: [opfs-direct-reads](opfs-direct-reads.md), [shared-files](shared-files.md), [benchmark-validity](benchmark-validity.md)

## Current conclusion

Batching disk copies helped historically; simply deferring them asynchronously did not, and smaller (1 MiB) batches did not help reopen. The recent profile warrants renewed diagnosis, not a claim that all sampled time is recoverable CPU.

## Hypothesis

Reduce duplicate bytes and blocking trips while preserving response visibility, cross-worker reads and flush-on-stop.

## Evidence

Round 2 async copies: waits 0.7–1.0 → 0.2–0.3 s but app response 6.08/6.75 → 6.73/6.93 s, reverted. Round 3 synchronous persist/batch: waits 650 → 135 ms; Chromium reopen 5.64 → 5.43 s. New 917e2bc+wt profile: reopen send 5.117 s, batch 1.895 s, persistBatch 5.905 s. One dirty, unsnapshotted run with concurrent work; samples include synchronous waiting, not just CPU. Isolated 4 → 1 MiB batches (`777b7a4` → `a5c8e8f`, 2+2 per engine, Chromium 151 / WebKit 26.5, iOS skipped): reopen 4525 → 4530.5 ms Chromium, 5976.5 → 5810.5 ms WebKit with overlapping spread; Chromium persistence requests 6 → 18 per start; server-side persistence handling only 74–164 ms per start.

- [benchmarks/LOG.md: 2026-10-05 — Round 2 of the line-by-line review, on Chromium and WebKit: **a Mac reopen 6.50 → ~5.8 s**](../../benchmarks/LOG.md#2026-10-05--round-2-of-the-line-by-line-review-on-chromium-and-webkit-a-mac-reopen-650--58-s)
- [benchmarks/LOG.md: 2026-10-05 — Round 3, and every Node API against Node: **a Mac reopen 5.88 → 5.43 s**](../../benchmarks/LOG.md#2026-10-05--round-3-and-every-node-api-against-node-a-mac-reopen-588--543-s)
- [benchmarks/LOG.md: 2026-10-07: Current large-next-app CPU profile](../../benchmarks/LOG.md#2026-10-07-current-large-next-app-cpu-profile)
- [benchmarks/LOG.md: 2026-10-07: Isolated persistence batch-size A/B](../../benchmarks/LOG.md#2026-10-07-isolated-persistence-batch-size-ab) (branch `experiment/persistence-20261007`, not merged)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Keep shipped batching at 4 MiB; smaller batches were not promoted. Further write reduction remains unproven.

## Revisit when

A current reproducible trace shows duplicate persistence or critical-path blocking.

## Next experiment

Count bytes, paths, repeated writes and flush reasons on a snapshotted build. Separate OS CPU from blocked time; test one coalescing change with visibility/stop checks.
