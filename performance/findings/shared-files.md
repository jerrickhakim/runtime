# Shared filesystem holder

- ID: `shared-files`
- Tags: filesystem, workers, transport
- Status: **shipped**
- Evidence scope: desktop app A/B; opt-in performance cost
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/app/files-worker.js](../../packages/node/app/files-worker.js); [packages/node/src/port-files.js](../../packages/node/src/port-files.js); [packages/node/app/worker.js](../../packages/node/app/worker.js)
- Related: [worker-ipc](worker-ipc.md), [persistence-writes](persistence-writes.md), [opfs-package-cache](opfs-package-cache.md)

## Current conclusion

Shared files enable concurrent processes and Rolldown correctness but add synchronous round trips. They remain opt-in for ordinary sessions.

## Hypothesis

A common holder makes writes visible across processes; batching/caching may recover its extra access cost.

## Evidence

4abced7+wt, 2+2 in Chromium 151 / WebKit 26.5: next-app cold 6.1/6.1 → 6.9/6.8 s; WebKit 8.2/8.1 → 10.4/12.6 s. Giving every run real threads hung Nuxt; limiting real threads to Rolldown fixed it (8/8). iOS not tested in this A/B. 0.1.42 route-holder path was documented without OPFS caching.

- [benchmarks/LOG.md: 2026-10-07 — Shared files against files in the session's worker: **a Nuxt hang found and fixed; Next.js pays for the round trips**](../../benchmarks/LOG.md#2026-10-07--shared-files-against-files-in-the-sessions-worker-a-nuxt-hang-found-and-fixed-nextjs-pays-for-the-round-trips)
- [TIMELINE.md: 2026-10-06 23:00 — Nuxt and SvelteKit 3 on NodeFS: one file view for a run and its threads (0.1.42)](../../TIMELINE.md#2026-10-06-2300--nuxt-and-sveltekit-3-on-nodefs-one-file-view-for-a-run-and-its-threads-0142)
- [TIMELINE.md: 2026-10-07 17:30 — Shared files released to RepoGo (0.1.43)](../../TIMELINE.md#2026-10-07-1730--shared-files-released-to-repogo-0143)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Released in 0.1.43 with opt-in sharedFiles and Rolldown-specific real threads. Later d5fd6e8 updates worker transfer behavior for pooled Buffers; it does not establish a shared-files performance improvement.

## Revisit when

Transport costs can be reduced without stale cross-process data or deadlocks.

## Next experiment

Count holder operations and trial a bounded cache/batch with write invalidation tests; use `bun run bench --ab shared` as documented in the evidence.
