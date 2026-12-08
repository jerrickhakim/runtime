# FlatBuffers for runtime messages

- ID: `flatbuffers`
- Tags: serialization, transport
- Status: **rejected**
- Evidence scope: historical design assessment; no comparative benchmark
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/app/host.js](../../packages/node/app/host.js); [packages/node/app/worker.js](../../packages/node/app/worker.js)
- Related: [binary-response-transport](binary-response-transport.md), [worker-ipc](worker-ipc.md)

## Current conclusion

The prior assessment found no evidence that message decoding justified a new serialization format.

## Hypothesis

A binary schema might reduce message encoding/decoding and allocation.

## Evidence

Timeline 2026-10-05 15:46: dominant observed costs were compilation and Swift latency; bodies were already bytes and JSON.parse native. Sending only changed files and byte arrays was suggested, but completion was not established by that note.

- [TIMELINE.md: 2026-10-05](../../TIMELINE.md#2026-10-05)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Rejected on workload fit, not a measured claim that FlatBuffers can never be faster.

## Revisit when

A current profile shows schema serialization is a material bottleneck.

## Next experiment

Measure message counts, sizes, copies and parsing CPU before choosing a format.
