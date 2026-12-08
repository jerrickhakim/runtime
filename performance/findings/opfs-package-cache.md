# OPFS package cache

- ID: `opfs-package-cache`
- Tags: filesystem, opfs, transport, reopen
- Status: **shipped**
- Evidence scope: desktop and real iPhone transport/app measurements
- Last checked: 2026-10-08 at `1e5d7bb` (documentation review of another WebView runtime; no new benchmark)
- Implementation or relevant code: [packages/node/app/store.js](../../packages/node/app/store.js); [packages/node/app/store-worker.js](../../packages/node/app/store-worker.js); [packages/node/app/worker.js](../../packages/node/app/worker.js)
- Related: [opfs-invalidation](opfs-invalidation.md), [opfs-direct-reads](opfs-direct-reads.md), [shared-files](shared-files.md)

## Current conclusion

OPFS is used by the runtime. It avoids repeated Swift reads on eligible cached routes; it does not replace every filesystem path.

## Hypothesis

Keep immutable package data locally and answer synchronous reads through a file worker and SAB/Atomics.

## Evidence

14 Pro transport: 4 KB XHR 2.00 ms versus Atomics/OPFS <0.02 ms; 1 MB 3.56 versus 0.08 ms. Air Lab restart 23.8 → 14.0 s; RepoGo reopen 16.4 → 10.4 s in the recorded rollout. Cache/mount ordering and persistent profiles matter. These are different trials, not one universal ratio. Rolldown shared-route mode was documented without this OPFS store.

- [TIMELINE.md: fs-transport](../../TIMELINE.md#fs-transport)
- [TIMELINE.md: fs-store](../../TIMELINE.md#fs-store)
- [benchmarks/LOG.md: 2026-10-05 — The OPFS store in RepoGo: **large-next-app reopened in 10.4 s instead of 16.4 s**](../../benchmarks/LOG.md#2026-10-05--the-opfs-store-in-repogo-large-next-app-reopened-in-104-s-instead-of-164-s)

2026-10-08, design note, not a measurement: an OPFS volume from another WebView runtime has the same shape as this
store.
- Metadata comes from memory, so a stat never touches OPFS. It replays an append-only namespace journal; this store
  reads the keys of its one file.
- Contents live in flat `data-<id>` files behind a bounded handle cache, where this store has one file.
- A Web Lock allows one writer per volume. A periodic checkpoint plus a bounded flush at shutdown persists writes.
- Unlinked files are reclaimed after open.
- They pin the WebKit data store and the loopback port, and refuse to start rather than change origin. A new origin
  would silently lose OPFS. Ours is per site port, which RepoGo keeps per folder.

Nothing here suggests a change.

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped across 0.1.27–0.1.29. Correct the old AGENTS.md statement that only Lab uses OPFS.

## Revisit when

Cache misses, capacity, store opening, or routing mode changes.

## Next experiment

Use fs-store logs to verify store reuse and Swift calls on the actual route before proposing another filesystem.
