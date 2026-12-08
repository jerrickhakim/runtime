# Buffer comparisons copies and views

- ID: `buffer-copy-views`
- Tags: buffer, allocation, cpu
- Status: **shipped**
- Evidence scope: desktop microbench and compatibility tests
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/buffer.js](../../packages/node/src/buffer.js)
- Related: [utf8-browser-primitives](utf8-browser-primitives.md), [buffer-pooling](buffer-pooling.md), [wasm-buffer](wasm-buffer.md)

## Current conclusion

Word comparisons and avoiding port overhead improved Buffer APIs; application impact is smaller than the API ratios.

## Hypothesis

Use fewer byte operations and direct typed-array views while preserving overlap and aliasing behavior.

## Evidence

29aa275 / 0.1.33: equals 1 KB 7.1–7.7× Chromium / 4.7× WebKit; toString 16 B 2.5–2.7× / 2.3–2.5×; copy 1.9× / 2.3–2.5×; subarray 1.7× / 2.2–2.4×. Two copy compatibility bugs were caught. ASCII-only loops regressed Unicode; a fast-properties trick did not help. Historical reopen profiling put runtime items at 0.1–0.3 s each.

- [TIMELINE.md: 2026-10-05](../../TIMELINE.md#2026-10-05)
- [benchmarks/LOG.md: 2026-10-05T20:22:06.458Z — Runtime API microbenchmarks](../../benchmarks/LOG.md#2026-10-05t202206458z--runtime-api-microbenchmarks)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Keep shipped 0.1.33 improvements. The rejected ASCII/property tricks are not evidence against all future Buffer changes.

## Revisit when

A profile or engine change changes view construction, comparison, or Unicode costs.

## Next experiment

Use representative aliasing/overlap cases, then measure weighted app cost rather than selecting by largest ratio.
