# SQLite for project files

- ID: `sqlite-files`
- Tags: filesystem, swift, transport
- Status: **rejected**
- Evidence scope: historical design assessment; incomplete local benchmark provenance
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [Sources/NodeFS](../../Sources/NodeFS)
- Related: [opfs-package-cache](opfs-package-cache.md), [warm-package-batch](warm-package-batch.md)

## Current conclusion

A different Swift storage engine did not address the identified JS-to-Swift round-trip cost and would complicate real-file consumers.

## Hypothesis

A blob store might lower small-file read cost.

## Evidence

Timeline 2026-10-05 17:57 cites ~35% faster small-blob reads without a local reproducible method in that note. Treat that number as historical rationale, not a benchmark of this runtime. Git, editors and agents need ordinary files.

- [TIMELINE.md: 2026-10-05](../../TIMELINE.md#2026-10-05)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Not adopted; batching and OPFS addressed the boundary instead.

## Revisit when

Actual disk service time dominates after transport reduction, and file compatibility has a workable design.

## Next experiment

Separate Swift disk time from request latency before testing storage replacement.
