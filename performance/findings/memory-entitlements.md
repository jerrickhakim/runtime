# App memory entitlements

- ID: `memory-entitlements`
- Tags: memory, ios, architecture
- Status: **rejected**
- Evidence scope: historical design assessment; no controlled runtime measurement
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [Sources/WebRuntime](../../Sources/WebRuntime)
- Related: [rolldown-memory](rolldown-memory.md), [webpack-filesystem-cache](webpack-filesystem-cache.md)

## Current conclusion

The previous entitlement proposal targeted a different process from the failing WebContent process.

## Hypothesis

Increasing an app memory allowance might avoid runtime terminations.

## Evidence

Timeline 2026-10-05 14:02 records the distinction between RepoGo app memory and WebContent memory. It did not measure an entitlement-enabled improvement; current platform rules would need verification before a new attempt.

- [TIMELINE.md: 2026-10-05](../../TIMELINE.md#2026-10-05)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Not pursued for this bottleneck.

## Revisit when

Current platform evidence identifies a supported change that applies to the process actually constrained.

## Next experiment

Identify the terminated process and budget first; do not infer WebContent memory from app RSS alone.
