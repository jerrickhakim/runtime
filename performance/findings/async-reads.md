# Async reads through the transport's async path

- ID: `async-reads`
- Tags: filesystem, transport, webpack, first-open
- Status: **shipped** (0.1.62; not yet deployed in RepoGo)
- Evidence scope: desktop application A/B (next-app; Chromium 3+3, WebKit 6+6); no phone measurement
- Last checked: 2026-10-09 at `ffa81f3`+wt, fresh measurement; runtime.js `72d91e89d47b` → `ec13fdd19cf7`
- Implementation or relevant code: [memory.js](../../packages/node/src/memory.js) `sendAsync`;
  [cached.js](../../packages/node/src/cached.js) `sendAsync` (one fetch per request, shared by callers)
- Related: [read-ahead](read-ahead.md), [worker-ipc](worker-ipc.md), [benchmark-validity](benchmark-validity.md)

## Current conclusion

memory.js answered every async call with its synchronous `send`, so webpack's `readFile`s, issued many at once for a
compile, became blocking requests one after another. A read of a file memory.js doesn't hold now goes to the layer
below's async call (cached.js, then the store, then `fetch`), so reads made together are fetched together. next-app's
first open: sync XHRs 204 → 158; first page 4.05 → 3.59 s in Chromium (3+3, ranges overlap), 4.60 → 4.41 s in WebKit
(6+6); reopens 2.31 → 2.28 s and 2.68 → 2.72 s, within spread. Aimed at the phone, where a sync XHR costs ~25 ms
(Lab, [read-ahead](read-ahead.md)); unmeasured there.

## Hypothesis

On a first open, webpack's resolver and loaders read client modules concurrently; served one blocking request at a
time, the 62 `pack-folder`s the phone still made took 1.46 s. Async fetches overlap them. Keep if first opens don't
regress and reopens stay within spread.

## Evidence

[benchmarks/LOG.md](../../benchmarks/LOG.md#2026-10-09--async-reads-and-a-faster-nodefs-tree-walk-desktop-only-phone-blocked):
medians above; all 36 loads 200. Same semantics as the synchronous path: a path memory.js holds, a shared path, or one
under something removed still answers through `send`. Unit tests (203), browser fs tests (93), demo tests (29) pass.

Not measured: the phone; whether the async counters' known overstatement ([benchmark-validity](benchmark-validity.md))
now covers more calls (it does: these reads are now async).

### Reproduction

`BASE=<ffa81f3 build>` against this change with `experiments/worker-cold/run.mjs apps/demo/examples/next-app
--browser <engine> --runtime <folder>`, alternated. Raw: `benchmarks/2026-10-09_03-00-00_async-reads-tree-walk.json`.


2026-10-09, Runtime Lab on the 14 Pro: the sveltekit example answered 500 because SvelteKit's server rendering
replaces the global `fetch` with one that refuses relative URLs, and the async read (`loopback.js`
`fetch(url(op, path))`, a relative `/__repogo/node/fs/…` URL) went through it (inferred from the error; one run). The
runtime's own reads shouldn't depend on the app's `fetch`: keeping the original `fetch` and an absolute URL is the
likely fix, untested.

- [benchmarks/LOG.md: 2026-10-09 — Every example in Runtime Lab on the 14 Pro](../../benchmarks/LOG.md#2026-10-09--every-example-in-runtime-lab-on-the-14-pro-13-of-16-load-hono-05-s-to-nuxt-99-s)

## Decision

Kept: correct, fewer blocking calls, no measured regression. Phone evidence decides whether it matters.

## Revisit when

A phone first open doesn't show fewer XHRs, or a write followed by an async read of the same path misbehaves (the
read can now be in flight while the write lands, as in Node).

## Next experiment

Lab A/B on the 14 Pro (next-app, 2+2) with XHR count and time, once the phone is unlocked.
