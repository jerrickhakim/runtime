# Native base64 and hex conversions

- ID: `base64-hex`
- Tags: buffer, encoding, transport
- Status: **shipped**
- Evidence scope: desktop microbench and later FastBuffer application checks; phone pending for the newer change
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/buffer.js](../../packages/node/src/buffer.js)
- Related: [buffer-pooling](buffer-pooling.md), [buffer-copy-views](buffer-copy-views.md)

## Current conclusion

Engine conversion APIs beat the original port in the measured cases; Node-compatible decoding still needs wrappers.

## Hypothesis

Reduce JS byte loops and extra views in frequent encoding operations.

## Evidence

Round 2, Chromium 151 / WebKit 26.5: 300 × 64 KB base64 144 → 2.4 / 121 → 2 ms. Round 3 hex gaps versus Node narrowed substantially. At d05ba0e, newer one-run probes removing an extra view improved WebKit 16-byte hex 0.209 → 0.041 µs and base64 0.227 → 0.079 µs; no app or iPhone evidence for that further change.

- [benchmarks/LOG.md: 2026-10-05 — Round 2 of the line-by-line review, on Chromium and WebKit: **a Mac reopen 6.50 → ~5.8 s**](../../benchmarks/LOG.md#2026-10-05--round-2-of-the-line-by-line-review-on-chromium-and-webkit-a-mac-reopen-650--58-s)
- [benchmarks/LOG.md: 2026-10-05 — Round 3, and every Node API against Node: **a Mac reopen 5.88 → 5.43 s**](../../benchmarks/LOG.md#2026-10-05--round-3-and-every-node-api-against-node-a-mac-reopen-588--543-s)
- [benchmarks/LOG.md: 2026-10-08 — Probes for 2.5× on Buffer functions, and the microbench's zlib gap](../../benchmarks/LOG.md#2026-10-08--probes-for-25-on-buffer-functions-and-the-microbenchs-zlib-gap)
- [benchmarks/LOG.md: 2026-10-08 — Buffers as FastBuffers, decodes kept, Node's pool in Chromium](../../benchmarks/LOG.md#2026-10-08--buffers-as-fastbuffers-decodes-kept-nodes-pool-in-chromium)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Native conversion shipped in 0.1.32. The newer engine-decoded-array adoption is now committed in d5fd6e8 with desktop evidence; see buffer-pooling for release/phone status.

## Revisit when

A real caller spends significant time in wrappers or decoding.

## Next experiment

Use the current FastBuffer implementation and its recorded desktop A/B as the baseline; validate malformed/padded/truncated input and real app impact for further wrapper changes.
