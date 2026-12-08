# Binary response bodies across browser layers

- ID: `binary-response-transport`
- Tags: http, transport, encoding
- Status: **shipped**
- Evidence scope: historical desktop observation; Swift bridge differs
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/app/host.js](../../packages/node/app/host.js); [packages/node/app/worker.js](../../packages/node/app/worker.js)
- Related: [base64-hex](base64-hex.md), [flatbuffers](flatbuffers.md)

## Current conclusion

Browser response bodies use bytes. Historical evidence for this change must not be generalized to every Swift bridge path.

## Hypothesis

Avoid base64 expansion and conversion where the boundary can carry bytes.

## Evidence

Historical 0.1.2 Chromium first page 3.98 → 3.34 s. The timeline records the Swift evaluateJavaScript bridge as still carrying base64 at that time. No new audit or isolated phone gain is claimed here.

- [TIMELINE.md: Where things stand](../../TIMELINE.md#where-things-stand)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Browser change shipped in 0.1.2. Verify the current Swift stream API before proposing transport changes.

## Revisit when

A current profile attributes material cost to encoding or copying response bodies.

## Next experiment

Trace one real streamed response end to end, count copies/encoded bytes, and preserve cancellation/backpressure in any alternative.
