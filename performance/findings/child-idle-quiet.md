# A child process's idle quiet: 3 s down to 300 ms once the page's own work is counted

- ID: `child-idle-quiet`
- Tags: lifecycle, child_process, worker_threads, timers, liveness, wasm, esbuild
- Status: **implemented**
- Evidence scope: correctness (node unit, node-browser, Node's own child/worker/process/timers tests A/B in Chromium
  and WebKit); application A/B for breakage only (every demo example, one run per side, Chromium and WebKit); suite
  timing on the Mac. No phone run, no release.
- Last checked: 2026-10-22 at `720635e`+wt (`packages/node/src/page-work.js`, `runtime.js`, `natives.js`,
  `timers.js`, `test/liveness.test.mjs`; shipped `runtime.js` sha256 `d04dd0d38806…` against the committed
  `2828fc77e389…`); fresh measurements.
- Implementation or relevant code: [`liveness` in runtime.js](../../packages/node/src/runtime.js) (`IDLE_QUIET_MS`),
  [page-work.js](../../packages/node/src/page-work.js), esbuild's calls in
  [natives.js](../../packages/node/src/natives.js), `clearNodeTimeout` in [timers.js](../../packages/node/src/timers.js).
- Related: [idle-cpu](idle-cpu.md) (fewer 100 ms looks per child), 0.1.19's 3 s quiet (TIMELINE, `1df6e6c`),
  2026-10-10's "the 3-second idle wait stays until every kind of pending work holds a token" (TIMELINE).

## Current conclusion

A child `node` process, a `node -e`, a same-thread Worker and a run that exits when idle end 300 ms after nothing
holds them, not 3 s. The 3 s guarded work no token counted; that work now holds every idle process while it's under
way: WebAssembly compile/instantiate (and the streaming forms), esbuild's calls, and a fetch until its response. A
child's `globalThis.setTimeout`/`setInterval` are its own counted timers, as Node's are. The runtime's Node unit suite
went from 36.1 s to 11.2 s on an M3 Pro (3+3 runs, both sides within 0.1 s); Node's own child/worker/process/timers
tests from 148 to 80 s in Chromium and 134 to 71 s in WebKit, with no test going from pass to fail. What a user sees:
each `node script.js` that a terminal or a tool runs returns about 2.7 s sooner. Not measured on a phone.

## Hypothesis

Measured first: `test/liveness.test.mjs` alone took 35.9 s, the whole suite's wall time, and its slow tests took
3.06 s or multiples of it: the quiet. The runtime's own work in them is milliseconds. Removing the wait, not the work,
is the speedup. The risk is the 0.1.19 failure: a child that waits on work nothing counts ends while it still has
work. Keep if every demo example still runs in both browsers and Node's own child/worker/process/timers tests lose no
passes; drop otherwise.

## Evidence

- Unit suite (`bun run test node`), Node 22.19.0, Bun 1.3.11, M3 Pro, idle machine: baseline `720635e` 36.2, 36.2,
  36.1 s (262 tests, 259 pass, 3 skipped); change 11.2, 11.2, 11.2 s (265 tests with the three new, 262 pass,
  3 skipped). One more run of the change's `unit.test.mjs` failed once while the demo bench ran beside it; its log was
  overwritten before it was read, so the test is unknown; 1 earlier full-suite run and 5 + 3 later runs passed.
- Node's own tests, `child worker process timers`, concurrency 8, baseline first, then change, one run each:
  Chromium 151.0.7922.34 pass 81 → 83, timed out 15 → 13, wall 147.7 → 80.1 s; WebKit 26.5 pass 79 → 82, timed out
  12 → 7, crashed 6 → 6, wall 134.1 → 71.0 s. No pass became a failure. Two WebKit tests that timed out crashed the
  page instead, and two that crashed now pass: with 8 at once a page crash takes whichever tests share it (inferred).
- Demo examples (`bun run bench --browser all`), one run per side, baseline by `--runtime` snapshot of the committed
  `runtime.js` then the change: 32 of 32 ok on each side. Timings not comparable: one run each, not alternated, and the
  baseline's first Chromium examples overlapped unit-test runs. WebKit react-router cold 11.7 → 24.7 s, one run.
- `node-browser` (WKWebView fs suite): 93 of 93 with the change.
- Not measured: CPU, phone, RepoGo, the repos in `apps/demo/REPOS.md`.

### Reproduction

From the root: `bun run test node` (three times each side). Node's tests: `cd packages/node && node
test/node-suite.mjs child worker process timers --concurrency 8 [--browser webkit]`, the shipped `runtime.js`
replaced by `git show 720635e:Sources/WebRuntime/Runtime/node/runtime.js` for the baseline; raw
`benchmarks/2026-10-22_13-02-53` / `13-06-27_node-suite-chromium.json`, `13-05-07` / `13-07-38_node-suite-webkit.json`
(the saved `runtime` field reads `880211c8ef69` for both: only `runtime.js` was swapped). Demo:
`bun run bench --browser all [--runtime /tmp/base/node]`, raw `benchmarks/2026-10-22_08-37-29.json` (baseline) and
`08-49-09.json` (change).

## Decision

Implemented, not released. The quiet stays a quiet (300 ms, `IDLE_QUIET_MS`) rather than none, as work nothing
counts may remain: a page `MessageChannel`, IndexedDB, `crypto.subtle`. The page-wide count errs toward a child
living longer, never ending sooner; a parent's long-pending fetch keeps an idle child until its response.

## Revisit when

A child ends before its work (a dev server relaunched by its CLI that never listens, a script whose output stops
short), on any engine: count that kind of work, don't raise the quiet first.

## Next experiment

On the iPhone after a release: React Router and Nuxt (their CLIs relaunch or fork the dev server) in RepoGo, and a
terminal `node -e` returning, per AGENTS.md's single-run procedure. Then `apps/demo/REPOS.md`'s tracked repos.
