# SWC's glue errors without a stack

- ID: `swc-glue-errors`
- Tags: swc, wasm, errors, cpu, chromium, webkit
- Status: **shipped** (0.1.49)
- Evidence scope: desktop CPU profile A/B (Chromium), desktop app A/B (Chromium and WebKit, noisy), WebKit and Chromium probe; phone not run
- Last checked: 2026-10-08 at `a1e5bb3` + this change, built in a worktree (runtime `a793bbde3d96` → `46829c2aca8e`), fresh measurement
- Implementation or relevant code: [module.js](../../packages/node/src/module.js) `SWC_ERROR` in `nextAtRoot`; [swc-pool.js](../../packages/node/app/swc-pool.js) `rewrite`; [worker.js](../../packages/node/app/worker.js)
- Related: [swc-worker-count](swc-worker-count.md), [swc-transform-cache](swc-transform-cache.md), [benchmark-validity](benchmark-validity.md)

## Current conclusion

Next's WebAssembly SWC makes thousands of JavaScript `Error`s a start that nobody sees: Rust's serde (`serde_wasm_bindgen`) makes one for each shape it tries and rejects while reading SWC's options. The runtime now rewrites the glue's `__wbg_Error_…` to make them with `Error.stackTraceLimit = 0`, keeping the message (and a one-line `stack` in WebKit, which otherwise leaves it undefined). In Chromium that function went from 72–84 ms of self time per large-next-app start to 0.5 ms; in WebKit one such Error costs 0.55 µs instead of 4.17 µs. App-level gains are within this machine's noise; not yet released or measured on a phone.

## Hypothesis

Each Error captures a stack trace, deep under webpack, which is most of its cost; the errors are dropped or carry a Rust message whose JavaScript stack is the glue's. Making them without one removes that work from every start (and from the SWC pool's workers, which run the same glue). Keep if the glue's self time drops and nothing breaks; the expected app gain (~80 ms of a 9 s Chromium start) is below app-level noise.

## Evidence

Measured, CPU profile A/B (`experiments/profile/desktop.mjs`, Chromium 151.0.7922.34, large-next-app with Next 16.3.0, base, change, base, change, cold and reopen each): `__wbg_Error_83742b46f01ce22d` self time 75 / 81, 84 / 79 ms (base, cold / reopen) → 0 / 0, 0 / 0 ms (change; the shim's own frame 0.5 ms). Callers before: `serde_wasm_bindgen::Error::new` (51 ms of 72), `preset_env_base::query::Query` deserialize. Ready (cold) 3.68, 3.41 → 3.23, 3.16 s; first page 9.62, 10.01 → 9.57, 9.20 s; reopen pages 6.02, 6.51 → 6.04, 6.21 s.

Measured, app A/B (`experiments/fs-store/desktop.mjs /tmp/large-next-app-mac --runtime …`, Chromium and WebKit 26.5, first start then a restart on the same profile, base, change, base, change; all 200): Chromium first 8.70, 174.5 (outlier) → 8.73, 16.28 s; again 5.38, 7.80 → 4.72, 6.10 s. WebKit first 13.58, 24.25 → 12.43, 12.01 s; again 6.86, 7.72 → 35.9 (outlier), 6.61 s. Another session was using this machine; the outliers are on both sides. Inconclusive at app level.

Measured, probe (`benchmarks/probes/errlimit.js`, one Error under 25 frames): WebKit 4.165 → 0.55 µs; Chromium 4.71 → 4.94 µs in that page (its cost there isn't the stack); `stack` is `Error: <message>` in both, and `stackTraceLimit` is restored (10 / 100).

Inferred: in the runtime's worker Chromium's Error cost is the stack capture under webpack's deep stacks (the probe page has neither); not separately measured.

### Reproduction

Fixture `/tmp/large-next-app-mac` (local only): large-next-app's `code` folder, `bun install --ignore-scripts`, `bun add @next/swc-wasm-nodejs@16.3.0 lightningcss-wasm@<lightningcss's version>`, and `node_modules/@next/swc-wasm-nodejs` copied to `node_modules/next/wasm/@next/` (where the runtime's installer puts it). Builds from a git worktree at `a1e5bb3` with its own `bun install` (a worktree with symlinked `node_modules` bundles two copies of the buffer package and fails with "val must be string, number or Buffer"); the worktree's base build differs from the main tree's in three lines of Sucrase's patch. `RUNTIME=<build> node experiments/profile/desktop.mjs /tmp/large-next-app-mac`; `node experiments/fs-store/desktop.mjs /tmp/large-next-app-mac --runtime <build>`.

## Decision

Shipped in 0.1.49 (`3c4c879`). On the iPhone 14 Pro Next didn't finish on either 0.1.49 run; not attributed to this change (see [pack-selection](pack-selection.md#phone-observations-0149)).

## Revisit when

Next's SWC glue changes shape (the rewrite then leaves it as it is: check `SWC_ERROR` still matches), or a phone run shows no change in SWC's share of a start.

## Next experiment

After release, one RepoGo run (next-app, large-next-app) against the saved run of the previous version.
