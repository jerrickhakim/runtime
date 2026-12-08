# Moving Next's unchanged static chunks aside instead of copying them again

- ID: `same-static-copies`
- Tags: filesystem, persistence, transport, reopen, next
- Status: **shipped** (0.1.62; not yet deployed in RepoGo)
- Evidence scope: desktop application A/B (next-app, Chromium and WebKit, 3+3); byte check of the restored chunk; no phone
- Last checked: 2026-10-09 at `55e1991`+wt, fresh measurement; runtime.js → `1b02819ceb1b`
- Implementation or relevant code: [memory.js](../../packages/node/src/memory.js) `copies`, `copyToDisk`;
  [worker.js](../../packages/node/app/worker.js) `diskCopies`, `hashBytes`, `SKIP_SAME_COPIES`;
  [store.js](../../packages/node/app/store.js) `keysWith`
- Related: [persistence-writes](persistence-writes.md), [opfs-package-cache](opfs-package-cache.md)

## Current conclusion

Every start uploaded next-app's static output to disk again before its first page, ~12.9 MB in `persist/batch`
requests, 12.2 MB of it `main-app.js`, which is byte for byte the same each start. Next deletes its static output at
start and writes it again, so the disk copy is gone by the time the same bytes come. Now the OPFS store remembers each
big chunk copied (path, size and time on disk → a hash of the bytes); when Next deletes one, it's moved into Next's
cache folder (`.next/dev/cache/repogo-copies/`), and when the same bytes are written, moved back: one rename instead
of the upload. A reopen's uploads 12.9 → 0.43 MB; Chromium reopen 2.39 → 2.13 s, WebKit 2.74 → 2.69 s (within
spread); first opens unchanged.

## Hypothesis

The upload is on the critical path (memory.js flushes before answering, since the app serves static files from disk).
Skipping identical bytes removes it from every start after the first. Keep if reopens get faster, first opens don't
regress, and the served chunk is the same.

## Evidence

[benchmarks/LOG.md](../../benchmarks/LOG.md#2026-10-09--nexts-unchanged-static-chunks-moved-aside-not-copied-again-chromium-reopen-239--213-s):
24 loads, all 200; `main-app.js` on disk after a reopen has the same SHA-1 as Next's own output. Only chunks of 256 KB
or more, and only paths the store remembers, are looked at (one `stat` each), so a first open makes 160 sync XHRs
against 158.

Not measured: the phone (where a 12 MB synchronous upload through WKWebView likely costs more); memory.

### Reproduction

`experiments/worker-cold/run.mjs apps/demo/examples/next-app` with `PERSIST_PATHS=1` (each copy's op, path and size)
and `TRACE=<prefix>` (each request's upload size, `up`). Raw: `benchmarks/2026-10-09_03-40-00_same-static-copies.json`.

## Decision

Kept (`SKIP_SAME_COPIES`). A chunk moved aside and not written again stays in the cache folder until its path's next
move replaces it.

## Revisit when

A served chunk differs from what Next wrote, or Next starts to read `.next/dev/cache` broadly.

## Next experiment

Phone reopen in Lab (next-app, `--restarts 1`), 2+2, with the restart's time and `persist/batch` upload.
