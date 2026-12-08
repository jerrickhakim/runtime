# Fetching what the loader will read, ahead, in the store's file worker

- ID: `read-ahead`
- Tags: filesystem, transport, loader, opfs, workers, startup, first-open
- Status: **shipped** (0.1.62; not yet deployed in RepoGo)
- Evidence scope: desktop application A/B (Chromium and WebKit, next-app, nest, express; first open and reopen, 3+3
  alternated); desktop oracle trace; 14 Pro Runtime Lab A/B (next-app, 2+2); no RepoGo run
- Last checked: 2026-10-08 at `5ae1dd8`+wt (this change), fresh measurement; runtime `runtime.js` `62f3e2315473`
  (0.1.61) → `72d91e89d47b` (version `7f8507bb2984`)
- Implementation or relevant code: [store-worker.js](../../packages/node/app/store-worker.js) `ahead`,
  [store.js](../../packages/node/app/store.js) `ahead` / `missed`, [cached.js](../../packages/node/src/cached.js)
  `readAhead` / `readsAhead` and the warm list, [module.js](../../packages/node/src/module.js) `readAhead` /
  `requestGroups`, [worker.js](../../packages/node/app/worker.js) `READ_AHEAD`
- Related: [opfs-package-cache](opfs-package-cache.md), [warm-package-batch](warm-package-batch.md),
  [pack-selection](pack-selection.md), [whole-package-tree](whole-package-tree.md), [worker-ipc](worker-ipc.md),
  [dynamic-import-precheck](dynamic-import-precheck.md)

## Current conclusion

On a first open (an empty OPFS store), the runtime's worker spent most of its extra time blocked on synchronous NodeFS
requests, one at a time, each for something the module it had just read names. The store's file worker now fetches
those ahead, four at a time, while the runtime runs: the loader reads each module's static requests (`require`,
`import`, `require.resolve`, a `.wasm` it names) and the files already in memory they lead to, three deep; cached.js
turns each into the request a read would need (`tree`, `pack`, `pack-folder`, `read`), and a read of one on its way
waits for it instead of asking again. A run's warm list goes the same way, in the background, instead of one blocking
batch. Desktop first opens: next-app 1.16× (Chromium) and 1.17× (WebKit), nest 1.51× / 1.47×, express 1.36× / 1.53×;
reopens unchanged (it looks only once the store has missed something). On the iPhone 14 Pro (Lab, next-app, 2+2) the
first open is only ~4% faster: sync XHRs fell 341 → 120, but those left are the big unpredicted ones, ~25 ms each, ~3 s
in all. A 2× first open on the phone needs more than this: what a restart takes from the store (SWC, Sucrase) is the
other half of the gap.

## Hypothesis

A first open of next-app made 534 synchronous XHRs (2.6 s of the worker's 5.5 s busy time, Chromium), each waiting for
NodeFS to answer a folder the loader was about to read. NodeFS answers in parallel (nodefs-serve replaying the same 457
bulk requests: 1.4 s one at a time, 0.5 s four at a time), and most requests are predictable from the text of the
module that leads to them. Fetching them ahead, off the runtime's thread, removes the waits and overlaps NodeFS with
the runtime's own work. Keep if first-open medians improve in both engines with reopen and status unchanged.

## Evidence

Measured (desktop, M3 Pro, Chromium 151.0.7922.34 and WebKit 26.5, persistent profiles, nodefs-serve on the demo's
installed examples; see [benchmarks/LOG.md](../../benchmarks/LOG.md#2026-10-08--fetching-ahead-what-the-loader-will-read-read-ahead-first-opens-of-next-app-12-nest-and-express-15-on-the-desktop-reopens-unchanged)):

- **Where a first open's time went (base, Chromium trace):** worker busy 5.46 s against a reopen's 2.44 s; of the
  difference, `syncRequest` (blocked on XHRs) +2.2 s, Sucrase +0.43 s, GC +0.19 s.
- **Oracle:** the previous run's list of 319 bulk requests, all fetched ahead from the start, took the first open
  5.52 → 3.85 s (one run each). The rest of the gap to a reopen is CPU a reopen takes from the store (Sucrase, SWC)
  and ~100 sync XHRs a reopen makes too.
- **Predicted (this change):** sync XHRs 534 → 204 (next-app), 281 → 25–29 (nest), 216 → 20 (express).
- **A/B medians (3+3, alternated), first page, s:** see the log section; reopens within their spread.

Inferred: the first open's remaining cost is mostly CPU (Sucrase, SWC, unpacking) plus requests the loader can't see
(webpack's resolver, `.next` lookups, Next's `tree` of its own package, 0.16–0.24 s at the server).

Phone (Runtime Lab, 14 Pro, iOS 26.6, next-app, B C C B): cold check 12.45, 12.89 → 12.13, 12.26 s; sync XHRs 341
(3.5, 4.5 s) → 120 (3.1, 3.0 s); restart 4.82, 4.65 → 5.29, 4.83 s
([log](../../benchmarks/LOG.md#2026-10-09--read-ahead-on-the-iphone-14-pro-in-runtime-lab-next-apps-first-open-4-faster-sync-xhrs-341--120-but-still-3-s)).

Not measured: RepoGo; memory (the file worker holds up to 16 MB of fetched answers not yet read); CPU across the
file worker and NodeFS (fetching ahead does more of NodeFS's work at once, and some fetches nobody reads).

### Reproduction

`node experiments/worker-cold/run.mjs <project> --browser chromium|webkit --runtime <folder>`: each run in a new
persistent profile, a cold open then a reopen, `LINES=1` for the lifecycle lines, `TRACE=<prefix>` for every NodeFS
request at the proxy. Builds: base = the shipped 0.1.61 `Sources/WebRuntime/Runtime/node`, change = this commit's
`bun run ship`. Fixtures: `apps/demo/examples/{next-app,nest,express}` with their desktop installs (nuxt's has native
binaries and can't run here). Raw: `benchmarks/2026-10-08_23-59-00_read-ahead.json`.

## Decision

Adopted, on by default (`READ_AHEAD` in worker.js). Only where the OPFS store runs (a cross-origin isolated page
with OPFS); elsewhere nothing changes. Bounded: four fetches at once (browsers allow six connections per host, and the
runtime's own XHRs mustn't queue behind them), 64 files alone per module, nothing once the store is full, and no
looking at all until the store has missed something (a reopen pays nothing: nest's reopen 286 → 282 ms).

## Revisit when

A phone first open shows waits on fetches ahead (`fs-store-use` `hitMS`) or XHR counts that didn't fall; or memory
pressure ends the web process during a first open.

## Next experiment

On the phone, the requests left: next's `tree` (~0.9 s in Swift, before anything can overlap it) and the
`pack-folder`s webpack's resolver reaches. Lab A/B (2+2) for each, with XHR count and time and `hitMS`. Then one RepoGo
first open of the examples after a release.
