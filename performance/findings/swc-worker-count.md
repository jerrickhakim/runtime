# SWC worker pool size

- ID: `swc-worker-count`
- Tags: swc, workers, cpu, memory
- Status: **investigating**
- Evidence scope: desktop and phone isolated batches; older desktop app tests
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/app/swc-pool.js](../../packages/node/app/swc-pool.js)
- Related: [swc-threads](swc-threads.md), [rolldown-memory](rolldown-memory.md)

## Current conclusion

Two workers won the isolated phone batches, four the desktop batches. Current default remains four; a whole-phone-app benefit is unproven.

## Hypothesis

Lower startup and scheduling overhead may outweigh reduced concurrency on the phone.

## Evidence

Production worker, Next 16.3.8, six balanced rounds: 14 Pro mixed ~51 ms at 2 versus 78–96 ms at 4; large 81–86 versus 96–131 ms. Desktop large first batch four workers 40.5 / 39.5 ms versus two 69 / 63 ms. Earlier Chromium app tests found 2/8 no better than 4.

- [TIMELINE.md: swc-startup](../../TIMELINE.md#swc-startup)
- [TIMELINE.md: 2026-10-04](../../TIMELINE.md#2026-10-04)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Keep four pending app evidence. Do not confuse SWC workers with the two-thread Rolldown pool.

## Revisit when

Current app profiles show significant pool startup/scheduling cost.

## Next experiment

Prepare a real Next 2-versus-4 experiment; any repeated phone A/B requires the user instruction specified in AGENTS.md.
