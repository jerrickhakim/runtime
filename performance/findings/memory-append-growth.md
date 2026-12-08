# Memory file append growth

- ID: `memory-append-growth`
- Tags: filesystem, append, allocation
- Status: **investigating**
- Evidence scope: desktop source-module chunk-count diagnostic; isolated capacity-growth A/B in both engines (synthetic); no app measurement
- Last checked: 2026-10-08 at `9794aae` (growth A/B measured at `816fc1b+wt`); exact hashes in the log
- Relevant code: [memory write](../../packages/node/src/memory.js), [probe](../../benchmarks/probes/copy-costs-ops.js), [growth patch](../../experiments/wasm-file-service/growth-patch.mjs) (applied to a snapshot, not to the source)
- Related: [persistence writes](persistence-writes.md), [memory directory index](memory-directory-index.md), [wasm-file-service](wasm-file-service.md) (Rust and a worker service for the same algorithm: rejected)

## Current conclusion

Repeated small appends recopy the growing file. A fixed 1 MiB output took about 3–6 ms in 256 chunks, compared
with 22–67 µs in one write. Geometric capacity in memory.js's write (`growth-patch.mjs`) removes it in isolation:
1 MiB in 256 appends 7029 → 145 µs in Chromium and 3725 → 108 µs in WebKit, with reads and stat between appends
correct. The change still needs revision before adoption. It made WebKit's single 1 MiB append slower (28 → 38 µs),
and no real app's append traffic has been counted. Doing it in Rust/WASM adds nothing ([wasm-file-service](wasm-file-service.md)).

## Hypothesis

Avoid copying the entire old prefix per append, potentially through spare capacity or segmented storage.
First establish real append count, sizes and time. Keep an alternative only if measured savings outweigh extra
retained memory/read materialization and it preserves intermediate read/stat visibility and persistence behavior.

## Evidence

[Full results and identities](../../benchmarks/LOG.md#2026-10-08--websocket-copy-and-memory-append-probes).
Actual `files().send` over memory.js, same implementation on all four fresh pages per engine, fixed 1 MiB
final output, 1/16/64/256 chunks. Reset included; final read validation outside timing. Median ranges across
four pages: Chromium one write 62.939–67.021 µs, 256 chunks 6,150–6,550 µs; WebKit one write
22.288–23.750 µs, 256 chunks 3,142.857 µs (timer granularity does not imply exact repeatability).
Chromium 151.0.7922.34 / WebKit 26.5, M3 Pro, seven samples/page, warmup ≥100 ms, target 20 ms.
All outputs checked. Background load uncontrolled; no forced GC or measured peak/retained heap.

Code inspection implies 128.5 MiB of destination-byte copying for 256 × 4 KiB chunks yielding 1 MiB.
That is a calculated byte count, not measured allocation or CPU. Repeated calls also incur dispatch costs.
No native Node comparison, real app, Swift persistence, OS CPU/energy or iPhone measurement.

**Capacity growth A/B** ([log](../../benchmarks/LOG.md#2026-10-08--rustwasm-file-store-direct-and-as-a-shared-memory-service-against-memoryjs-and-its-capacity-growth-rust-and-the-service-stopped-growth-revise)), `816fc1b+wt`, 4 fresh-page rounds per engine, median of round medians:
memory.js → memory.js with growth, Chromium / WebKit µs: 1 MiB in 16 appends 417 → 105 / 248 → 74.3; 256 appends
7029 → 145 / 3725 → 108; 1024 appends 32005 → 235 / 14790 → 183; 256 string appends 8755 → 967 / 3932 → 209; mixed log
6743 → 504 / 4015 → 267. Unchanged within 5–10%: small file, 2 MiB write, many files, overwrite. **Regression:** WebKit
1 MiB in one append 28.2 (24.4–29.6) → 38.0 (30.2–46.6). Chromium went 71.2 → 61.6. Retained 8 × 1 MiB: process-tree
RSS delta 192–213 → 21.9 MiB Chromium and 73–75 → 21.2–21.5 WebKit. Most of the baseline's figure is uncollected
garbage from the copies (no forced GC); it is not live data. A minimal JS store with the same algorithm was faster
still (256 appends 114 / 70.4 µs), so memory.js's own layering costs ~30–50% on top.

### Reproduction

`bun benchmarks/probes/copy-costs.mjs` from repo root; requires Bun and installed demo Playwright browsers.
Tracked runner snapshots and hashes source and bundles. It includes an independent WebSocket A/B; append code
is identical on both sides, so do not interpret those page labels as an append optimization comparison.
Raw ignored JSON is local; decisive results and limitations survive in LOG.md.

## Decision

Revise. Growth works in isolation but missed the pre-registered no-regression gate (WebKit single append, −26%), and
the relevant app traffic is unknown. Not applied to `packages/node/src/memory.js`; nothing released or deployed.
Earlier: diagnosed; no replacement implemented, released or deployed. Do not silently batch writes that callers expect
to read immediately. A WASM implementation alone would still have the same prefix-copy growth.

## Revisit when

A profile shows significant fragmented append traffic (logs, generated output or a write stream) in real apps.

## Next experiment

Revise the patch so a first write or append into an empty file allocates exactly, with growth only from the second
append. Re-run `experiments/wasm-file-service/run.mjs` for memory-js and memory-js-growth. Separately, count append
sizes and existing file sizes separately from timing in representative builds and request handling.
If significant, prototype geometric capacity or segmented storage and measure copy volume, heap, mixed reads,
truncate/overwrite/rename and persistence. Stop if append traffic is negligible or memory/read penalties outweigh
the benefit. Respect the repo's real-device validation and single-run phone policy.
