# UTF8 through browser primitives

- ID: `utf8-browser-primitives`
- Tags: buffer, encoding, cpu, startup
- Status: **shipped**
- Evidence scope: desktop application and iPhone application A/B
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/buffer.js](../../packages/node/src/buffer.js)
- Related: [buffer-copy-views](buffer-copy-views.md), [buffer-pooling](buffer-pooling.md)

## Current conclusion

Native TextEncoder/TextDecoder removed substantial repeated UTF-8 work in large-next-app; this is an application win, not just an API ratio.

## Hypothesis

Replace character-by-character conversion and redundant copies to reduce worker CPU and first-page/reopen latency.

## Evidence

At 8b8f357 (baseline 8b8f357~1), iPhone Air / iOS 27.0 / Lab, alternating 2+2: cold median 20.5 → 17.6 s; restart 13.2 → 10.0 s. Chromium 151 worker work excluding NodeFS waits: 8.5 → 6.4 s cold. The profile attributed about 1.9 s to UTF-8. WebKit correctness included malformed bytes, lone surrogates, BOM and partial writes.

- [benchmarks/LOG.md: 2026-10-05 — Profiling the runtime: UTF-8 in JavaScript cost **~3 s on the iPhone**](../../benchmarks/LOG.md#2026-10-05--profiling-the-runtime-utf-8-in-javascript-cost-3-s-on-the-iphone)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped in 0.1.30. Preserve Node Buffer semantics and the native fast path.

## Revisit when

A new profile finds meaningful remaining conversion/copy cost or different input distributions.

## Next experiment

Count conversions and bytes by caller, then test one redundant conversion removal against Node and a real app.
