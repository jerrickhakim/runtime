# OPFS store reads through File snapshots

Finding: [`opfs-file-reads`](../../performance/findings/opfs-file-reads.md). An isolated microbenchmark; it changes
no runtime code.

```sh
node experiments/opfs-file-read/run.mjs                                   # Chromium and WebKit
node experiments/opfs-file-read/run.mjs --phone <device-id> # Runtime Lab on the iPhone 14 Pro
```

Like [`opfs-direct`](../opfs-direct/README.md), it seeds one OPFS file with 48 records in the production RGFS format
(16 each of 4 KiB, 64 KiB and 1 MiB) and reads them, one mode at a time, in six rounds with the modes rotated:

- `bridge`: the production `store.js` + `store-worker.js` verbatim (only the file name is redirected).
- `direct`: the caller owns the SyncAccessHandle (what `DIRECT_STORE` did).
- `file-sync`: `holder.js` owns the handle, as the file worker would; the reader takes `getFile()` once and reads
  `file.slice(at, at + length)` with `FileReaderSync`.
- `file-sync-unlocked`: the same without the holder, a control for the lock's effect.
- `file-arraybuffer`, `file-reader`: the same snapshot through `Blob.arrayBuffer()` and an async `FileReader`.
- `file-fresh`: a new `getFile()` before every read, then `FileReaderSync`.

Each mode is checked byte for byte and for independent buffers before it is timed: batches calibrated to 20 ms,
≥ 50 ms warmup, three samples per size per round. After the rounds, a probe reads an old snapshot after the holder
appends to the file and after it overwrites a byte in place. Desktop pages are cross-origin isolated, in Playwright's
Chromium and WebKit with temporary persistent profiles. The OS cache is not cleared; reads are warm.

The runner freezes these sources and the production store modules into the ignored `dist/` and saves
`benchmarks/<date>_<time>_opfs-file-read[-ios].json` with their hashes, the commit and the dirty store paths, then
prints the tables. `--phone ID --lab-result DIR` re-reads an earlier Lab result instead of running it again.
