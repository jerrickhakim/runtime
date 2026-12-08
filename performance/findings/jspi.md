# JSPI for synchronous runtime calls

- ID: `jspi`
- Tags: wasm, scheduling, transport
- Status: **rejected**
- Evidence scope: historical architectural assessment; no performance trial
- Last checked: 2026-10-08 at `1e5d7bb` (documentation review of another WebView runtime; no new benchmark)
- Implementation or relevant code: [packages/node/src/loopback.js](../../packages/node/src/loopback.js)
- Related: [worker-ipc](worker-ipc.md)

## Current conclusion

The prior proposal did not match the plain-JavaScript callers that block on filesystem work.

## Hypothesis

Suspending WASM frames might avoid a synchronous bridge wait.

## Evidence

Timeline 2026-10-05 00:22 rejected JSPI because the expensive synchronous callers were JS rather than WASM frames. Its platform-availability statement is historical, not a fresh browser support check.

- [TIMELINE.md: 2026-10-05](../../TIMELINE.md#2026-10-05)

2026-10-08, platform note, not a trial: iOS 27 WebKit provides JSPI. A sound check tests a real suspend and resume
across an event-loop turn, not only that `WebAssembly.Suspending` exists. JSPI fits a runtime whose blocking callers
are WASM frames (a WASIX guest). That doesn't hold here, so the rejection stands. For a synchronous Swift call
from JS, see [message-handler-transport](message-handler-transport.md).

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Not adopted for this call path.

## Revisit when

The relevant caller moves into WASM or a different async/sync boundary is proposed.

## Next experiment

Map the exact caller stack and verify current platform support before a prototype.
