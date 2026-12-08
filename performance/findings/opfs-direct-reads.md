# Direct OPFS reads

- ID: `opfs-direct-reads`
- Tags: filesystem, opfs, transport
- Status: **disabled**
- Evidence scope: desktop and phone microbench; desktop app regression
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/app/store.js](../../packages/node/app/store.js); [packages/node/app/store-file.js](../../packages/node/app/store-file.js)
- Related: [opfs-package-cache](opfs-package-cache.md), [persistence-writes](persistence-writes.md), [opfs-file-reads](opfs-file-reads.md) (lock-free File snapshot reads: rejected, ~180 µs per read)

## Current conclusion

Direct small reads were faster but did not improve app restarts; moving writes onto the runtime thread hurt first starts.

## Hypothesis

Remove the file-worker round trip by owning a SyncAccessHandle in the caller.

## Evidence

4 KiB reads 6.58× Chromium, 10.59× WebKit, 7.97–8.05× 14 Pro; ~9 µs saved/read on phone. At 1 MiB WebKit and phone were slower. Whole apps: reads improved 10–30 ms, restarts no faster, first starts 1–2 s slower. Current DIRECT_STORE=false.

- [TIMELINE.md: opfs-direct](../../TIMELINE.md#opfs-direct)
- [benchmarks/LOG.md: 2026-10-05 — Direct OPFS reads in the runtime (`DIRECT_STORE`): **store reads faster, apps not**](../../benchmarks/LOG.md#2026-10-05--direct-opfs-reads-in-the-runtime-direct_store-store-reads-faster-apps-not)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Disabled in 0.1.34; microbench ratios did not justify integration.

## Revisit when

A design preserves off-thread writes and handle ownership while avoiding read round trips. Reading through `getFile()` snapshots is not one: see [opfs-file-reads](opfs-file-reads.md).

## Next experiment

Prototype ownership/flush correctness first, then compare cold and reopen latency including writes.
