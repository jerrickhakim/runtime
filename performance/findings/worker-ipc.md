# Worker transport and blocking SAB waits

- ID: `worker-ipc`
- Tags: workers, transport, sab
- Status: **investigating**
- Evidence scope: desktop and phone isolated transport tests
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/app/swc-pool.js](../../packages/node/app/swc-pool.js); [packages/node/src/port-files.js](../../packages/node/src/port-files.js)
- Related: [shared-files](shared-files.md), [swc-worker-count](swc-worker-count.md), [opfs-direct-reads](opfs-direct-reads.md)

## Current conclusion

Blocking SAB transport was fast on the phone, but putting blocking waits into SWC can serialize work.

## Hypothesis

A shared-memory transport can reduce copying and messaging latency when ownership and scheduling permit it.

## Evidence

14 Pro isolated IPC: blocking wait 1.7× faster than copy at 4 KiB, 2.2–2.4× at 64 KiB, 4.1–4.3× at 1 MiB. waitAsync 0.52–0.66 ms. Transfer was slower than copy on phone when the input had to be preserved; desktop large transfers differed.

- [TIMELINE.md: worker-ipc](../../TIMELINE.md#worker-ipc)
- [benchmarks/LOG.md: 2026-10-05T22:16:20.398Z — Worker communication round trips](../../benchmarks/LOG.md#2026-10-05t221620398z--worker-communication-round-trips)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

No universal SWC transport replacement adopted from these results.

## Revisit when

A caller can batch/block without reducing concurrency or needing expensive preserved copies.

## Next experiment

Measure the complete caller, ownership copies and overlap; retain async compile parallelism as a correctness/performance constraint.
