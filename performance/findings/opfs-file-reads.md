# Reading the OPFS store through File snapshots

- ID: `opfs-file-reads`
- Tags: filesystem, opfs, transport, blob
- Status: **rejected**
- Evidence scope: desktop and phone microbench (Chromium, WebKit, iPhone 14 Pro in Runtime Lab); correctness probe; no app A/B
- Last checked: 2026-10-08 at `5c1c3cc+wt` (fresh measurement; the dirty paths were other sessions' work outside the store modules the experiment loads)
- Implementation or relevant code: [experiments/opfs-file-read](../../experiments/opfs-file-read/README.md); compared against [packages/node/app/store.js](../../packages/node/app/store.js) (`opfsStore`, the file-worker bridge) and a caller-owned SyncAccessHandle
- Related: [opfs-direct-reads](opfs-direct-reads.md) (the lock problem this tried to avoid), [opfs-package-cache](opfs-package-cache.md), [blob-url-reads](blob-url-reads.md) (FileReaderSync of an in-memory Blob), [worker-ipc](worker-ipc.md)

## Current conclusion

Don't read the store through `getFile()`. `FileReaderSync`, `Blob.arrayBuffer()` and `FileReader` all cost about
180–250 µs per read whatever the size: 17–20× the production bridge at 4 KiB, and slower than the bridge at 1 MiB
too. A snapshot also stops being readable as soon as the file worker appends a record, and WebKit can return
changed bytes from it without an error. The file-worker bridge stays; `DIRECT_STORE` stays off.

## Hypothesis

`DIRECT_STORE` was disabled because a SyncAccessHandle locks its file: owning it on the runtime's thread moved the
store's writes there and made first starts 1–2 s slower. `getFile()` takes no lock. If the runtime's thread could
read records from a `File` snapshot with `FileReaderSync` (sync, workers only) while the file worker keeps the
handle for writes, reads would skip the Atomics round trip without moving writes.

Keep if, at 4 KiB on WebKit and the phone, a snapshot read is close to a direct SyncAccessHandle read (well under
the bridge's ~10 µs), and a snapshot stays usable (or cheaply renewable) while the file worker writes. Drop if it
is slower than the bridge or snapshots break on writes. `FileReader` and `Blob.arrayBuffer()` were measured too,
though async reads can't serve NodeFS's sync calls.

## Evidence

[benchmarks/LOG.md: OPFS store reads through File snapshots](../../benchmarks/LOG.md#2026-10-08--opfs-store-reads-through-file-snapshots-filereadersync-blobarraybuffer-filereader-rejected).
Six rounds per engine, the seven modes in rotated order, three 20 ms samples per size per round after
verification and warmup; the same 48-record RGFS file (16 each of 4 KiB, 64 KiB, 1 MiB). Medians of the round
medians, µs per read:

| µs per read | Chromium 151 4K / 64K / 1M | WebKit 26.5 4K / 64K / 1M | 14 Pro iOS 26.6 (fresh page) 4K / 64K / 1M |
|---|---|---|---|
| bridge (production) | 11.6 / 18.7 / 173 | 10.7 / 14.5 / 79 | 10.2 / 13.3 / 88 |
| direct SyncAccessHandle | 1.7 / 8.5 / 132 | 1.0 / 5.0 / 91 | 1.3 / 8.3 / 139 |
| File + FileReaderSync, writer holds handle | 205 / 217 / 679 | 213 / 224 / 497 | 184 / 196 / 471 |
| File + FileReaderSync, no writer | 203 / 199 / 673 | 210 / 224 / 482 | 180 / 196 / 470 |
| File + `Blob.arrayBuffer()` | 207 / 216 / 662 | 212 / 222 / 486 | 182 / 200 / 477 |
| File + async `FileReader` | 199 / 208 / 561 | 250 / 238 / 489 | 187 / 205 / 485 |
| new `getFile()` per read + FileReaderSync | 288 / 295 / 680 | 468 / 493 / 785 | 651 / 664 / 958 |

The phone's reload phase was within 7% of these. Open and index of the 48 records: bridge 5–6 ms, direct
0.7–1.1 ms, File modes 20–40 ms (the index's ~100 small reads at ~200 µs each). 4,074 byte checks per engine
passed, including independent buffers per read.

Snapshot probe, the same on every engine unless noted:

- `getFile()` works, and its snapshot reads correctly, while another worker holds the SyncAccessHandle.
- After that worker appends 4 KiB and flushes, reading the old snapshot fails: Chromium `NotReadableError`,
  WebKit and the phone `NotFoundError`, for both FileReaderSync and `arrayBuffer()`. A new `getFile()` sees the
  new size.
- After a same-size overwrite inside a record, Chromium again throws `NotReadableError`. WebKit and the phone
  read without an error but return bytes that no longer match the snapshot.

Measured: the cost is roughly fixed per read (~180–210 µs at 4 KiB and 64 KiB) and doesn't depend on whether
another worker holds the handle. Inferred, not measured: each Blob read goes through the engine's blob-reading
machinery in another process (Chromium's browser process, WebKit's storage/network process), so the cost is
set-up and IPC, not copying. Not measured: CPU across processes, memory, idle wakeups, a whole app.

An in-memory Blob read with FileReaderSync was cheaper in Chromium (47 µs at 4 KB) and similar in WebKit
(155 µs) in [blob-url-reads](blob-url-reads.md): an OPFS-backed File costs more than an in-memory Blob in Chromium.

### Reproduction

From the repository root: `node experiments/opfs-file-read/run.mjs` (Chromium and WebKit, Playwright's, temporary
persistent profiles), `node experiments/opfs-file-read/run.mjs --phone <devicectl id>` (Runtime Lab, already
installed). The runner freezes the experiment and the production `store.js`, `store-worker.js` and
`store-file.js` into the ignored `dist/` and records their hashes. Raw reports (local, gitignored):
`benchmarks/2026-10-08_06-27-32_opfs-file-read.json` (desktop, the table), `…06-26-25…` (an earlier desktop run
without the unlocked control, same picture), `…06-30-27_opfs-file-read-ios.json` (the phone, Lab harness
`7fa3e733e423`, re-read from Lab's result because its summary line was cut at 8,000 characters).

## Decision

Rejected on 2026-10-08: slower than the bridge at every size, and a snapshot can't outlive a write. No runtime
code was changed. The bridge stays the default; `DIRECT_STORE` stays off.

## Revisit when

An engine reads OPFS-backed Blobs in-process (a 4 KiB `FileReaderSync` read well under 10 µs), **and** snapshots
stay readable across appends to the file. Neither half holds in Chromium 151, WebKit 26.5 or iOS 26.6.

## Next experiment

None for this route. The lock problem in [opfs-direct-reads](opfs-direct-reads.md) still needs a design that keeps
writes off the runtime's thread without a read round trip; File snapshots are not it.
