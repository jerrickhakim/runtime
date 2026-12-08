# Lighter development source maps

- ID: `source-maps`
- Tags: webpack, source-maps, encoding, startup
- Status: **investigating**
- Evidence scope: historical profile observations; no isolated validation
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/app/worker.js](../../packages/node/app/worker.js); [packages/node/src/module.js](../../packages/node/src/module.js)
- Related: [webpack-filesystem-cache](webpack-filesystem-cache.md), [utf8-browser-primitives](utf8-browser-primitives.md), [base64-hex](base64-hex.md)

## Current conclusion

Lighter source maps remain a candidate. The old 6.5 → 2–3 s reopen projection bundled other ideas and is not a measured result.

## Hypothesis

Reduce generated source-map bytes, encoding and serialization while retaining useful debugging.

## Evidence

Historical tuning notes report a 10.95 MB development response and expensive UTF-8/base64 paths. The proposed persistent compile cache later split into shipped SWC caching and a failed webpack filesystem-cache trial. No isolated source-map A/B is linked.

- [TIMELINE.md: 2026-10-05](../../TIMELINE.md#2026-10-05)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

Measured 2026-10-09 ([log](../../benchmarks/LOG.md#2026-10-09--nexts-development-source-maps-off-on-the-14-pro-first-open-113-restart-114-reload-27)),
`REPOGO_SOURCE_MAPS` experiment switch: on the 14 Pro, all off: first open ~1.13×, restart ~1.14×, reload ~2.7×;
browser bundle only: ~1.08×, ~1.09×, ~1.9×. Desktop ~1.1×. The cost is the error overlay's original frames.

## Decision

Proposed only; verify current Next configuration and output before implementing.

## Revisit when

Current profiles still attribute meaningful cost to source-map generation or transport.

## Next experiment

Measure map bytes/time, compare one cheaper map mode on representative apps, and check browser stack traces and HMR.
