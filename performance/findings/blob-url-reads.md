# Reading files through blob URLs

- ID: `blob-url-reads`
- Tags: filesystem, transport, blob, webkit, chromium
- Status: **rejected**
- Evidence scope: desktop microbench (Chromium, WebKit), one run; no phone, no application A/B
- Last checked: 2026-10-08 at `5c1c3cc+wt` (fresh measurement; probe loads no runtime code)
- Implementation or relevant code: [benchmarks/probes/blob-url-reads.mjs](../../benchmarks/probes/blob-url-reads.mjs); transports compared: [packages/node/src/loopback.js](../../packages/node/src/loopback.js), [packages/node/app/store.js](../../packages/node/app/store.js)
- Related: [opfs-package-cache](opfs-package-cache.md), [worker-ipc](worker-ipc.md), [opfs-direct-reads](opfs-direct-reads.md)

## Current conclusion

Don't serve the runtime's file reads through `URL.createObjectURL`. A blob URL only serves bytes the browser
already holds, and for those the existing SharedArrayBuffer + `Atomics.wait` copy was 2–8× faster than a sync XHR
of a blob URL in both engines and every size tested. It beats a fresh HTTP round trip, but that comparison only
matters where the bytes aren't in the browser yet, and then a blob URL can't help.

## Hypothesis

Exploratory: a worker's sync read of a file through a blob URL (sync XHR) might be cheaper than the loopback XHR to
Swift or the OPFS store's SAB handoff. Keep if it beats the SAB path on WebKit at the sizes the loader reads
(4 KB–1 MB); drop otherwise.

## Evidence

[benchmarks/LOG.md: Blob URL reads against the runtime's transports](../../benchmarks/LOG.md#2026-10-08--blob-url-reads-against-the-runtimes-transports-exploratory).
µs per read, Chromium / WebKit, 4 KB → 1 MB: SAB 6.7–157 / 5.4–41; sync XHR blob URL 148–659 / 31–86; sync XHR
HTTP (Node server, not Swift) 308–899 / 488–1242; FileReaderSync 47–242 / 155–321. Making a Blob and its URL cost
93–235 / 13–116 µs on top. Chromium's async fetch of a 1 MB blob URL: 4.3 ms. One run per engine on an M3 Pro.
WebKit's blob URL path is notably cheap (31–86 µs), the closest to SAB of the URL-based reads.

Unknown: phone numbers, CPU outside the worker, memory held by blobs (each URL pins its Blob until revoked).

### Reproduction

`node benchmarks/probes/blob-url-reads.mjs` from the repository root (uses `apps/demo`'s Playwright). Random
fixtures generated per run. Raw report: `benchmarks/2026-10-08_022502_blob-url-reads.json` (local, gitignored).

## Decision

Rejected for file reads; no runtime change made.

## Revisit when

Something needs a *URL* for bytes already in memory (a Worker or `import()` of generated code, a preview
resource) rather than the bytes themselves: there a blob URL is the candidate, and WebKit makes one cheaply.

## Next experiment

None needed for reads. For URL-shaped uses, time `import()` of a blob URL against the current loader for a
generated module, in WebKit and on the phone.
