# Buffer pooling and FastBuffer views

- ID: `buffer-pooling`
- Tags: buffer, allocation, chromium, webkit
- Status: **implemented**
- Evidence scope: desktop microbench A/B and application checks; phone pending
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [benchmarks/probes/pool.js](../../benchmarks/probes/pool.js); [benchmarks/probes/fast.js](../../benchmarks/probes/fast.js); [packages/node/src/buffer.js](../../packages/node/src/buffer.js)
- Related: [base64-hex](base64-hex.md), [buffer-copy-views](buffer-copy-views.md), [benchmark-validity](benchmark-validity.md)

## Current conclusion

FastBuffer views and a V8-only 8 KB pool are now implemented in d5fd6e8. WebKit keeps engine-decoded arrays and does not use the pool.

## Hypothesis

A Uint8Array subclass can avoid per-view setPrototypeOf overhead; pooling can reduce allocations at the cost of shared backing buffers.

## Evidence

d05ba0e shipped 0.1.48, Chromium 151 / WebKit 26.5, seven batches after warmup in one run: subarray 0.063 → 0.023 / 0.059 → 0.038 µs. ASCII from 60 chars 0.515 → 0.168 µs Chromium but 0.136 → 0.196 WebKit. allocUnsafe(1024) 0.465 → 0.197 / 0.186 → 0.275 µs. Follow-up d5fd6e8: Chromium subarray ~0.061 → 0.023–0.024 µs; WebKit base64 16 B 0.259–0.271 → 0.083 µs. Desktop app checks 16/16 passed; next-app cold Chromium 6.3/6.3 → 6.1/7.0 s, WebKit 8.8/8.9 → 7.2/8.2 s. The log retains outliers and follow-up desktop runs; no phone result yet.

- [benchmarks/LOG.md: 2026-10-08 — Probes for 2.5× on Buffer functions, and the microbench's zlib gap](../../benchmarks/LOG.md#2026-10-08--probes-for-25-on-buffer-functions-and-the-microbenchs-zlib-gap)
- [benchmarks/LOG.md: 2026-10-08 — Buffers as FastBuffers, decodes kept, Node's pool in Chromium](../../benchmarks/LOG.md#2026-10-08--buffers-as-fastbuffers-decodes-kept-nodes-pool-in-chromium)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Committed with rebuilt shipped artifacts in d5fd6e8. No release tag at the time checked; do not equate that commit with a RepoGo deployment. Pool buffers are copied rather than transferred by worker-threads.js.

## Revisit when

A real application or phone result exposes remaining allocation/retained-memory cost, or an engine change invalidates the current V8-only pool choice.

## Next experiment

Use the existing desktop evidence rather than repeating it without cause. When a release/deploy is authorized, follow the one-run RepoGo procedure; test retained memory and pooled-buffer transfer behavior for any further changes.
