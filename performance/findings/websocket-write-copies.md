# Fewer copies for corked WebSocket writes

- ID: `websocket-write-copies`
- Tags: websocket, buffers, allocation
- Status: **investigating**
- Evidence scope: isolated desktop source-module A/B and stream correctness smoke checks; no application/phone measurement
- Last checked: 2026-10-08 at `391be9e+wt`; source and bundle hashes in the log
- Relevant code: [UpgradedSocket._writev](../../packages/node/src/http.js), [candidate and runner](../../benchmarks/probes/copy-costs.mjs), [fixtures](../../benchmarks/probes/copy-costs-ops.js)
- Related: [binary response transport](binary-response-transport.md), [Buffer copies](buffer-copy-views.md)

## Current conclusion

A single output allocation and `set` per input beats the current Buffer.from → Buffer.concat → Uint8Array
copy chain in both tested browsers. The prototype lives only in the probe runner. Do not claim faster HMR,
WebSockets overall or reduced process CPU without measuring real traffic and its share of runtime work.

## Hypothesis

Corked WebSocket header/payload writes can retain one independent outgoing byte array while copying each input
only once. Keep the candidate if both engines improve and byte order, offset views, strings, empty writes and
ownership survive the writable stream path; require actual runtime integration validation before adoption.

## Evidence

[Exact method, build hashes, raw location and all samples' ranges](../../benchmarks/LOG.md#2026-10-08--websocket-copy-and-memory-append-probes).
At 64 KiB payload, Chromium baseline 8.431/9.048 → candidate 3.019/2.747 µs per `_writev`;
WebKit 4.686/4.375 → 1.347/1.265 µs. At 1 MiB, Chromium 185.088/200.000 → 59.706/70.126 µs;
WebKit 87.500/71.685 → 26.455/25.000 µs. Tiny payloads save fractions of a microsecond.
Two independent pages per build/engine, B/C/B/C, seven samples each. Chromium 151.0.7922.34,
WebKit 26.5, M3 Pro. All preflights and corked-stream checks passed. Other machine activity uncontrolled.

These are actual source methods bundled outside the full runtime. Input/setup excluded, callback/output assignment
included. No worker transport, network, Swift, app startup, HMR, CPU, heap or iOS measurements. Fewer explicit
byte copies are established by code inspection; allocation/CPU savings are not measured counters.

### Reproduction

From repo root with Bun and demo Playwright dependencies installed:
`bun benchmarks/probes/copy-costs.mjs`. The runner freezes current source, verifies the exact candidate
replacement, records source/bundle hashes and saves `benchmarks/<UTC timestamp>_copy-costs.json`.
It also runs the independent append diagnostic. Review source drift before comparing later results; append
its summary to LOG.md manually. Original frozen bundles and raw samples are local; lasting numbers are in the log.

## Decision

Retain a candidate in the runner, not production. No source adoption, release or deployment.

## Revisit when

A real workload sends substantial corked payloads or spends material time in this copy chain.

## Next experiment

Record corked frame count and size distribution during HMR and an active WebSocket stream. Apply only this
method change in an isolated runtime build; validate backpressure, error handling, close/cancellation and
source-buffer ownership, then compare full workload latency and CPU. Stop if absolute savings are immaterial.
Follow the repo phone policy for eventual device validation.
