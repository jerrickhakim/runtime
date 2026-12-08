# One message per batch of setImmediate callbacks

- ID: `setimmediate-batching`
- Tags: scheduling, timers, workers, cpu, webkit, chromium
- Status: **proposed**
- Evidence scope: exploratory probe in a worker (desktop Chromium and WebKit); no runtime change, app or phone measurement
- Last checked: 2026-10-08 at `197b146`, fresh probe
- Implementation or relevant code: [timers.js](../../packages/node/src/timers.js) `setImmediate`, one `MessageChannel` message per callback
- Related: [nexttick-queue](nexttick-queue.md), [idle-cpu](idle-cpu.md), [benchmark-validity](benchmark-validity.md)

## Current conclusion

Many immediates queued at once cost 1.6–1.9 µs each, because each posts its own message. One message running the whole queue costs 0.05–0.075 µs each. Batching changes when promise callbacks run relative to immediates, so it isn't adopted without a check of React's server rendering and Next.

## Hypothesis

Node runs every immediate queued before the check phase in that phase, and immediates queued meanwhile in the next one. One message per batch would do the same, cheaply. The difference: Node (11+) runs microtasks between each pair of immediates, and a batch in one message handler would run them only after the whole batch. Keep only if a real load queues immediates in bursts (count them first) and output and order-sensitive tests (React Flight/Fizz streaming, Next's App Router) are unchanged.

## Evidence

Probe ([benchmarks/probes/imm.mjs](../../benchmarks/probes/imm.mjs)): a blob Worker on the demo's origin, Chromium 151.0.7922.34 and WebKit 26.5, one run each.

| | Chromium | WebKit |
|---|---|---|
| One awaited immediate, a message each | 2.1 µs | 6 µs |
| One awaited immediate, batched | 2.0 µs | 2.5 µs |
| 100 queued at once, a message each | 163.5 µs | 190 µs |
| 100 queued at once, one message | 7.5 µs | 5 µs |
| `setTimeout(0)` chained (clamped) | ~4.8 ms | ~4.8 ms |

The API microbench's `setImmediate` (WebKit 51–72 µs) runs on a page's main thread, not in a worker like the runtime; it overstates the per-call cost there. Not measured: how many immediates a Next or Vite load queues, and in what bursts.

### Reproduction

`node benchmarks/probes/imm.mjs` with the demo running on port 3000 (only its origin is used). The harness holds this Mac's path to the demo's Playwright.

## Decision

Not implemented. Ordering risk is unexamined, and the real-load call count is unknown.

## Revisit when

A count of setImmediate calls per load shows bursts large enough to matter: thousands per page, so milliseconds saved.

## Next experiment

Count immediates per load (calls, and largest number queued before one runs) in next-app and a Vite app, in Chromium, with a temporary counter. If bursts are large, implement the batch, run the Next and React streaming tests and the demo suite, then A/B the apps.
