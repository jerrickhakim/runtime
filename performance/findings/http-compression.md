# Dropping response compression

- ID: `http-compression`
- Tags: http, compression, cpu
- Status: **rejected**
- Evidence scope: phone measurements with thermal/run-count limits
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/app/worker.js](../../packages/node/app/worker.js)
- Related: [native-zlib-streams](native-zlib-streams.md), [wasm-zlib](wasm-zlib.md)

## Current conclusion

Dropping Accept-Encoding did not give a useful app win and hurt warm loads in the historical trial.

## Hypothesis

Avoid JS gzip CPU on local responses, accounting for larger bodies and browser work.

## Evidence

Round 1 Air: baseline warm 0.9–1.0 s; no Accept-Encoding 1.4/1.3 s; restored 1.2 s in one successful run. Different run counts and warming phone limit precision. Restart results overlapped.

- [benchmarks/LOG.md: 2026-10-05 — Round 1 of the line-by-line review: **3–6× in micro-benchmarks, 7% on the Mac, nothing measurable on the iPhone**](../../benchmarks/LOG.md#2026-10-05--round-1-of-the-line-by-line-review-36-in-micro-benchmarks-7-on-the-mac-nothing-measurable-on-the-iphone)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Reverted; keep compression negotiation. Do not equate fewer compression calls with lower total work.

## Revisit when

A measured compression-heavy local path or transport change alters the tradeoff.

## Next experiment

Measure compression CPU, transferred bytes and total response latency together.
