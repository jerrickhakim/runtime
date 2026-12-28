# Performance log

**A historical record.** This repository was published as a fresh history on 2026-12-08. Commit hashes, raw
`*.json` results, `.plans/` and some `experiments/` folders cited below are from the earlier private history and aren't
here; the measurements stand as recorded, but those paths can't be checked out. Device IDs and private project names
are replaced with placeholders (`<device-id>`, `large-next-app`, `project-a`…).

What we tried to make the runtime faster, how it was measured, and what we found. Newest first. Raw numbers sit
beside this file (`<date>_<time>*.json`); desktop runs come from `bun run bench`, phone runs from Runtime Lab
(`apps/lab`), and RepoGo loads from its dev logs (`localhost:3939`, see RepoGo's dev-logs skill).

## At a glance

One row per thing benchmarked. Device is the iPhone 14 Pro unless noted; "lab" is Runtime Lab, "RepoGo" is the
app itself. Details are in the sections below.

| Date | Commit (runtime) | Benchmarked | Tested on | Change | Result | Shipped |
|---|---|---|---|---|---|---|
| 2026-12-27 | `3d5dc6a+wt` | [Homepage repo compatibility](#2026-12-27--homepage-repo-compatibility) | Chromium 151 and WebKit 26.5 on M6 | Next config, manifest, Contentlayer, worker errors and Vite launch | 7/7 rendered in each engine. Playground navigation works with console errors. | Rebuilt locally |
| 2026-12-27 | `d1b24a1+wt` runtime.js `a3c290cdb024` → `938dc08d30a0` | [memory-directory-index](#2026-12-27--memory-directory-index-on-the-next-demo), profiles, microbench, next-app, two repos | Chromium 151 and WebKit 26.5 on M6 | Filter keys before extracting child names | Chromium warm ready → page 2351 → 2011 ms (3+3). WebKit cold faster, warm total slower (2+2). | No |
| 2026-12-27 | `7f8a33e+wt` runtime.js `d04dd0d38806` → `a3c290cdb024` | [swc-install-reuse](#2026-12-27--swc-install-reuse), next-app and compatibility check | Chromium 151, WebKit 26.5, M6 | Reuse verified SWC files in browser installs | Chromium isolated cached install 536.9 → 492.4 ms (5+5). Mixed page timings. Blog fails on both builds. | No |
| 2026-11-24 | `720635e` (runtime snapshot from HEAD; Android Lab `apps/android` uncommitted) | [large-next-app on Android, Runtime Lab for Android](#2026-11-24--large-next-app-on-android-runtime-lab-for-android-cold-254-s-on-a-pixel-11-pro) | Android WebView 158.0.8127.46: Pixel 11 Pro (Android 17) and the Pixel 11 emulator (Android 17, on an M6 MacBook Pro); Chrome, Safari and iOS skipped | — (first Android run: a new harness, no runtime change) | Both passed, 1 run each. Pixel 11 Pro: Next ready 8.2 s, `GET /` 13.9 s, cold **25.4 s**, warm 2.4 s. Emulator: ready 1.5 s, cold 6.3 s, warm 0.8 s. `crossOriginIsolated` false in WebView; in Chrome (`--chrome`) true, Pixel cold **17.5 s**, warm 1.26 s; non-debuggable app: cold 15.3–16.2 s, **restart 8.5 s** | — |
| 2026-10-22 | `720635e` → `720635e`+wt (`page-work.js`, `runtime.js`, `natives.js`, `timers.js`; shipped `runtime.js` `2828fc77e389` → `d04dd0d38806`) | [A child's idle quiet, 3 s → 300 ms](#2026-10-22--a-childs-idle-quiet-3-s--300-ms-node-unit-suite-361--112-s): `bun run test node` 3+3; `node-suite child worker process timers`; `bun run bench --browser all` 1+1 | Node 22.19.0 (unit); Chromium 151.0.7922.34, WebKit 26.5 (Playwright, M3 Pro); iOS skipped | `child-idle-quiet`: the page's uncounted work (WebAssembly, esbuild, fetch) holds idle processes; quiet 3 s → 300 ms | **unit suite 36.1 → 11.2 s**; Node's tests Chromium pass 81 → 83 (148 → 80 s), WebKit 79 → 82 (134 → 71 s), none lost; demo 32/32 both sides | No |
| 2026-10-10 | `0.1.65` (`93d48f3`) → `0.1.66` (`6494956`), RepoGo `9e5ef646`+wt | [sveltekit on the Air, 0.1.66](#2026-10-10--sveltekit-on-the-iphone-air-0166-loads-in-186-s): `repogo-bench sveltekit`, one open (`2026-10-10_23-08-16_repogo-0.1.66.json`) | iOS 27.0 WKWebView, iPhone Air (RepoGo Debug); Chrome and Safari skipped (the demo doesn't take this path) | the runtime's own requests on the browser's fetch (`native-fetch.js`) | sveltekit **exited → page 1.86 s** (server 1.0 s, 78 requests); no fetch-guard error, no exit | 0.1.66 |
| 2026-10-10 | `0.1.65` (`93d48f3`), RepoGo `3decf3b9`+wt (pin `58ad3a78`) | [0.1.65 on the iPhone Air, all 16 examples](#2026-10-10--0165-on-the-iphone-air-all-16-examples-14-of-16-load-sveltekit-crashes-on-sveltekits-fetch-guard): `repogo-bench` all 16, one round, first opens (`2026-10-10_22-57-16_repogo-0.1.65.json`) | iOS 27.0 WKWebView, iPhone Air (RepoGo Debug); Chrome and Safari skipped (a RepoGo load) | — (a release check) | 14 of 16 load: hono 0.20 s to astro 10.06 s, next-app 6.50 s (0.1.57: 9.52 s); **sveltekit exits** (SvelteKit's fetch guard refuses the runtime's relative `/__repogo/node/fs/pack` fetch), **nuxt not done by 45 s** (first response stream cancelled after headers) | 0.1.65 |
| 2026-10-10 | `7d48cfc` against `7253437` (real repos); `7d48cfc`+wt (shipped `runtime.js` `3de09c23aaac`: liveness tokens, synchronous children, events patches; files in the section) | [Exact liveness, synchronous children and events; real repos](#2026-10-10--liveness-tokens-synchronous-children-and-events-638-of-1840-in-chromium-637-in-webkit-real-repos-unchanged) (`node-compatibility` plan): Node's suite 31 categories, Chromium and WebKit, one run each; 17 GitHub repos in the demo, both runtimes at once | Pending work holds liveness tokens; spawnSync of node on the files holder; events gets errorMonitor and Node's errors | Suite **611 → 638** of 1,840 (Chromium), **592 → 637** (WebKit); child 6 → 12, worker 24 → 33, events 20/25; real repos **identical** (7 work, 5 break, 5 time out) | No (unreleased) |
| 2026-10-10 | `7253437` (HEAD) against `7253437`+wt (the Node-compatibility work), Lab cases `next-app-b955c3ca` (runtime `bd5b1f4a4a98`) and `next-app-90686d76` (runtime `fd2ead525acf`), project `6c7aa82baee3` | [next-app on the iPad, before and after the Node-compatibility work](#2026-10-10--next-app-on-the-ipad-before-and-after-the-node-compatibility-work-no-regression): Runtime Lab, `--dependencies --restarts 1`, cold + reload + restart, 2+2 alternated | iPadOS 26.7.1, iPad Pro 11" (2018), Runtime Lab (harness `b411fb1d34b9`); Chrome and Safari skipped (desktop measured in the 2026-10-10 startup section) | none (a regression check) | **No regression.** Cold load HEAD 13.17 / 11.99 s, change 12.34 / 12.10 s; restart 8.36 / 8.27 against 8.09 / 7.70 s; `next-prepared` cold 3.90 / 3.62 against 3.81 / 3.67 s; on restart 1.73 / 1.74 against 1.78 / 1.78 s (+35–45 ms, not overlapping) | No |
| 2026-10-10 | `7253437`+wt (shipped `runtime.js` `4cc04ba2a28e`; worker rerun `b1b5fae9b59c`; the changes are in the section) | [Node's own tests across 31 categories, and startup](#2026-10-10--nodes-own-tests-across-31-categories-601-of-1857-in-chromium-startup-no-slower): every app-relevant `test/parallel` category; then `experiments/runtime-startup` (`HEAD` shipped build against this one, 8 alternating rounds per engine) | Chromium 151.0.7922.34, WebKit 26.5, Node 22.19.0 (Playwright, M3 Pro); iOS skipped | compatibility (`plans/node-compatibility.md`); startup cost of Node's embedded sources | **Final (`f8c829952f7a`): 611 of 1,858 in Chromium (32.9%), 592 of 1,864 in WebKit (31.8%)**, self-skips no longer counted as passes; the first run's 601 had a since-fixed bug (`realpath.native` lost). Startup: `runtime.js` import 48.7 → 32.1 ms Chromium, 44.0 → 42.4 ms WebKit (medians); first `require('util')` +4.3 / +5.5 ms | No |
| 2026-10-09 | `7253437`+wt (shipped `runtime.js` `fdc4052834c6`: Node's own assert, util, url, warnings, numeric Buffer methods; `node:test`, string_decoder, `node -e`, child consoles, Buffer and events checks; files listed in the section) | [Node's own tests, second round, and Buffer's cost](#2026-10-09--nodes-own-tests-second-round-256-of-295-in-chromium-250-in-webkit-buffers-checks-cost-46-ns-on-small-webkit-calls): the same 9 categories; then Buffer API microbench, `HEAD` shipped build against this one, 3 rounds of 2+2 alternated | Chromium 151.0.7922.34, WebKit 26.5, Node 22.19.0 (Playwright, M3 Pro); iOS skipped | compatibility (`outside-ideas`); Buffer A/B for its cost | **256 of 295 in Chromium (from 178), 250 in WebKit (from 176)**. Buffer microbench geomean 0.97× Chromium, 0.99× WebKit; WebKit small calls slower: readUInt32LE 1.2× (+5–6 ns), Buffer.from(hex/base64 16 B) 1.13× (+8–10 ns), indexOf(byte) 1.1× | No |
| 2026-10-09 | `7253437`+wt (shipped runtime `26d7237c3c25`: `packages/node/test/node-suite.mjs`, and the fixes it needed in `net.js`, `module.js`, `process.js`, `runtime.js`, `child-process.js`, `stack.js`, `builtins.js`, `app/worker.js`) | [Node's own tests in the runtime](#2026-10-09--nodes-own-tests-in-the-runtime-path-querystring-url-events-string-decoder-assert-util-buffer-stream-178-of-295-in-chromium-176-in-webkit): `test/parallel` at v22.19.0, 9 categories, through `@repogo/runtime`'s `exec`, after this Mac's Node 22.19.0 as baseline | Chromium 151.0.7922.34, WebKit 26.5 (Playwright, M3 Pro); iOS skipped | compatibility, not speed (`outside-ideas`) | **178 of 295 pass in Chromium, 176 in WebKit** (33 skipped: flags or parallel.status); Node passes all 295. querystring 4/4, stream 137/165 (WebKit 135), path 14/17, buffer 19/56, util 2/17, url 1/12, events 1/5, assert 0/16, string-decoder 0/3 | No |
| 2026-10-09 | `0.1.64` (`84e61c1`), checkout `fa3a674`+wt (`experiments/phone-resources`, bench options); RepoGo `f71a5da2`+wt | [CPU and memory of WASM and native SWC, traced](#2026-10-09--cpu-and-memory-of-wasm-and-native-swc-traced-on-the-14-pro-every-traced-open-hung-in-its-first-compile) (`native-swc`): next-app from nothing, Instruments Activity Monitor (all processes, 50 s), WASM, native, WASM (native 2 not run) | iOS 26.6, iPhone 14 Pro (RepoGo Debug), Xcode 27.1 xctrace | — (measurement) | **all three traced opens hung after `○ Compiling / ...`** (no page; runtime page process idle from ~20 s at 1.15–1.2 GB); to that point WASM 38.9 s CPU, 1.75 GB together, native 40.0 s, 1.78 GB: no difference; the third trace was cut off saving | — |
| 2026-10-09 | `0.1.64` (`84e61c1`), checkout `68f75db`+wt (`scripts/repogo-bench.mjs` `--clear-caches`/`--app-args`); RepoGo `f71a5da2`+wt (native SWC and Settings flag, `--clear-caches` launch option, others' work; not committed) | [WASM against native SWC from nothing](#2026-10-09--wasm-against-native-swc-from-nothing-on-the-14-pro-page-at-847-against-856-s-no-difference) (`native-swc`): next-app, package cache and WebKit data cleared before each, WASM (`-repogo.node.nativeSWC NO`), native, WASM again (asked for after the first stalled) | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug) | native SWC on/off | WASM 1: server 4.16 s, **page never requested (not done by 60 s)**; native: server 3.74 s, `GET / 200 in 4.7s`, **page at 8.56 s**; WASM 2: server 3.55 s, `GET / 200 in 4.8s`, **page at 8.47 s**: no difference | — |
| 2026-10-09 | `2fe3031`+wt (Lab: a `node` kind that runs the project's dev command; harness `9fc629335615`) | [Every example in Runtime Lab on the 14 Pro](#2026-10-09--every-example-in-runtime-lab-on-the-14-pro-13-of-16-load-hono-05-s-to-nuxt-99-s) (baseline; sveltekit's failure: `async-reads`): the 16 demo examples, one cold first open + one reload each | iPhone 14 Pro, iOS 26.6, Runtime Lab Release; Chrome and Safari skipped | — (baseline) | 13 passed: hono 0.52, websocket 0.76, express 0.87, nest 1.36, vue 2.16, react-counter 2.74, tailwind 3.09, svelte 3.12, svelte-5 3.22, react-router 4.40, tanstack-router 5.72, next-app 7.79, nuxt 9.86 s (cold, to the page's h1); failed: astro, sveltekit-3 (exit 1 before listening), sveltekit (500: the runtime's relative `fetch` refused by SvelteKit) | — |
| 2026-10-09 | `0.1.64`, RepoGo `f71a5da2`+wt (others' uncommitted work; native SWC on for Next 16.3.8) | [The examples in RepoGo on the iPad, interrupted](#2026-10-09--the-examples-in-repogo-on-the-ipad-interrupted-after-9-of-16) : `repogo-bench.mjs` 16 examples `--fresh 5174`, checkpoints 15–60 s, one each | iPad Pro 11" (2018), iPadOS 26.7.1, RepoGo Debug | — (baseline) | 9 of 16 before the session ended (no JSON saved): hono 0.72, express 2.21, nest 3.30, svelte 3.40, react-counter 3.55, react-router 8.74, next-app 14.57, nuxt 20.58, astro 28.40 s (first page, install included) | — |
| 2026-10-09 | `fa3a674`+wt (`NativeTools` package; Lab links it; runtime `15cbbd161ea1`, harness `b411fb1d34b9`) | [Native SWC through the NativeTools package on the iPad](#2026-10-09--native-swc-through-the-nativetools-package-on-the-ipad-next-app-first-open-09-s-faster) (`native-swc`): next-app cold first open, WASM/native alternated 2+2 | iPad Pro 11" (2018), iPadOS 26.7.1, Runtime Lab Release; Chrome and Safari not applicable | Next's transforms in native SWC (tuned build) through `NativeTools.register` and `NativeTools.environment` | cold **11.61 / 11.23 s native vs 12.53 / 12.14 s WASM** (medians 11.42 vs 12.33); first `GET /` 5.3 / 5.2 vs 6.0 / 6.0 s; compile 1.28 / 1.06 vs 3.00 / 3.91 s | No (Lab; RepoGo Debug next) |
| 2026-10-09 | — (native Node, not the runtime; checkout `68f75db`) | [Turbopack against webpack in native Node](#2026-10-09--turbopack-against-webpack-in-native-node-27-faster-not-10) (`native-turbopack`): next-app cold (`.next` removed), launch to `GET /` 200, alternated 3+3 | macOS, M3 Pro, Node 22.19.0; no browser | — (comparison) | webpack 7.26 / 3.82 / 3.24 s (median 3.82), **Turbopack 1.54 / 1.41 / 1.43 s (median 1.43)**; Next's first-page compile 2.1–3.5 s against 0.87–0.93 s: ~2.7×, not 10× | — |
| 2026-10-09 | `0.1.64` (`84e61c1`), RepoGo `f71a5da2`+wt (others' uncommitted work, plus NextSWC linked from `experiments/next-swc` by local path and a `nodeSWC` handler; not committed) | [RepoGo with native SWC](#2026-10-09--native-swc-linked-into-repogo-debug-on-the-14-pro-next-app-first-open-page-at-81-s) (`native-swc`): `scripts/repogo-bench.mjs next-app --fresh 5174 --label 0.1.64-native-swc`, one run (`2026-10-09_11-46-48_repogo-0.1.64-native-swc.json`) | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug) | native SWC through RepoGo's `attach` hook, `REPOGO_NATIVE_SWC=1` for Next 16.3.8 projects | first open from a fresh copy: install 0.8 s, Next ready 3.18 s, `GET /` 4.5 s, page 8.11 s; `SWC pool: native`; tsc ahead used (waited 132 ms). No earlier fresh next-app run on this device at a comparable version | No (Debug experiment) |
| 2026-10-09 | `8b067be` (runtime `84e61c1`+switch, Lab with NextSWC from `d4ea957`) | [Native SWC with source maps off](#2026-10-09--native-swc-and-source-maps-off-on-the-14-pro-first-open-77--60-s) (`native-swc`, `source-maps`): next-app in Lab, four variants (WASM/native SWC × maps on/off), 2 runs each, rotated | iOS 26.6 WKWebView, iPhone 14 Pro (Runtime Lab) | `--native-swc` and `REPOGO_SOURCE_MAPS=off` | first open: WASM+maps 7.46/7.86 s, WASM no maps 6.83/6.85, native+maps 6.55/6.76, native no maps **6.04/6.04 s**; restart 4.81/4.52, 4.05/4.12, 4.51/4.58, 4.04/4.04 s; SWC worker time 2.4–3.3 → 0.66–0.82 s | No (Lab-only switches) |
| 2026-10-09 | `75f1e5c`+wt (NextSWC's build: fat LTO, 1 codegen unit, mimalloc, one serialization; harness `4bc8361e266b` old library → `cc3d2b59d017` tuned) | [Tuning NextSWC's Rust build](#2026-10-09--tuning-nextswcs-rust-build-17-faster-compiles-29-smaller-the-ipads-open-unchanged) (`native-swc`): macOS corpus of 305 next-app files, 5 rotating rounds per comparison; iPad next-app cold first open, old/tuned library alternated 2+2, both `--native-swc` | M3 Pro macOS (Swift probe); iPad Pro 11" (2018), iPadOS 26.7.1, Runtime Lab; Chrome and Safari not applicable | Rust release profile `lto = "fat"`, `codegen-units = 1`; mimalloc; `to_string` once | Mac compile sum 111–114 → **93.8–94.4 ms** (LTO alone: no change; mimalloc: −16%); iOS size added **37.31 → 26.33 MiB**; iPad compile per call 1.5 / 1.6 → **1.2 / 1.2 ms**, summed 1,455 / 1,642 → 1,304 / 1,276 ms; cold open 11.47 / 11.23 vs 11.73 / 11.30 s (no change) | No (experiment's build) |
| 2026-10-09 | `84e61c1`+wt (`REPOGO_SOURCE_MAPS` switch in worker.js) | [Next's development source maps](#2026-10-09--nexts-development-source-maps-off-on-the-14-pro-first-open-113-restart-114-reload-27) (`source-maps`): next-app, desktop Chromium 2 rounds of default/off/cheap; 14 Pro Lab default vs off (D O O D) and default vs client-off (C D C D), environment.json copies | Chromium 151.0.7922.34, M3 Pro; iOS 26.6 WKWebView, iPhone 14 Pro (Runtime Lab) | Next's eval-source-map plugin removed (all, or browser bundle only), or webpack's without columns | 14 Pro: off — first open 8.06/7.26 → 6.86/6.64 s, restart 4.70/4.60 → 4.06/4.05 s, reload 553/566 → 210/207 ms; client-off — 7.71/7.61 → 7.23/6.92 s, 4.65/4.68 → 4.28/4.25 s, 551/625 → 309/317 ms. Desktop off: first open 3.79 → 3.32 s, reopen 2.09 → 1.88 s; cheap ~unchanged | No (experiment) |
| 2026-10-09 | `84e61c1`+wt (0.1.64 + per-hop stamps on native calls, parse/cache timing; runtime `3746573f06eb`, then `45fc334a62d5`; harness `4bc8361e266b`) | [Where a native SWC call's time goes, and native against WASM on 0.1.64](#2026-10-09--where-a-native-swc-calls-time-goes-the-reply-waits-on-the-runtime-thread-native-05-s-faster-on-0164) (`native-swc`): next-app cold first open; 2 native diagnostic runs, then WASM/native alternated 2+2 | iPad Pro 11" (2018), iPadOS 26.7.1, Runtime Lab Release; Chrome and Safari skipped | — (diagnosis), then native SWC against WASM | Per call: bridge < 1 ms each way, compile median 1.5 ms, the reply waits **17–31 ms median (p90 73–113 ms) for the busy runtime thread**, ~90% of the round trip. 2+2: cold **11.21 / 11.85 s native vs 12.07 / 11.97 s WASM**, first `GET /` 5.2 / 5.3 vs 6.0 / 6.0 s, `next-prepared` equal (3.64–3.67 s) | No (Lab only) |
| 2026-10-09 | `ec3f3bc` (node runtime unchanged in `62fc1e3`) → `62fc1e3`+wt (runtime.js `1b02819ceb1b` → `dd0c64594393`) | [tsc run ahead and import verdicts](#2026-10-09--nexts-tsc---showconfig-run-ahead-and-import-verdicts-14-pro-first-open-113--77-s) (`tsc-showconfig-ahead`, `import-verdicts`): next-app in Lab on the 14 Pro (three change builds, 2 runs each, alternated with the base), plus a module-timing run; desktop next-app and nest A/B | iOS 26.6 WKWebView, iPhone 14 Pro (Runtime Lab); Chromium 151.0.7922.34, WebKit 26.5 | `tsc --showConfig` on a thread of its own; verdicts by hash | phone first open 11.35 / 11.23 → 7.80 / 7.59 s, Next ready 5.99 → 2.10 s, restart 4.6 → 4.6 s; first build failed 2/2 (port not transferred), build without verdicts slowed restarts to 6.9 s; desktop next-app first open 3.91 → 3.80 s (Chromium), 4.91 → 4.24 s (WebKit) | **0.1.64** |
| 2026-10-09 | `62fc1e3`+wt (`swc-pool.js` `native`, host.js `nodeSWC` relay, Lab `--native-swc`; runtime `a79d4f98`, harness `30ae2258`) | [Native SWC in Runtime Lab on the iPad](#2026-10-09--native-swc-in-runtime-lab-on-the-ipad-compiles-in-a-third-of-the-time-first-open-unchanged) (`native-swc`): next-app cold first open, one staged case, native/WASM alternated 2+2 | iPad Pro 11" (2018, iPad8,1), iPadOS 26.7.1, Runtime Lab Release; Chrome and Safari skipped | Next's async transforms compiled by NextSWC (Next 16.3.8, Rust, native) through a script message handler instead of SWC's WASM pool | SWC compile summed **1.54 / 1.52 s native vs 4.47 / 2.97 s WASM**; first `GET /` 5.3 / 5.4 vs 6.3 / 6.0 s; but `next-prepared` 10.22 / 9.80 vs 9.42 / 9.28 s and cold load **18.67 / 17.90 vs 18.58 / 17.71 s**: no end-to-end gain | No (Lab only) |
| 2026-10-09 | `5cfd961` shipped runtime + a scratch wrapper on `createHash` (not committed) | How much a start hashes through the runtime's `crypto.createHash`: next-app, nest, express, first open + reopen, `experiments/worker-cold/run.mjs`, one run each | Chromium 151.0.7922.34, M3 Pro | — (measurement) | next-app: 8 sha1 digests, 59 KB, **1.8 ms** in all (first open), 7 / 1.8 ms on a reopen; nest and express: none. Webpack hashes modules with its own bundled hash, not `crypto`. Faster hashes would save ≤ 2 ms a start | — |
| 2026-10-09 | — (native Node, not the runtime; checkout `e9ea648`) | next-app with native `next dev --webpack` (`node node_modules/next/dist/bin/next dev --webpack -p 4611`), launch to `GET /` 200 by curl polling every 50 ms; cold (`.next` removed) and with `.next` kept, alternated, 3 each | macOS, M3 Pro, Node 22.19.0; no browser | — (comparison with the runtime's first open and reopen) | cold 3.49, 2.79, 2.71 s (median 2.79); `.next` kept 2.66, 2.67, 2.68 s; Next's own log: `Ready in 177ms`, `GET / 200 in 1727ms`. The runtime on the same Mac (0.1.62 + `c95f9b4`, same harness-free page path): first open 3.6–3.7 s Chromium, 4.4 s WebKit; reopen 2.13 s Chromium, 2.69 s WebKit. Not the same start point: the runtime's time starts with its page loaded | — |
| 2026-10-09 | `5b753a0`+wt (`experiments/wasm-buffer-c` v3, v4) | [Tuning the C is_utf8 against simdutf8](#2026-10-09--tuning-the-c-is_utf8-against-simdutf8-a-tie-in-webkit-within-4-in-chromium-c-ahead-on-ascii) (`wasm-buffer`): `bench.mjs` with `EXTRA`, Rust (`c105a0a58e56`) and C v2/v3 (-O3/-O2/-Os)/v4, 5 rounds | Chromium 151.0.7922.34, WebKit 26.5, M3 Pro; iOS skipped | ASCII-prefix loop, all_true test, tables loaded once a call | 1 MB mixed `is_utf8`: Rust 82 / 82 µs, C v2 100 / 94, v3 97 / 82, v4 85 / 82; 1 MB ASCII: Rust 11 / 11, C v4 9.9 / 9.8; all builds agree on 7,104 cases | No |
| 2026-10-09 | `868bae0` → `868bae0`+wt (buffer.wasm `82529c1330ac` → `c105a0a58e56`) | [Rust's is_ascii, 128 bytes a step](#2026-10-09--rusts-is_ascii-128-bytes-a-step-as-fast-as-c-34-faster-than-before) (`wasm-buffer`): `experiments/wasm-buffer-c/bench.mjs` with `OLD_RUST`, old Rust, new Rust and C in one run, 5 rounds | Chromium 151.0.7922.34, WebKit 26.5, M3 Pro; iOS skipped | `is_ascii` OR-reduces 128 bytes a step | 1 MB `is_ascii` 34 / 41 → 11 / 11 µs (C 10 / 10); `is_utf8` unchanged; all 7,104 cases agree; zlib and SHA-256 modules rebuilt byte-identical | pending |
| 2026-10-09 | `63ff181`+wt (`experiments/wasm-buffer-c`) | [buffer.wasm's validators in C against Rust](#2026-10-09--buffers-validators-in-c-against-the-rust-module-c-is_ascii-33-4-faster-rusts-is_utf8-5-35-faster) (`wasm-buffer`): `experiments/wasm-buffer-c/bench.mjs`, 7,104 correctness cases, 4 KB / 64 KB / 1 MB timings, 5 alternating rounds, two C versions | Chromium 151.0.7922.34, WebKit 26.5, M3 Pro; iOS skipped | C kernels with the Rust ABI (microbench, exploratory) | all agree with TextDecoder; 1 MB `is_ascii` Rust 36 / 45 µs → C 11 / 11 µs; `is_utf8` Rust faster: 1 MB mixed 86 / 90 vs C 100 / 94 µs, ASCII 11 vs 16–17 µs; both 10–20× TextDecoder | No |
| 2026-10-09 | `499e874`+prototype (reverted) | `shared-swc-cache` prototype: next-app, `experiments/worker-cold/run.mjs --runs 2`, flag off then on, one invocation each (exploratory) | Chromium 151.0.7922.34, M3 Pro | app-wide SWC results for Next's files, unverified | second run's first open 3.64 s (off) vs 3.68 s (on, 377 shared hits, 10.6 MB); phone ceiling ≤ ~1.7 s from the Lab A/B; not built | No |
| 2026-10-09 | `5ae1dd8` (0.1.61 runtime and NodeFS) → `c95f9b4` (runtime and NodeFS), Lab staged and rebuilt per side | [Everything since 0.1.61 on the 14 Pro in Lab](#2026-10-09--everything-since-0161-on-the-iphone-14-pro-in-lab-next-apps-first-open-~11-faster-restart-4-swift-tree-24) (`read-ahead`, `dynamic-import-precheck`, `async-reads`, `nodefs-tree-walk`, `same-static-copies`): next-app `--dependencies --restarts 1`, B C C B | iOS 26.6 WKWebView, iPhone 14 Pro (Runtime Lab, harness `4bf22a849783` / `2a8f9679f6ca`) | all of today's | cold check 13.16, 12.52 → 12.02, 11.28 s; `next-prepared` 7.59, 6.58 → 6.43, 5.93 s; restart 4.78, 4.78 → 4.59, 4.59 s; cold sync XHRs 341 → 81; `loopback:tree` 1.14–1.18 → 0.47–0.48 s; all passed | **0.1.62** |
| 2026-10-09 | `55e1991` → `55e1991`+wt (runtime.js `1b02819ceb1b`) | [Next's unchanged static chunks moved aside](#2026-10-09--nexts-unchanged-static-chunks-moved-aside-not-copied-again-chromium-reopen-239--213-s) (`same-static-copies`): next-app first open + reopen, 3+3 alternated per engine | Chromium 151.0.7922.34, WebKit 26.5, M3 Pro; iOS skipped (phone locked) | skip re-uploading identical static chunks | reopen 2.39 → 2.13 s (Chromium), 2.74 → 2.69 s (WebKit); first opens within spread; reopen uploads 12.9 → 0.43 MB | **0.1.62** |
| 2026-10-09 | `ffa81f3` → `ffa81f3`+wt (memory.js async reads, runtime.js `ec13fdd19cf7`; NodeFS tree walk) | [Async reads and a faster NodeFS tree walk](#2026-10-09--async-reads-and-a-faster-nodefs-tree-walk-desktop-only-phone-blocked) (`async-reads`, `nodefs-tree-walk`): next-app first open + reopen, Chromium 3+3, WebKit 6+6; tree probe on next | Chromium 151.0.7922.34, WebKit 26.5, M3 Pro; iOS: blocked (phone locked) | async reads; descriptor walk | next-app first open 4.05 → 3.59 s (Chromium), 4.60 → 4.41 s (WebKit), reopens within spread; sync XHRs 204 → 158; `tree` of next 88 → 48 ms | **0.1.62** |
| 2026-10-09 | `0.1.61` (`5ae1dd8`) → `5ae1dd8`+wt (read-ahead), each staged by Lab (runtime hashes `33befd55150d` → `be1c72650462`) | [Read-ahead on the 14 Pro in Lab](#2026-10-09--read-ahead-on-the-iphone-14-pro-in-runtime-lab-next-apps-first-open-4-faster-sync-xhrs-341--120-but-still-3-s) (`read-ahead`): next-app `--dependencies --restarts 1`, cold + reload + restart, 2+2 alternated (B C C B), harness `4bf22a849783` | iOS 26.6 WKWebView, iPhone 14 Pro (Runtime Lab installed from `5ae1dd8`+wt) | read-ahead, import( precheck | cold check 12.45, 12.89 → 12.13, 12.26 s; `next-prepared` 6.63, 7.58 → 6.51, 6.62 s; cold sync XHRs 341 (3.54, 4.50 s) → 120 (3.08, 3.00 s); restart 4.82, 4.65 → 5.29, 4.83 s; all passed | **0.1.62** |
| 2026-10-08 | `0.1.61` (`5ae1dd8`, runtime.js `62f3e2315473`) → `5ae1dd8`+wt (read-ahead and the import( precheck, runtime.js `72d91e89d47b`) | [Fetching ahead what the loader will read](#2026-10-08--fetching-ahead-what-the-loader-will-read-read-ahead-first-opens-of-next-app-12-nest-and-express-15-on-the-desktop-reopens-unchanged) (`read-ahead`, `dynamic-import-precheck`): next-app, nest, express over nodefs-serve, `experiments/worker-cold/run.mjs`, first open (empty store) then reopen, 3+3 alternated per engine | Chromium 151.0.7922.34, WebKit 26.5 (Playwright, persistent profiles), M3 Pro; iOS: Lab A/B below | fetch ahead in the store's file worker; Sucrase parse before its import( transform | first open, medians: next-app 4.33 → 3.72 s (Chromium), 5.17 → 4.43 s (WebKit); nest 1.14 → 0.75 / 1.34 → 0.92 s; express 434 → 320 / 454 → 297 ms; reopens within spread; all 72 loads 200 | **0.1.62** |
| 2026-10-08 | `0.1.61` (`4456c27`), RepoGo `e538d8be`+wt | project-r `code/web` (Firebase Admin), desktop Chromium (Lab `--dependencies`, plus the staged copy's `lightningcss-wasm`), then RepoGo on the 14 Pro (a test copy with a root `package.json` `workspaces: ["web"]`), one run each | Chromium (Playwright's); iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug) | node:crypto keys and signatures (0.1.61) | **Chrome: loads**: Firebase Admin initialises with its service account, `GET /` 200 in 23.4 s, 0.49 s on reload. **14 Pro: web process ended** 31 s in, while compiling `/(scrollable)/page`, after 44 `RangeError: Maximum call stack size exceeded` in webpack's parser (`evaluateExpression`) in 2 s; install 47 s, server 8.4 s | 0.1.61 |
| 2026-10-08 | `0.1.60` (`debf67a`), RepoGo `165fba85`+wt (`ios-project` fixes below) | RepoGo, the 13 projects that work in Chrome, each copied alone and fresh by `ios-project` on port 5174 (`experiments/desktop-apps-on-phone/run.sh`, workspace apps with `--only <app>,packages,vendor`), read to 120 s; then reruns after two copy-script fixes | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug) | — (compatibility; copy-script fixes) | **11 of 13 load** (first opens): project-b 14.6 s, project-c 18.8 s, booking 22.7 s, project-f 23.5 s, project-d 25.2 s, project-g 25.4 s, project-k 26.3 s, project-h 31.5 s, project-j 34.6 s, project-i 36.6 s, project-l 38.7 s. project-m waits on RepoGo's \"Share secrets?\" prompt (`envFrom`); project-n's first compile ran past 120 s | — |
| 2026-10-08 | `e001745`+wt, then the 0.1.60 tree (stream fix) | 16 of this Mac's bigger projects (workspace apps) in desktop Chromium: `experiments/desktop-apps-on-phone/desktop.mjs` (Lab staging with `bun install`, `desktop.mjs --next-dev`), one run each, `--env` where they need it | Chromium (Playwright's, Mac); WebKit and iOS next | `require('stream')` shape (0.1.60) | **14 of 16 work**: booking, project-a web and docs, @owner web, connectors and project-j, project-d, project-i, project-f, project-m web, project-n web, project-h, and project-g (its page returns `notFound()` by design). Servers up in 2.1–3.9 s. **Fail:** project-e sites (Firestore gRPC needs `node:tls`; the tab crashed after the stream fix) and RepoGo web (`@swc/core`) | 0.1.60 |
| 2026-10-08 | `0.1.57` (`463d11c`), then `0.1.58` (`8c55aeb`) and `0.1.59` (`e001745`) for the retests; RepoGo `165fba85`+wt | RepoGo, 16 of this Mac's own projects (`experiments/desktop-apps-on-phone/run.sh`), each copied alone and fresh by `ios-project` on port 5174, opened once, read to 120 s | iOS 26.7.1 WKWebView, iPad Pro 11-inch (2018, RepoGo Debug); Chrome and Safari: the fixes were checked in desktop WebKit | — (compatibility) | **14 of 14 Next apps load by the end**: 10 on 0.1.57, project-o and project-p after 0.1.58's fixes, next14-app (Next 14) after 0.1.59's, and project-q at 71 s, past the window. 2 Vite apps are bundler-only (not timed). project-i's 15,046-file copy timed out in devicectl | 0.1.58, 0.1.59 |
| 2026-10-08 | `0.1.57` (`463d11c`), RepoGo `2582bd2a`+wt (Debug `--reset-examples`, `ios-examples --fresh/--port`) | RepoGo, `repogo-bench --fresh 5174` (each site: the phone's copied examples deleted, its port written, it alone copied), 10 Node examples planned; **stopped by hand after 5 of them**, no JSON saved | iOS 27.0 WKWebView, iPhone Air (RepoGo Debug); Chrome and Safari skipped (a RepoGo load) | — (the fresh-per-site procedure) | astro **9.54 s** (server 5.8 s), express 1.41 s, hono 0.24 s, nest 2.41 s; **next-app not done by 45 s** (server 4.6 s, `next-prepared` 4.62 s, 1 request); nuxt cut off by the stop | — |
| 2026-10-08 | `0.1.57` (`463d11c`), RepoGo `de142120`+wt (pin 0.1.57, others' uncommitted work; pin committed after as `2582bd2a`) | RepoGo, all 16 demo examples copied with `bun run ios-examples`, then `scripts/repogo-bench.mjs <all 16> --device <device-id> --version 0.1.57`, one round, first opens (`2026-10-08_21-30-15_repogo-0.1.57.json`) | iOS 27.0 WKWebView, iPhone Air (RepoGo Debug); Chrome and Safari skipped (a RepoGo load) | `message-handler-transport` on by default | 9 of 10 Node sites loaded: hono 0.33 s, websocket 0.89 s, express 1.44 s, nest 2.41 s, react-router 2.95 s, sveltekit 3.13 s, sveltekit-3 8.56 s, next-app 9.52 s, nuxt 13.58 s; **astro not done by 45 s** (server 6.6 s, no error). 6 client-only examples are served by RepoGo's bundler, not timed. No earlier run on the Air to compare | 0.1.57 |
| 2026-10-08 | `0.1.56` (`01a5bae`), RepoGo `de142120`+wt (others' uncommitted work; pin bumped to 0.1.56) | RepoGo `scripts/repogo-bench.mjs next-app sveltekit-3 nuxt --version 0.1.56`, one round (`2026-10-08_20-34-50_repogo-0.1.56.json`), with `REPOGO_FS_RELAY=1` in the three sites' environment.json | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug); Chrome and Safari skipped (a RepoGo load) | `message-handler-transport` (opt-in on) | Against 0.1.55 (`12-27-11`), one run each: next-app page 5.41 → 5.78 s, sveltekit-3 8.47 → 8.06 s, nuxt 3.73 → 3.50 s, all loaded. Relayed calls in the main worker: next-app 105 (158 ms), sveltekit-3 4, nuxt 2, so the reopen leaves the relay little to save | 0.1.56 (opt-in) |
| 2026-10-08 | `ed709de`+wt (the relay: `loopback.js`, `host.js`, `NodeFSMessages.swift`, Lab `--fs-relay`), released as 0.1.56 | Runtime Lab next-app (`--dependencies --restarts 1`), relay against XHR, three builds: 4 MiB limit (2+2), 64 KiB (2+2), opt-in (3 relay + 2 XHR), alternated; harness `00ae82c3`, `13a23676`, `207f047b` | iOS 26.6 WKWebView, iPhone 14 Pro (Runtime Lab); Chrome and Safari: the relay needs WebKit's handler, so desktop only checked the XHR path (node-browser 93/93, demo next-app and nuxt) | `message-handler-transport` | Small Swift calls 669–720 → **451–486 ms** in every build. Opt-in build: cold **12.55/12.61 → 12.22/12.31/12.40 s**, `next-prepared` 6.74/6.78 → 6.62–6.65 s. The first two builds' relay runs were **slower** (cold 12.24–12.64 → 13.01–13.58 s; `pack-folder` XHRs 1.6 → 2.7 s), cause not found | 0.1.56, opt-in (`REPOGO_FS_RELAY=1`) |
| 2026-10-08 | `1e5d7bb`+wt (Lab: `labRead` reply handler and scheduling probe; `experiments/webview-probes`), runtime snapshot as staged | Three WebView probes, static Lab cases (`experiments/webview-probes/run.mjs`), one run each, cold + warm reload; memory also on desktop | iOS 26.6 WKWebView, iPhone 14 Pro (Runtime Lab, harness `2c396048`; scheduling rerun `2931ca2f`); memory: Chromium 151.0.7922.34, WebKit 26.5; transport and scheduling are Swift-only, desktop skipped | `wasm-shared-memory-maximum`, `message-handler-transport`, `webview-inactive-scheduling` (exploratory) | **Shared memories per page: 3 at a 4 GiB maximum (Rolldown's), 6 at 1 GiB, 18 at 256 MiB**, then `RangeError: Out of memory` (unshared: 128+, desktop WebKit 15/38/128, Chromium 123 each). **Sync read: XHR 2.00 ms → message handler 0.38 ms (1 B), 1.96 → 0.42–0.52 (4 KiB), 3.5–3.8 → 1.44–1.56 ms (1 MiB)**. **`.none` detached page throttled like `.throttle`**: timer ~1.1/s, worker ~6.3/s, ~15% of the attached page's work; default suspended at ~3 s | — |
| 2026-10-08 | `0.1.54` (`4dfb0cd`), RepoGo pinned 0.1.54 (others' uncommitted UI work) | RepoGo next-app (`next-app-example`, port 5179): one cold open by hand (07:29) and one `scripts/repogo-bench.mjs` run (`2026-10-08_12-04-32_repogo-0.1.54.json`) | iOS WKWebView, iPhone Air (RepoGo Debug); against Safari on the same Air | exploratory, with the Safari in-memory runs | cold open: `next-prepared` 5.63 s vs Safari's 1.68–1.99 s (4 runs), ~330 Swift calls ~4.0 s summed; scripted warm open: **failed**, a sync Swift request in `mkdirSync` got `A network error occurred` 4 s in; Next never restarted | — |
| 2026-10-08 | `0.1.54` (`417b192`) → `0.1.55` (`9b4e122`), RepoGo pinned to each (others' uncommitted UI work) | RepoGo next-app, sveltekit-3, nuxt (`*-example`, ports 5177/5183/5178 from the phone's `sites.json`), `scripts/repogo-bench.mjs`, one run each | iOS WKWebView, iPhone 14 Pro (RepoGo Debug) | 0.1.55 warm, after 0.1.54 cold; not an A/B | 0.1.55 warm: next-app page 5.41 s, sveltekit-3 8.47 s, nuxt 3.73 s, no sync request failed; 0.1.54 first open: next-app 5.33 s, sveltekit-3 web process ended at ~30 s, nuxt 19.2 s | — |
| 2026-10-08 | `bfecaf5` (0.1.55 runtime), Lab installed from this tree | Runtime Lab next-app (`apps/demo/examples/next-app`, `--dependencies`), case `next-app-e2c952df`, run `-12796422`, runtime hash `bf2e7c1d2aa7`, harness `102d84c6b1e1` | iOS WKWebView, iPhone 14 Pro, iOS 26.6 (Runtime Lab); Chrome and Safari skipped | one cold + one warm reload | cold **passed**: `next-prepared` 6.81 s, `GET / 200 in 4.2s`, check at 12.89 s; warm **failed** (`TypeError: Load failed` ×2, page itself up in 570 ms) | — |
| 2026-10-08 | `c6bcfc4`+wt (Lab: `left-page-error`), 0.1.55 runtime | Runtime Lab next-app, `--dependencies --restarts 1`, case `next-app-05cc5c26`, run `-5b5c8685`, harness `17cc6f8f282f` | iOS WKWebView, iPhone 14 Pro, iOS 26.6 (Runtime Lab); Chrome and Safari skipped | one cold, one reload, one restart on the same store | **passed**: cold `next-prepared` 6.90 s, `GET /` 4.1 s, check 12.60 s (store hits 0); reload 0.57 s; restart `next-prepared` 1.32 s, `GET /` 2.2 s, check 4.89 s (store hits 358) | — |
| 2026-10-08 | `d427b52`+wt (Lab answers `batch`, `stage --warm`), 0.1.55 runtime | Runtime Lab next-app, `--dependencies --restarts 1`: A (no list) ×4 against B (`--warm`, the phone's own `fetched.json`, 327 requests) ×2, harness `c24ea9fc` | iOS WKWebView, iPhone 14 Pro, iOS 26.6 (Runtime Lab); Chrome and Safari skipped | cold, reload, restart; order A A A A B B (not alternated) | exploratory: cold check A 12.46–13.63 s (median ~12.6) → B 11.85/11.93 s; `next-prepared` A 6.64–7.78 s → B 6.58/6.58 s; `GET /` 4.3–4.5 → 3.7 s; reload and restart unchanged | `cold-start-files` |
| 2026-10-08 | `d9c98f7` (0.1.55 runtime; Lab with `batch` and `--warm`); large-next-app `e80883f`+wt (7 files) | Runtime Lab large-next-app (`--install --restarts 1`): A ×2 against B (`--warm`, the phone's own list: 707 requests, 80 MB) ×2, alternated A B A B, harness `c24ea9fc` | iOS WKWebView, iPhone 14 Pro, iOS 26.6 (Runtime Lab); Chrome and Safari skipped | cold, reload, restart | exploratory; **all four runs' web process ended after the cold phase** (2 in reload, 2 in restart). Cold check A 19.38/19.83 s → B 18.52/18.30 s; `next-prepared` A 7.60/7.42 s → B 9.81/9.90 s; `GET /` A 10.5/11.2 s → B 7.5/7.2 s | `cold-start-files` |
| 2026-10-08 | `816fc1b+wt` (run.mjs only; committed `9794aae`), store.wasm `d4072b5c4ed9` | [Rust/WASM file store, direct and as a service](#2026-10-08--rustwasm-file-store-direct-and-as-a-shared-memory-service-against-memoryjs-and-its-capacity-growth-rust-and-the-service-stopped-growth-revise) (`wasm-file-service`, `memory-append-growth`): five isolated stores, 11 synthetic workloads, `experiments/wasm-file-service/run.mjs`, 4 fresh-page rounds with rotating order; cold init, OS CPU, RSS | Chromium 151.0.7922.34, WebKit 26.5 (Playwright, M3 Pro); iOS skipped | exploratory: capacity growth in memory.js; the same algorithm in Rust direct and in a worker over shared memory | **Growth: 1 MiB in 256 appends 7029 → 145 µs Chromium, 3725 → 108 WebKit**, but WebKit's single append 28 → 38 µs. **Rust no faster than the same algorithm in JS** (Chromium 0.03–0.96×, WebKit 0.18–1.43×). **Service ~6–8 µs per call**: small file 24 µs vs 0.4–1.9 direct. All correctness tests pass; two combined runs stalled in WebKit's cold pass (unexplained) | No |
| 2026-10-08 | demo `021e609` (shipped runtime `fa4625550513`), production `runtime.jhak.im` | `/bench/runtime/next-app?isolated=1&log=…`: next-app installed into page memory, `next dev`, first page; one run (`2026-10-08_07-25-48_safari-next-app.json`) | iOS Safari, iPhone Air (UA `iPhone OS 18_7`, `Version/27.0`); Chrome skipped; desktop WebKit smoke run only | exploratory: every file in page memory vs RepoGo's Swift-served reads | next-prepared 1.99 s after the runtime started, first page 6.48 s from page start (install 0.89 s from Cache API, 47 packages); filesystem 843 reads 8 ms, 5,989 stats 13 ms | — |
| 2026-10-08 | `07f011f+wt` (probe only; no runtime code loaded; tree dirty with others' work) | [Bridge base64 against the engine's toBase64/fromBase64](#2026-10-08--bridge-base64-against-the-engines-tobase64--frombase64-probe) (`bridge-base64`): worker.js/host.js's `fromCharCode`+`btoa` encode and `atob`+`Uint8Array.from` decode vs native, 4 KB / 64 KB / 1 MB, `benchmarks/probes/bridge-base64.mjs`, 2 rounds A/B/A/B, median of 7 calibrated batches | Chromium 151.0.7922.34, WebKit 26.5 (Playwright, M3 Pro); iOS skipped | — (probe) | **Native encode 160–320× faster** (64 KB: Chromium 1017 → 3.1 µs, WebKit 617 → 3.7 µs), **native decode 60–200×** (64 KB: 2039 → 10.4, 359 → 6.1 µs); a charCodeAt loop decode is only 3–20× | No |
| 2026-10-08 | `5c1c3cc+wt` (probe only; no runtime code involved; tree dirty with others' work) | [Blob URL reads against the runtime's transports](#2026-10-08--blob-url-reads-against-the-runtimes-transports-exploratory) (`blob-url-reads`): one worker read of 4 KB / 64 KB / 1 MB, `benchmarks/probes/blob-url-reads.mjs`, 1 run, median of 7 batches | Chromium 151.0.7922.34, WebKit 26.5 (Playwright), M3 Pro; iOS skipped | — (exploratory) | **SAB + Atomics.wait fastest in every sync case** (Chromium 6.7 / 17.9 / 157 µs, WebKit 5.4 / 9.1 / 41 µs). Sync XHR of a blob URL: Chromium 148 / 205 / 659 µs, WebKit 42 / 31 / 86 µs; beats the HTTP route (Chromium 308 / 343 / 899, WebKit 488 / 622 / 1242) but needs the bytes already in the browser | No |
| 2026-10-08 | `b5fb322` → `b5fb322+wt` (`cached.js`: package.json reads remembered, taken from a stored pack; runtime `9eef65214468` (0.1.49) → `c0e8e3d0c6ac`) | next-app over nodefs-serve (`experiments/fs-store/desktop.mjs`), each side after a 0.1.48 priming run, first open + reopen, 1 each | Chromium 151.0.7922.34, WebKit 26.5; iOS skipped (not released) | `pack-selection` follow-up | All 200. First open: Swift reads 155 → 146, calls 540 → 531 (both engines); pages 4.36 → 5.19 s Chromium, 5.12 → 4.60 s WebKit (one run each, within noise). Reopen unchanged (79 calls, 6 reads). The phone's 23 lone package.json trips on a reopen did not reproduce here | Not yet |
| 2026-10-08 | `391be9e+wt`, frozen source modules | [WebSocket write copies](#2026-10-08--websocket-copy-and-memory-append-probes) | Chromium / WebKit, M3 Pro | one output allocation | ~3× at 64 KiB; isolated method only | No |
| 2026-10-08 | `391be9e+wt`, frozen source modules | [Memory append growth](#2026-10-08--websocket-copy-and-memory-append-probes) | Chromium / WebKit, M3 Pro | unchanged code, chunk-count sweep | 1 MiB / 256 chunks: 3–6 ms; no replacement tested | No |
| 2026-10-08 | `0.1.49` (`3c4c879`), RepoGo `cd5baf3a`+wt | next-app copied fresh to the phone (`bun run ios-examples next-app --device "14 Pro"`) and opened by hand, read from the dev logs | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug) | — | **next-app loads on 0.1.49:** store reset (cold), Next ready 7.2 s (server started 4.9 s), `GET / 200 in 4.3 s`, first page done at ~11.6 s. The two earlier failures: the first run's page never requested (RepoGo's starting-page flake); the second ran while another session deployed RepoGo to the iPhone Air from this Mac (deploy log 05:32 UTC) | — |
| 2026-10-08 | `0.1.49` (`3c4c879`), RepoGo `cd5baf3a`+wt; desktop builds `0.1.48` (`2119a4cd8d84`) and `0.1.49` (`9eef65214468`) | RepoGo second run on 0.1.49 (stores filled by the first), at the user's request (`2026-10-08_05-36-32_repogo-0.1.49.json`); then desktop next-app first open + reopen on both builds (`experiments/fs-store/desktop.mjs`), 1 each | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug); Chromium 151.0.7922.34, WebKit 26.5 | `pack-selection`, `swc-glue-errors`, FastBuffer | Phone: **nuxt page 6.53 s** (0.1.48: 6.41), **sveltekit-3 page 14.11 s** (0.1.48: ended), **next-app stalled**: Next created at 0.6 s, never prepared, no page in 45 s; 23 lone package.json reads to Swift (1.4–3.7 ms each); the app kept serving, its relaunch took ~4 min. Desktop next-app: 0.1.49 loads in both engines (first 4.38 / 4.83 s vs 5.00 / 5.60 s on 0.1.48), Swift calls 421 → 539. Phone stall not reproduced on the desktop | — |
| 2026-10-08 | `0.1.48` → `0.1.49` (`3c4c879`), RepoGo `cd5baf3a`+wt (others' uncommitted UI work) | RepoGo, next-app (5176), sveltekit-3 (5182), nuxt (5177), one `scripts/repogo-bench.mjs` run right after deploying, against the saved 0.1.48 run (`2026-10-08_03-32-53_repogo-0.1.48.json`) | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug); Chrome and WebKit: the pack-selection and FastBuffer entries | FastBuffer, SWC glue errors without a stack, pack selection | **First run after the upgrade, not comparable:** next-app's and sveltekit-3's stores opened reset (0 entries), so cold; nuxt's kept 987 entries but made 540 new small requests (the new single-file and package.json keys). next-app: server 5.9 s (1.3), Next ready 8.4 s, page never requested in 45 s (RepoGo's starting-page flake); nuxt: server 3.0 s (1.9), page 10.31 s (6.41); sveltekit-3: page 14.68 s (0.1.48: web process ended) | **0.1.49** |
| 2026-10-08 | `197b146` runtime snapshots; checkout `a1e5bb3+wt` | [Directory index app checks](#2026-10-08--memory-directory-index-application-checks) | Chromium 151 / WebKit 26.5, M3 Pro | index only, 2+2 | All loads/HMR passed; mixed timing and cache state; defer adoption | No |
| 2026-10-08 | `197b146+wt` (artifact hashes below) | `memory-directory-index`: 04-22-46, initial candidate; confounded by independent primordials edit | Chromium 151 / WebKit 26.5, M3 Pro; iOS skipped | 2+2 alternating; 7 samples | Listing cost falls; setup/mutation tradeoffs retained below | Investigation |
| 2026-10-08 | `197b146+wt` (artifact hashes below) | `memory-directory-index`: 04-25-16, aligned primordials on both sides; directory index only | Chromium 151 / WebKit 26.5, M3 Pro; iOS skipped | 2+2 alternating; 7 samples | Listing cost falls; setup/mutation tradeoffs retained below | Investigation |
| 2026-10-08 | `197b146+wt` (artifact hashes below) | `memory-directory-index`: 04-27-07, directory index plus local-file deletion shortcut; shortcut dropped | Chromium 151 / WebKit 26.5, M3 Pro; iOS skipped | 2+2 alternating; 7 samples | Listing cost falls; setup/mutation tradeoffs retained below | Investigation |
| 2026-10-08 | `197b146+wt` (runtime `c8a661547085` → `a1686451735e`: `vendor/node-lib.js` one wrapper per primordial; others' uncommitted `memory.js` work in the tree, not in either build) | `bench:apis`, all 78 cases, base, change, base, change (`2026-10-08_04-22-05` … `04-25-09_runtime-apis.json`); setImmediate strategies probed in a worker | Chromium 151.0.7922.34, WebKit 26.5 (Playwright, Apple M3 Pro); iOS skipped. Another session ran `bench:apis` until 04:20 | Primordials each their own compiled function, not one shared `(self, ...args) => fn.apply(self, args)` | **No gain, reverted:** path.join 0.161/0.163 → 0.168/0.175 µs Chromium, 0.291/0.295 → 0.281/0.292 WebKit; every path, url and querystring case within its spread (WebKit util.format and querystring spreads 78–330%). An isolated loop had shown the shared wrapper 8–11× slower than direct calls; the real modules don't pay it | No |
| 2026-10-08 | `197b146+wt` | API microbench, 78 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `197b146+wt` | API microbench, 78 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `197b146+wt` | API microbench, 78 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `197b146+wt` | API microbench, 78 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `197b146+wt` | API microbench, 2 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `0.1.52` (`fec961c`) → `0.1.53` (`84962e3`), RepoGo `cd5baf3a`+wt (others' uncommitted work; pin set by `runtime-pin`, uncommitted) | [Kept rewrites reach dev commands](#2026-10-08--the-kept-rewrites-reach-a-dev-commands-runtime-0153-sveltekit-on-the-iphone-14-pro-ready-in-12-s-and-52-s-on-reopen): sveltekit-3 (5182) and sveltekit (5183) with `REPOGO_MODULE_TIMING`, opened by deep link from a fresh launch: once on 0.1.52, twice each on 0.1.53 (first start fills the cache, then a reopen) | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug), deployed over Wi-Fi | `runNode` gets `transforms` | Vite ready on reopen: **sveltekit 8,811 → 1,147 ms, sveltekit-3 10,573 → 5,235 ms**; TypeScript's rewrite 5.9–6.1 s → 0–1 ms; first start after the deploy unchanged (pays it once). One run each | 0.1.53 |
| 2026-10-08 | `fec961c` → `84962e3` (shipped `worker.js` `4dd2a7b6a790` → `6888d9236a36`; `runtime.js` `71464c2d6c3e` both) | sveltekit and sveltekit-3 over NodeFS (`experiments/fs-store/desktop.mjs` with `REPOGO_MODULE_TIMING`), first open + reopen, one run per build, baseline then change | Chromium 151.0.7922.34, WebKit 26.5 (Playwright 1.62.1), M3 Pro | `runNode` gets `transforms` | Reopen: TypeScript's rewrite 262–449 → 0–3 ms; sveltekit Vite ready 1,630 / 1,534 → 769 / 828 ms (Chromium / WebKit); sveltekit-3 2,704 / 2,658 → 1,453 / 2,019 ms | 0.1.53 |
| 2026-10-08 | `391be9e` (shipped files from `git archive HEAD`, `runtime.js` `9eef65214468`; tree dirty with others' work, not in the build) | [SvelteKit startup on the 14 Pro against the Mac](#2026-10-08--sveltekit-starts-45-slower-on-the-iphone-14-pro-than-on-the-mac-over-the-same-nodefs-path): sveltekit-3 over NodeFS (`experiments/fs-store/desktop.mjs`), 2 harness runs; phone numbers from the dev logs, then one `DEBUG=vite:*` open on the phone | Chromium 151.0.7922.34, WebKit 26.5 (Playwright 1.62.1), M3 Pro; iOS 26.6, iPhone 14 Pro (RepoGo Debug, 0.1.50) | — (diagnostic, exploratory) | Mac: Vite ready 1.9–2.6 s; 14 Pro: 10.3–12.8 s, of which `vite:config` 8.5 s with a silent ~6 s; nuxt/react-router (Vite) 1.8–1.9 s on the same phone | — |
| 2026-10-08 | `5c1c3cc+wt` (no store module dirty; experiment-only) | [OPFS store reads through File snapshots](#2026-10-08--opfs-store-reads-through-file-snapshots-filereadersync-blobarraybuffer-filereader-rejected) (`opfs-file-reads`): 48 RGFS records, 4 KiB / 64 KiB / 1 MiB, seven modes, six rotated rounds, `experiments/opfs-file-read` | Chromium 151.0.7922.34, WebKit 26.5 (Playwright, M3 Pro); iPhone 14 Pro iOS 26.6, Runtime Lab, fresh page + reload | — (exploratory, isolated) | **File snapshots ~180–250 µs per read at any size** (FileReaderSync, `Blob.arrayBuffer()`, FileReader alike) vs bridge 10–12 µs and direct 1.0–1.7 µs at 4 KiB; slower than the bridge at 1 MiB too. Snapshots unreadable after an append (all engines); WebKit returns changed bytes after an in-place overwrite | No (rejected) |
| 2026-10-08 | `0.1.50` (`c64d947`) → `0.1.51` (`940dfaa`), RepoGo `cd5baf3a`+wt (pin 0.1.51) | astro: Mac, `experiments/fs-store/desktop.mjs` on a Swift-installed copy (`NODE_PACKAGES_LIVE`), first start + restart, 1 each per build; phone, one `scripts/repogo-bench.mjs astro:5187 --checkpoints 15,30,45,60,90` (`2026-10-08_06-20-45_repogo-0.1.51.json`) | Chromium 151.0.7922.34, WebKit 26.5; iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug) | Astro 7 on real threads, its WebAssembly builds kept, stand-ins nested | **astro starts.** Mac 0.1.50: exits 1 in both engines; 0.1.51: 200, ready 2.6 / 2.9 s, page 4.4 / 4.7 s first (Chromium / WebKit), 3.2 / 4.6 s restart. Phone: 0.1.50 exit 1; 0.1.51 reinstall 2.4 s, `GET /` 200, page 17.73 s. sveltekit-3 on the Mac with 0.1.51: 200 in both | **0.1.51** |
| 2026-10-08 | `0.1.50` (`c64d947`), RepoGo `cd5baf3a`+wt (pin 0.1.50, others' uncommitted UI work) | RepoGo, all 16 examples copied fresh (`ios-examples`), one `scripts/repogo-bench.mjs` run (`2026-10-08_06-00-23_repogo-0.1.50.json`) against the saved 0.1.49 run | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug); Chrome and WebKit skipped | `sharp-wasm-standin` (0.1.50) | **15 of 16 load.** next-app page 11.53 s (0.1.49: not done), nuxt 4.11 s (6.53), sveltekit-3 15.00 s (14.11), sveltekit 9.59 s, nest 8.92 s, react-router 2.96 s, express 1.39 s, websocket 0.38 s, hono 0.34 s; six Vite sites (bundler, no Node lines) navigated in 0.24–0.48 s. **astro failed:** `Cannot find native binding` and WebKit's `Attempted to assign to readonly property`, exit 1 | — |
| 2026-10-08 | `0.1.48` (`2119a4cd8d84`) → `502dacf+wt` (`buffer.js` FastBuffer, adopt, Chromium pool; `worker-threads.js`; runtime `c8a661547085`) | `bench:apis --filter buffer` 2+2 alternating (27 cases), `from(base64)` recheck 2+2; next-app and express `bun run bench --browser all` 2+2, then WebKit next-app ×2 on the change | Chromium 151.0.7922.34, WebKit 26.5 (Playwright, Apple M3 Pro); iOS skipped (not released yet) | Buffers as `FastBuffer`s (Node's subclass); hex/base64 decodes kept as the engine made them; Node's 8 KB pool in Chromium only | **WebKit `Buffer.from(hex)` 0.203/0.200 → 0.061/0.055 µs (3.45×), `from(base64)` 16 B 0.259/0.271 → 0.083/0.083 (3.2×)**, 1 KB 1.4×. **Chromium `subarray` 0.061/0.061 → 0.023/0.024 (2.6×)**, `from(utf8)` 0.463/0.501 → 0.240/0.244 (2.0×), `concat` 1.5×. No case slower beyond its spread. Apps 16/16 ok, within the spread | Not yet |
| 2026-10-08 | `502dacf+wt` | API microbench, 3 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `502dacf+wt` | API microbench, 3 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `502dacf+wt` | API microbench, 3 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `502dacf+wt` | API microbench, 3 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `502dacf+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `502dacf+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `502dacf+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `502dacf+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `d05ba0e` (0.1.48 shipped runtime, clean) | Probes, not changes: current Buffer functions against hand-written variants in one page each (`benchmarks/probes/`), 7 batches, median; zlib with its wasm served | Chromium 151.0.7922.34, WebKit 26.5 (Playwright, Apple M3 Pro); iOS skipped (desktop probes) | — (candidates for 2.5×) | **WebKit:** `Buffer.from(hex)` 16 B 0.209 → 0.041 µs (5.1×), `from(base64)` 16 B 0.227 → 0.079 (2.9×) by keeping the decoder's array. **Chromium:** a `FastBuffer` subclass instead of `setPrototypeOf`: `subarray` 0.063 → 0.023 (2.7×); with Node's 8 KB pool `from(ascii 60)` 0.515 → 0.168 (3.1×), `from(utf8)` 2.4×, `allocUnsafe` 2.4×, `concat` 2.3×, but the pool is slower in WebKit (allocUnsafe 1 KB 0.186 → 0.275). The microbench's zlib is pako (its page doesn't serve the wasm): with Rust, gunzip 64 KB 34 µs, gzip 66 µs (bench said 273 / 478) | No |
| 2026-10-08 | `0.1.47` (`ee6f17d`) → `0.1.48` (`f4464af`), RepoGo build 46 (`4b0b9bf6`+wt, others' uncommitted UI work included, more of it on the 0.1.48 build) | RepoGo, next-app (5176), sveltekit-3 (5182), nuxt (5177), each opened once from a fresh launch by deep link and read at 15/30/45 s (`scripts/repogo-bench.mjs`); 2 rounds per side, then sveltekit-3 ×4 more on 0.1.48 | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug); Chrome and WebKit: the 0.1.48 microbench entry below | `process.nextTick` tick queue | **next-app and nuxt unchanged**: Next ready 1.45–1.47 → 1.48–1.52 s, first page 5.24–5.34 → 5.31–5.35 s; nuxt page 6.26–6.84 → 6.33–6.34 s. **sveltekit-3's web process ended in 4 of 6 loads on 0.1.48** (pages 23.2, 29.8 s) against 0 of 2 in this run on 0.1.47 (pages 26.4, 24.1 s) and 2 of 4 in its earlier loads today: inconclusive, needs a balanced count | 0.1.48 released; on the 14 Pro |
| 2026-10-08 | `82eeddc` → `82eeddc+wt` (`process-shim.cjs` tick queue, `process.js`; runtime `afbe8f9bb401` → `2119a4cd8d84`) | API microbench scan (78 cases, `2026-10-08_02-22-55_runtime-apis.json`), then `nextTick` and `stream` cases A/B, base, change, base, change; next-app and express `bun run bench --browser all`, same order, 1 run each | Node v22.19.0, Chromium 151.0.7922.34, WebKit 26.5 (Playwright, Apple M3 Pro); iOS skipped (not run yet) | `process.nextTick`: one promise job drains a tick queue (Node's), not a `queueMicrotask` per tick | **`process.nextTick` Chromium 0.309/0.307 → 0.084/0.084 µs (3.7×)**, WebKit 0.053/0.053 → 0.045/0.046. Streams in Chromium: PassThrough 9.8/10.0 → 7.6/7.7 µs, Readable.from → Writable 13.3/13.6 → 9.6/9.8. Apps 16/16 ok, within the spread (next-app Chromium cold 6.7/7.8 → 6.6/7.6 s, WebKit 8.5/11.2 → 12.5/8.5 s, install-dominated) | Not yet |
| 2026-10-08 | `82eeddc+wt` | API microbench, 2 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `82eeddc+wt` | API microbench, 1 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `82eeddc+wt` | API microbench, 2 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `82eeddc+wt` | API microbench, 1 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `82eeddc+wt` | API microbench, 2 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `82eeddc+wt` | API microbench, 1 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `82eeddc+wt` | API microbench, 2 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `82eeddc+wt` | API microbench, 1 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-08 | `82eeddc` | API microbench, 78 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-07 | `0.1.46` (`3e94fa5`), RepoGo build 46 (`9e280d5b`+wt) | RepoGo, sveltekit-3 opened alone after a fresh launch, then every example's port 5173–5186 in turn by `repogo://browser` deep links; Mac `bun run bench sveltekit-3 nuxt --browser all`, 1 run (`2026-10-07_19-26-10.json`) | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug); Chromium 151.0.7922.34, WebKit 26.5 | Rolldown's memory starts at 128 MiB (was 1 GiB), 2 async threads | **sveltekit-3 alone: first page 200** (page done 28.0 s, Vite ready 10.8 s, 10 real threads, no warning), where 0.1.45 ended every time. In the walk, with nuxt and react-router still running, its web process ended again at the same step. The rest loaded. Mac: sveltekit-3 cold 16.9 s Chromium / 18.6 s WebKit (13.3 / 17.9 s on 0.1.42), nuxt works | **0.1.46** |
| 2026-10-07 | `0.1.45` (`de9b818`), RepoGo build 46 (`9e280d5b`+wt, with the iPad deep-link fix in `InspectorViewContent.swift`, uncommitted) | RepoGo, every example's port 5173–5186 opened in turn by `repogo://browser` deep links, fresh copies | iPadOS WKWebView, iPad Pro 11-inch (iPad8,1, 2018; RepoGo Debug); Chrome and WebKit skipped | — (the 14 Pro's run, on the iPad) | Three memory warnings stopped six idle sites in turn; nothing else ended. **sveltekit-3's web process ended at the same step** (12 s after Vite was ready, `[optimizer] bundling dependencies`, answering `GET /`). Starts slower than the iPhones (nest 15 s, next-app 16 s to ready) | **0.1.45** |
| 2026-10-07 | `0.1.45` (`de9b818`), RepoGo build 46 (`9e280d5b`+wt) | RepoGo, every example's port 5173–5186 opened in turn by `repogo://browser` deep links (each until its requests stopped for 5 s), fresh copies of the examples | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug); Chrome and WebKit skipped (a phone-only path) | Idle sites stop on a memory warning | The memory warning stopped six idle sites (idle 4–8 min), keeping the one in use. **sveltekit-3's web process ended twice anyway**, each ~1 s after Vite was ready, as it bundled its dependencies for `GET /`, the second time with nothing else running: its first page alone is past the 14 Pro's limit for a web process. The other 13 loaded (6 by RepoGo's in-browser bundler) | **0.1.45** |
| 2026-10-07 | `0.1.44` (`332e91d`), RepoGo build 46 (`9e280d5b`+wt) | RepoGo, every port 5173–5187 opened in turn with `repogo://browser?url=http://localhost:<port>/` deep links (a script, `devicectl --payload-url`), each until its requests stopped for 5 s; then sveltekit-3 again | iOS 27.0 WKWebView, iPhone Air (RepoGo Debug); Chrome and WebKit skipped (a phone-only path) | — (the release in RepoGo) | large-next-app reopen **7.4 s** with the store kept (1,439 entries) against 12.9–13.9 s on 0.1.43. 8 sites answered; 6 ports weren't the phone's (forwarded to the Mac). sveltekit-3 failed twice: a one-off `NetworkError` on a sync request to Swift, then its web process ended 9 s after a memory warning with **nine sites running** | **0.1.44** |
| 2026-10-07 | `0.1.43` (`082cfa7`), RepoGo build 46 (`9e280d5b`+wt, others' uncommitted work included) | RepoGo, the demo's 14 examples and large-next-app opened by hand after clearing the app's storage, read from the dev logs; 1–2 loads each, against the same projects' earlier loads in the logs | iOS 27.0 WKWebView, iPhone Air (RepoGo Debug); Chrome and WebKit: the 10-07 bench entries | — (the release in RepoGo) | nest 5.6 → **2.6 s** and react-router 5.3 → **2.7–2.9 s** to server ready; hono, express, sveltekit, sveltekit-3 unchanged; nuxt runs (3.8–4.4 s). large-next-app reopen **13.9 s** to the first page against 7.0–8.0 s on 10-06; sveltekit-3's web process ended twice on one load, not on the next | **0.1.43** |
| 2026-10-07 | `c19446d` clean (branch `shared-filesystem-shell`) vs the baseline `52189c3`; Nuxt WebKit A/B `52189c3` ↔ `c19446d` | Every example, `bun run bench`, cold + warm, 3 runs: the default path after plan 004's steps 1–3 | Chromium 151.0.7922.34, WebKit 26.5 (Playwright); iOS skipped | Shared files (opt-in), page-held files, `exec` | **84/84 ok.** Dev ready and first page within ~0.1 s of the baseline everywhere but Nuxt WebKit. Cold totals up to +0.6 s are in the install (registry downloads). Nuxt WebKit cold 13.0 → 30.8 s, but an old ↔ new A/B (2+2) gives both the same 5 s / 22 s first pages: not the change | — |
| 2026-10-07 | `4abced7+wt` → fix (`worker.js`: real threads for Rolldown only; bench harness `--ab shared`) | Every example, files in the session's worker vs held by the page's file holder (`sharedFiles`), both on a cross-origin isolated bench page; 2 runs per side, alternating | Chromium 151.0.7922.34, WebKit 26.5 (Playwright); iOS skipped | `sharedFiles` (plan 004) | **Found a hang, fixed:** Nuxt never finished its first page shared (Chrome 120 s timeout, WebKit 0/2): held files had given every run real threads, and Nitro's worker server can't be reached from one. After: Nuxt 8/8. **Shared costs Next.js:** next-app cold 6.1 → 6.9 s Chrome, 8.1 → 10.4–12.6 s WebKit. The rest within the spread | Fix shipped; shared stays opt-in |
| 2026-10-07 | `52189c3` clean (branch `shared-filesystem-shell`); SvelteKit 3 rerun `52189c3+wt` (bench harness only: `next.config.ts`, `scripts/bench.mjs`) | Every example, `bun run bench`, cold + warm, 3 runs: the baseline before the shared filesystem (plan 004) | Chromium 151.0.7922.34, WebKit 26.5 (Playwright, Apple M3 Pro); iOS skipped (by choice) | — (baseline) | **84/84 ok** once SvelteKit 3 opens isolated (it failed 6/6 on the unisolated bench page: harness gap, fixed). Cold medians: next-app 6.5 / 7.8 s, Nuxt 11.6 / 13.0 s, SvelteKit 3 12.5 / 14.8 s (Chrome / WebKit). Nuxt WebKit noisy (warm 12.7–28.3 s) | — |
| 2026-10-07 | `777b7a4` → `a5c8e8f`, isolated snapshot worktree | large-next-app, 4 MiB vs 1 MiB persistence batches; 2+2 alternating per engine, first + reopen | Chromium 151.0.7922.34, WebKit 26.5; iOS skipped | Smaller persistence chunks (`persistence-writes`) | No convincing reopen gain; Chrome 4.525 → 4.531 s, WebKit 5.977 → 5.811 s with overlapping spread. 16/16 HTML 200; WebKit fetch retries | No; branch `experiment/persistence-20261007` only, not merged |
| 2026-10-07 | `917e2bc+wt` (live shipped runtime; dirty files and after-run hashes in raw JSON) | large-next-app CPU profile, first start and reopen, one each | Chromium 151.0.7922.34; WebKit/iOS skipped | Repair profiling harness for current streaming host API | Both HTTP 200; traced first page 10.978 / 19.090 s. NodeFS transport self time about 4.7 / 12.9 s, including batched writes 0.379 / 5.905 s. Diagnostic, not a speed comparison | No runtime change |
| 2026-10-06 | `a63ea10+wt` (shipped runtime rebuilt from the tree; snapshot hashes in the section) | GitHub Next corpus after the compatibility fixes: Nextra portfolio, Contentlayer blog, shadcn template; then a Chrome-only regression pass | Chromium 151.0.7922.34, WebKit 26.5 (Playwright); iPhone 14 Pro, iOS 26.6, Runtime Lab (harness `7fa3e733e423`); Safari app skipped | Live ESM exports and star-export linking, command env/`cross-env`/bare `next`, webpack relativePath at `/`, Shiki/WorkerGlobalScope, simple-git stand-in, esbuild watch, `os.cpus()`, Sucrase call/default fixes | All three pass page + navigation checks in Chromium and on the iPhone (blog: the upstream hydration error native Node also gives). Plain WebKit deadlocks (same-host NodeFS XHR); with `--split-fs-host` both pass. Regression pass: all suites, 93 e2e, 39/42 demo (1 fails on a private-repo clone, 2 opt-in skipped) | Shipped files rebuilt, uncommitted; no tag |
| 2026-10-06 | `a63ea10+wt` | Contentlayer blog after loop-var import-shadow fix; functional screening, one run per engine | Chromium 151.0.7922.34, WebKit 26.5; iOS skipped | Fix Sucrase scope classification; concurrent CPU-reporting fix included | Both generate 13 documents. Chromium completes 4 checks cold and warm but flags an upstream hydration error (also on Node). WebKit returns `/` 200 then page load times out; not a full pass | Rebuilt; not released |
| 2026-10-06 | `a80b1ec+wt` (existing runtime/SDK changes; individual snapshot hashes below) | GitHub Next compatibility: Nextra portfolio, Contentlayer blog, shadcn template | Chromium 151.0.7922.34, WebKit 26.5; iOS skipped (initial desktop screening) | Updated desktop lab harness; upstream projects unchanged | shadcn renders and toggles theme in both; portfolio and blog blocked by commands, then filesystem/ESM failures after explicit `next dev` | No |
| 2026-10-06 | `fc86ae5+wt`, branch `experiment/swc-wasm-opt` (worktree `../runtime-swc-opt`; harness edits only, no runtime change) | Next 16.3.8's SWC: the published `@next/swc-wasm-nodejs` vs our build of the same transform, as is and after `wasm-opt` -O3/-O4/-Oz; pools of 1/2/4, small/mixed/large 32-file batches, 6 rounds rotated and reversed, one page per engine | chromium 151.0.7922.34, webkit 26.5 (Playwright, Apple M3 Pro); iOS skipped (desktop only, by choice) | Experiment only: a different Rust → Wasm toolchain/optimizer for SWC | **No faster build.** All 17,280 outputs per engine identical to Next's. `wasm-opt` cuts 31.6 → 23.5–24.4 MB but is within ±1% in Chromium and **4–5% slower** in WebKit; the published build stays fastest (WebKit large/1 warm 112 ms vs 126 ours, 131–132 `wasm-opt`) | No |
| 2026-10-06 | `7170c90+wt` (0.1.37 plus others' uncommitted work), A/B on webpack's `cache.type` in `worker.js` (lab cases `code-a62c5338` memory, `code-7861def9` filesystem) | Lab, large-next-app cold, warm, an edit (`src/app/page.tsx` heading), then two restarts; 4+4 runs, alternating memory, filesystem | iPhone 14 Pro, iOS 26.6, Runtime Lab; Chrome and Safari: the 0.1.2 desktop entry (TIMELINE 10-04 19:37) | Webpack's filesystem cache instead of memory, so a reopen skips unchanged module builds | **Filesystem: 0 of 4 finished**, the web content process died after the first page compiled in 3, the 4th never answered the first page; memory: 3 of 4 passed (cold 21.9–22.8 s, edit 1.66–1.73 s, restarts 6.9–7.1 s), one died at the warm reload | **No**: memory stays |
| 2026-10-06 | `7170c90` (0.1.37), A/B on `SWC_CACHE` staged from the same tree (lab cases `code-6c20408c` off, `code-9437e751` on) | Lab, large-next-app cold, warm, then **two restarts** on the same browser store; 2+2 runs, alternating off, on | iPhone 14 Pro, iOS 26.6, Runtime Lab (harness `8c12a6829ef3`); Chrome and Safari: the next-app entry below | SWC transforms kept in the OPFS store across starts | Restart **8.17 → 7.00 s** median (off 8.04–8.39, on 6.84–7.40, −14%); `GET /` 5.4–5.6 → 4.3–4.6 s; every restart hit all 658 transforms in 45–76 ms; cold 22.0–22.7 s both sides; store 180 → 194 MB of 256 | **0.1.37** |
| 2026-10-06 | `05d762b+wt`, A/B on `SWC_CACHE` in `worker.js` (runtime `124355726831` off → `b9cc2e0841fc` on) | next-app over `nodefs-serve` (`experiments/fs-store/desktop.mjs`): a first start, then a restart on the same profile; 5 runs per side, alternating | chromium 151.0.7922.34, webkit 26.5 (Playwright, Apple M3 Pro); iOS not yet | SWC's async transforms kept in the OPFS store by a hash of source and options (`swc-pool.js` `cache`), answered from it on the next run | Restart, all 384 transforms hit (read 30–134 ms, hashing 12 ms): WebKit **4.04 → 3.15 s** median (3.26–4.79 → 2.96–3.67), Chrome 2.76 → 2.95 s (2.44–2.99 → 2.58–3.41: no gain, its pool was busy only ~0.8 s). First start within the spread (one 23.5 s Chrome outlier on, one tab crash off) | Not yet: iPhone next |
| 2026-10-06 | `0.1.35` (`240d957`), RepoGo `e947819d` / `9e69042b` | RepoGo, large-next-app: first open after deploying, then a reopen; 1 run each, read from the dev logs (your own use, not a scripted run) | iOS 27.0 WKWebView, iPhone Air (RepoGo 2.0.0 (43) Debug); Chrome and Safari: the 10-05 cleanup entry | — (the release in RepoGo) | Reopen: Next ready **1.4 s**, first page **6.9 s** (`GET /` 5.4 s), as on 0.1.32 (6.5–7.3 s). First open after deploying: ready 2.7 s, first page 12.9 s (`GET /` 10.2 s; 7.6 s on 0.1.32) | **0.1.35** |
| 2026-10-05 | `49566d8+wt` (others' uncommitted runtime work included: `RUST_BUFFER` on, the page-API rewrite; bundler `be4c0ae96515`, node runtime `aba8505f04fa`) | Check after the repo cleanup: `bun run bench` every example, cold + warm, 3 runs; next-app WebKit A/B on `buffer.wasm`, 2+2 alternating; Lab next-app and react-counter cold + warm, 1 run; `bench:apis --phone`, 78 cases | chromium 151.0.7922.34, webkit 26.5 (Playwright, Apple M3 Pro); iPhone 14 Pro iOS 26.6, Runtime Lab rebuilt from the tree; real Safari skipped | — (verification) | Desktop **71/72 ok** (one WebKit next-app run timed out at 180 s); next-app WebKit cold 11.9 s median in the sweep, 8.4–9.9 s alone, `buffer.wasm` no factor (on 8.7/9.7, off 8.4/9.9 s). iPhone: next-app **passed**, cold 14.7 s (Next ready 7.1 s, first page 5.2 s), warm 0.78 s; react-counter cold 0.29 s; API bench 0 errors | — |
| 2026-10-06 | `49566d8+wt` | API microbench, 78 cases, 7 samples | ios-cold iOS 26.6, iPhone <device-id>, ios-warm iOS 26.6, iPhone <device-id>; desktop skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `29aa275`, branch `experiment/wasm-threads-swc` @ `fc86ae5` | SWC as Wasm threads (one instance, shared memory, rayon) vs N workers; 1/2/4, small/mixed/large batches, six rounds | chromium 151.0.7922.34, webkit 26.5, iPhone 14 Pro iOS 26.6 (Lab) | Experiment only, not merged | Threads slower: large batch at 4, 62 vs 35 ms Chromium, 85 vs 33 WebKit; iPhone best threaded 88 ms vs 81 for two workers, ~4× the memory | No |
| 2026-10-05 | `29aa275+wt`, A/B on `zlib-rs.wasm` (served vs removed) | A next-app copy calling `gzipSync`/`gunzipSync` (64 KB) at startup and on every render; first start + restart, 4 runs per side, alternating | chromium 151.0.7922.34, webkit 26.5; iOS skipped | `RUST_ZLIB` in a whole app | **No freeze**: Rust loaded on every start; medians on vs off, first start 3.99 vs 5.18 s Chrome, 4.61 vs 4.74 s WebKit; restart 2.54 vs 2.83 / 3.00 vs 3.54 s. Tab crashes and a cut-short pack hit both sides (not zlib) | Flag stays on |
| 2026-10-05 | `29aa275+wt`, A/B on `DIRECT_STORE` in `store.js` | large-next-app and next-app over `nodefs-serve` (`experiments/fs-store/desktop.mjs`): a first start, then a restart on the same profile; 2–13 runs per side | chromium 151.0.7922.34, webkit 26.5; iOS skipped | The runtime's thread reads the OPFS store itself (`store-file.js`), no file worker | Store reads 10–30 ms faster on a restart, but restart pages no faster (next-app 2.48 → 2.47 s Chrome, 2.90 → 3.25 s WebKit), first starts 1–2 s slower; 2 tab crashes in 15 runs (0 in 13 off, but the zlib entry shows crashes without it) | No: built, flag off |
| 2026-10-05 | `29aa275+wt`, `RUST_SHA256` on → off (runtime `572db9842456`) | `bun run bench`, every example, cold + warm, 3 runs; and next-app in real Safari, on/off alternating, 3 each | chromium 151.0.7922.34, webkit 26.5, Safari 26.6.2 (safaridriver); iOS skipped | `RUST_SHA256 = false` | next-app WebKit cold **19.4 → 7.9 s** (first page 4.0–4.4 s); real Safari first page on 68.5–78.1 s vs off 44.3–45.3 s; 71/72 ok (one WebKit tailwind timeout) | Flag off, not released |
| 2026-10-05 | `29aa275+wt` | SWC startup: 1/2/4 workers; small/mixed/large batches; six balanced rounds | ios-cold iOS 26.6 WKWebView, ios-warm iOS 26.6 WKWebView | Isolated experiment | iPhone: 2 workers fastest medians; mixed ~51ms vs 78–96ms at 4 | No |
| 2026-10-05 | `29aa275+wt` | SWC startup: 1/2/4 workers; small/mixed/large batches; six balanced rounds | chromium 151.0.7922.34, webkit 26.5 | Isolated experiment | Desktop: 4 workers faster for mixed/large batches | No |
| 2026-10-05 | `29aa275+wt` | Worker IPC: copy, transfer, SAB wait/waitAsync; 0B/4KiB/64KiB/1MiB; six rounds | ios-cold iOS 26.6 WKWebView, ios-warm iOS 26.6 WKWebView | Isolated experiment | iPhone: blocking SAB fastest; waitAsync ~0.52–0.66ms on nonempty payloads | No |
| 2026-10-05 | `29aa275+wt` | Worker IPC: copy, transfer, SAB wait/waitAsync; 0B/4KiB/64KiB/1MiB; six rounds | chromium 151.0.7922.34, webkit 26.5 | Isolated experiment | Desktop: large transfer beats clone; waitAsync slower in WebKit | No |
| 2026-10-05 | `29aa275+wt` | Worker IPC: copy, transfer, SAB wait/waitAsync; 0B/4KiB/64KiB/1MiB; six rounds | ios-cold iOS 26.6 WKWebView, ios-warm iOS 26.6 WKWebView | Isolated experiment | iPhone: blocking SAB fastest; waitAsync ~0.52–0.66ms on nonempty payloads | No |
| 2026-10-05 | `29aa275+wt` | Worker IPC: copy, transfer, SAB wait/waitAsync; 0B/4KiB/64KiB/1MiB; six rounds | chromium 151.0.7922.34, webkit 26.5 | Isolated experiment | Desktop: large transfer beats clone; waitAsync slower in WebKit | No |
| 2026-10-05 | `29aa275+wt` | Direct SyncAccessHandle vs production OPFS worker bridge, 4KiB/64KiB/1MiB; six alternating rounds | ios-cold iOS 26.6 WKWebView, ios-warm iOS 26.6 WKWebView | Isolated experiment | iPhone: direct 8× / 1.7× faster at 4/64KiB; 1MiB 48–55% slower; correctness passes | No |
| 2026-10-05 | `29aa275+wt` | Direct SyncAccessHandle vs production OPFS worker bridge, 4KiB/64KiB/1MiB; six alternating rounds | chromium 151.0.7922.34, webkit 26.5 | Isolated experiment | Direct 4KiB 6.6× Chrome / 10.6× WebKit; 1MiB regresses in WebKit | No |
| 2026-10-05 | `29aa275+wt` (runtime `bfd5a1944361`: Rust zlib, SHA-256 and Buffer on; others' uncommitted work included) | `bun run bench`, every example, cold + warm, 3 runs; then next-app WebKit A/B hiding each `.wasm`, 2 runs each | chromium 151.0.7922.34, webkit 26.5; iOS skipped | Rust modules on, as shipped to the demo | 36/36 ok per engine. **Regression: next-app WebKit first page 15.5–16.7 s** (6.1 s on 10-04, 4.4 s with the `.wasm` hidden); the cause is `sha256.wasm` loading mid-start (4.7 s without it). Chrome unaffected | No |
| 2026-10-05 | `29aa275+wt` | Isolated Rust/Wasm package FS vs equivalent JS and runtime; Next module-read replay, population included | chromium 151.0.7922.34, webkit 26.5; iOS skipped | Experiment only | Rust slower than equivalent JS; populate + read 315 Next files: ~1.04 vs 0.83 ms Chrome, 2.50 vs 1.03 ms WebKit (latest run) | No |
| 2026-10-05 | `29aa275+wt` | Isolated Rust/Wasm package FS vs equivalent JS and runtime; Next module-read replay, population included | chromium 151.0.7922.34, webkit 26.5; iOS skipped | Experiment only | Rust slower than equivalent JS; populate + read 315 Next files: ~1.04 vs 0.83 ms Chrome, 2.50 vs 1.03 ms WebKit (latest run) | No |
| 2026-10-05 | `29aa275+wt` | Isolated Rust/Wasm Buffer vs runtime and JS; 80 cases, 4 alternating rounds | chromium 151.0.7922.34, webkit 26.5; iOS skipped | Experiment only | 64 KB multibyte UTF-8: 5.02× Chromium / 10.12× WebKit; JS wins some searches; early-exit regressions | No |
| 2026-10-05 | `29aa275` → `29aa275+wt` | Rust zlib and SHA-256 wired into the runtime behind `RUST_ZLIB` / `RUST_SHA256` (both on), loaded in the background; in a worker, 2 runs per build, alternating | chromium 151.0.7922.34, webkit 26.5; iOS skipped | Feature flags, on | sha256 1 MB 2.0× Chromium / 1.3× WebKit; gzipSync 1 MB 2.9× / 2.1×; gunzipSync 1 MB 3.3× / 2.8×; all correct | Not yet |
| 2026-10-05 | `29aa275+wt` | Isolated Rust/Wasm SHA-256 vs runtime; 19 cases, 4 alternating rounds | chromium 151.0.7922.34, webkit 26.5; iOS skipped | Experiment only | See raw results and analysis below | No |
| 2026-10-05 | `29aa275+wt` | Isolated Rust/Wasm SHA-256 vs runtime; 19 cases, 4 alternating rounds | chromium 151.0.7922.34, webkit 26.5; iOS skipped | Experiment only | 64 KB SHA-256: 2.01× Chromium / 1.38× WebKit; 7.2 KB gzip Wasm; no median regressions in 19 cases | No |
| 2026-10-05 | `e2f3594+wt` | Isolated Rust/Wasm zlib vs runtime pako; 54 cases, 4 alternating rounds | chromium 151.0.7922.34, webkit 26.5; iOS skipped | Experiment only | 1 MB real-JS gzip: zlib-rs 2.66× Chromium / 1.95× WebKit; +0.33% output bytes; raw-inflate regressions | No |
| 2026-10-05 | `e2f3594+wt` | API microbench on the iPhone 14 Pro (Runtime Lab, `bench:apis --phone`), 78 cases, 7 samples, cold + warm | iPhone 14 Pro, iOS 26.6, WKWebView in Runtime Lab; desktop skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 7 path cases: validation of `bench:apis --phone`, not a measurement | iPhone 14 Pro, iOS 26.6, Runtime Lab; desktop skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | Isolated Rust/Wasm zlib vs runtime pako; 36 cases, 4 alternating rounds | chromium 151.0.7922.34, webkit 26.5; iOS skipped | Experiment only | See raw results and analysis below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 1 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 1 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 1 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 1 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 27 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `e2f3594+wt` | API microbench, 78 cases, 7 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `0.1.31` (`44b8c4a`) → `0.1.32` (`fd00bc0`) | RepoGo, large-next-app: first open after deploying, reopen, a cold open after clearing the device's cache, a reopen after force-closing the app; 1 run each | iOS 27.0 WKWebView, iPhone Air (RepoGo 2.0.0 Debug, pin `48c605e7`); Chrome and Safari: the rounds' own entries | Rounds 2–3 and the hand-rolled round, released | **Reopen 6.5 / 7.3 s** to the first page (9.7 s on 0.1.31, 16.4 s this morning); first open 7.6 s; cold after clearing the cache 18.7 s (23–24 s on 0.1.28/0.1.31) | **0.1.32** |
| 2026-10-05 | `fd00bc0+wt` | API microbench, 78 cases, 5 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `64a816b+wt` | API microbench, 78 cases, 5 samples | node v22.19.0, chromium 151.0.7922.34, webkit 26.5; iOS skipped | Benchmark harness | 0 errors; raw samples below | No |
| 2026-10-05 | `5bf8660` → `a511b54` → next | Micro-benchmarks, the API table (`apis.mjs`: every Node API in Node, Chromium and WebKit), large-next-app on the Mac (2+2) | Chromium 151 and WebKit 26.5 on the Mac (Playwright), Node 22.19.0 as the bar; iOS skipped (by request) | Round 3: answers keep their object, clean paths not re-resolved, rewrites from 8 KB kept; Next's disk copies batched (new NodeFS route); native hex/base64 decode/indexOf | stat 1.6–1.7×, readdir 1.7×, resolve 1.2–1.3×; reopen 5.88 → 5.43 s; hex 6–13× slower than Node → 0.8–1.8× | — |
| 2026-10-05 | `44b8c4a` (0.1.31) → `972f37f`, `a8590d2`, `f31853e`, next | Micro-benchmarks (7 runs) and large-next-app on the Mac (2+2 each) | Chromium 151 and WebKit 26.5 on the Mac (Playwright); iOS skipped (by request: micro-benchmarks on desktop for now) | Round 2: stat passthrough + lazy Stats dates; lazy WebKit stacks; kept Sucrase rewrites; native base64; warm batch skips the store's answers. Deferred disk copies tried and reverted | Micro: stat 1.3×, errors 1.4× (WebKit), reopen compile 128 → 3 ms, base64 60×. Mac reopen 6.50 → ~5.8 s | — |
| 2026-10-05 | `40fcc50` → `26533e4` (+ Accept-Encoding kept) | Micro-benchmarks (Chromium, WebKit), large-next-app on the Mac (Chromium 2+2) and in the lab on the iPhone Air (2+2, then 3+2) | Chromium 151 and WebKit 26.5 on the Mac (Playwright); iOS 27.0, iPhone Air (Runtime Lab) | Round 1 of the line-by-line review: resolution, readdir, lookups, pack LRU, warm save | Micro 3–6× (resolve, readdir), Mac reopen 7.18 → 6.70 s; **iPhone: no measurable change** (restart 9.2–9.9 → 9.1–9.8 s). Dropping Accept-Encoding made the iPhone **slower** (warm 1.0 → 1.3 s): reverted | — |
| 2026-10-05 | `8b8f357~1` → `8b8f357` | Lab, large-next-app cold, warm, restart, 2+2 runs; and Chromium on the Mac, 2+2 (profiled) | iOS 27.0 WKWebView (Runtime Lab), iPhone Air, every run from thermal state 0; Chromium 151 on the Mac (Playwright); Safari skipped | UTF-8 through TextEncoder/TextDecoder in Buffer; no Error for a missing entry looked up without throwing | iPhone: cold **20.5 → 17.6 s** (−14%), restart **13.2 → 10.0 s** (−24%). Mac: cold 15.1 → 12.7 s, reopen 9.2 → 7.4 s | 0.1.30 |
| 2026-10-05 | — (native Node, not the runtime; `b9df996` checked out) | large-next-app cloned fresh, `next dev` on the Mac, cold and reopen, 3 webpack cold + 2 of each other | macOS, Apple M3 Pro, Node 22.19.0; no browser (native Node) | — (comparison with the iPhone) | To first page: webpack **3.9 s** cold (6.6 s the very first run), 3.8 s reopen; Turbopack **1.7–1.9 s**. The iPhone Air on the runtime: ~21–24 s cold, 10.4–14.7 s reopen | — |
| 2026-10-05 | `89ad201` (0.1.28), A/B on `STORE` | Lab, large-next-app cold, warm, restart; 2+2 runs (plus an earlier baseline) | iOS 27.0 WKWebView (Runtime Lab), iPhone Air; **thermal state 2 for most runs**; Chrome and Safari not rerun | The OPFS store, at 0.1.28 | Restart 25.7 → **21.9 s** (median, −15%), store faster in both pairs; blocking Swift calls ~1,020 (13–19 s) → 234 (5.5–6.0 s). A hot phone: not comparable to the 15:24 runs | 0.1.28 |
| 2026-10-05 | `0.1.26` (`5bf6a00`) → `0.1.27` (`db5b508`) → `0.1.28` (`e492304`) | RepoGo, large-next-app opened, RepoGo restarted, opened again; 1 run per tag | iOS 27.0 WKWebView, iPhone Air (RepoGo 2.0.0 Debug, codev2 `c9d635cb`+wt); Chrome and Safari: the desktop check below, rerun on `0.1.28` | The OPFS store; 0.1.28 opens it at mount, before RepoGo's first reads | Reopen, first page done **16.4 → 10.4 s** (−37%); server ready 5.7 → **1.9 s**; blocking Swift calls 320 (6.1 s) → 138 (0.7 s). 0.1.27 didn't help (18.7 s): the warm batch ran before the store opened | **0.1.28** |
| 2026-10-05 | `13c64e3`+wt, A/B on `STORE` in `worker.js` | Lab, large-next-app cold, warm, then **restart** (the runtime started again on the same browser store), 2+2 runs | iOS 27.0 WKWebView (Runtime Lab), iPhone Air; Chrome 151 and Safari/WebKit 26.5 on the Mac as a functional check (next-app, no baseline) | Installed packages' NodeFS answers kept in OPFS (`store.js`): read through SharedArrayBuffer + Atomics from a file worker with a SyncAccessHandle | Restart **23.8 → 14.0 s** (median, −41%); blocking Swift calls 1,083 → ~290; cold unchanged (23.2 → 21.5 s, within the spread). Lab's baseline had no warm batch (see entry) | 0.1.27, fixed in 0.1.28 |
| 2026-10-05 | `13c64e3` | Lab, one file read from a worker, 2 runs | iOS 27.0 WKWebView (Runtime Lab), iPhone Air; Chrome and Safari skipped (measured earlier at `1df6e6c`) | OPFS + SharedArrayBuffer/Atomics vs sync XHR | 4 KB: 1.49 → <0.02 ms; 1 MB: 2.61 → 0.06 ms (>75× / ~45×); same shape as the 14 Pro | No (experiment) |
| 2026-10-05 | `d43f93f` | Lab, large-next-app (Next 16.3.0, its own site) cold + warm, 1 run per phone | iOS 26.6, iPhone 14 Pro and iOS 27.0, iPhone Air (Runtime Lab); Chrome and Safari skipped | — (first large-next-app numbers) | Both pass. Cold **28.8 s** (14 Pro) / **22.8 s** (Air); warm 1.3 / 1.1 s. First page's compile is most of it: 18.3 / 15.4 s | — |
| 2026-10-05 | `0.1.24` (`56af44d`) | RepoGo, Next load: next-test-app on port 5184, cold, 1 run (baseline) | iOS WKWebView, iPhone Air (RepoGo 2.0.0 (43) Debug); Chrome and Safari skipped (a RepoGo load) | — (baseline before the fs and compile-cache work) | Server ready **4.7 s**; first page **13.9 s** (8.8 s compile); 893 blocking Swift calls, 6.6 s; 16.4k failed `stat`s | — |
| 2026-10-05 | `60e9aef`+wt | sveltekit on the runtime (`bun run bench`, 3 runs, cold + warm) | Chrome 151 and Safari/WebKit 26.5 (Playwright); iOS not yet | — (first SvelteKit numbers) | Chrome cold **3.1 s**, warm 2.3 s; WebKit cold 3.6 s, warm 3.2 s (WebKit warm misses the package cache); edit → reload 0.3–0.4 s | — |
| 2026-10-05 | `3fb9e41` → `029cf69` | RepoGo, Next load (04:29 → 04:48) | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug) | Bind the site's port before loading the runtime's page (`listen` hook) | Runtime page 3.2 → **0.08 s**; server ready ~8 → **~4 s** and first page ~14 → **~10 s** after opening the project | **0.1.21** |
| 2026-10-05 | `1df6e6c` → `3fb9e41` | RepoGo, Next load (04:06 → 04:29) | iOS 26.6 WKWebView, iPhone 14 Pro (RepoGo Debug) | `.next` misses answered in the worker | First page 7.0 → **6.0 s**; failed checks to Swift 788 → 50; sync round trips 6.7 → 3.9 s | **0.1.20** |
| 2026-10-05 | `1df6e6c`+wt, A/B on `cached.js` | Lab, Next cold start, 2+2 runs | iOS WKWebView (Runtime Lab), iPhone 14 Pro | `.next` misses answered in the worker | Cold 19.9 → **18.8 s** (−1.1 s) | **0.1.20** |
| 2026-10-05 | `1df6e6c`+wt | Lab, one file read from a worker | iOS 26.6 WKWebView (Runtime Lab), iPhone 14 Pro; Chrome 151 and Safari/WebKit 26.5 on the Mac (Playwright) | OPFS + SharedArrayBuffer/Atomics vs sync XHR | 4 KB: 2.00 → <0.02 ms; 1 MB: 3.56 → 0.08 ms (40–100×) | No (experiment; lab now supports OPFS) |
| 2026-10-04 | ≈`8b7e5ed`+wt (not recorded), A/B on `cached.js` | Lab, Next cold start, 2+2 runs | iOS WKWebView (Runtime Lab), iPhone 14 Pro | Whole node_modules tree in one call | Cold 20.3 → **18.3 s** (−2.0 s); smaller in RepoGo (stored answers) | No (risk for big projects) |
| 2026-10-04 | `a672bd3`+wt | Mac, every demo app | Chrome 151 and Safari/WebKit 26.5 (Playwright); no iOS | — (first benchmark) | Baseline; Svelte fails in WebKit; WebKit warm runs miss the package cache | — |

`+wt` means the working tree had uncommitted changes when it ran (the entry below says which). `A → B` is the
baseline and the change, both measured.




---

## 2026-12-27 — Homepage repo compatibility

One fresh Playwright context per repo and affected build, Chromium 151.0.7922.34
then WebKit 26.5 on an Apple M6 (Darwin 27.2.0). No iPhone run. The demo on
port 3000 used the runtime from `bun run ship` (Bun 1.3.10), default flags.
Ran `node scripts/try-repos.mjs --record` from apps/demo, then with `--webkit`,
using separate output folders. The script dates results in UTC (Dec 28).
Reports in `2026-12-27_19-54-00_homepage-repos.json` include the previews, errors
and console excerpts. These are startup checks on default branches with live
downloads and changing caches. Android and Xcode builds were active during
the final WebKit run. Tailwind showed a slow-load notice before it rendered.
Seconds include clone and install. No speed comparison, profiling or claim
about the active WASM kernels.

Runtime `3d5dc6a+wt` throughout. An unrelated editor change was present.
The original artifact stayed in use while source edits began. The table gives
Chromium / WebKit seconds per attempt, in build order. Dashes mean no run.
The first four build headers give runtime.js SHA-256 prefixes. Revisions
identify upstream default branch heads observed during the checks. The demo
cloned the default branches without pinning them.

| Repo | HEAD | 938dc08d30a0 | d624a745bf74 | 01ba60cd83b7 | 5dcc154d9f4b | Final worker |
|---|---|---|---|---|---|---|
| vercel/nextjs-portfolio-starter | 90cfee0 | 22 / 14 | — | 13 / 15 | — | 13 / 23 |
| timlrx/tailwind-nextjs-starter-blog | b45bef6 | 58 / 54 | — | **404 at 37** / 45 | 26 / 43 | 40 / 102 |
| shadcn-ui/next-template | d117bd0 | 15 / 20 | — | 15 / 15 | — | 15 / 23 |
| leerob/next-mdx-blog | 157011b | **failed 6 / 10** | **500 at 10 / 18** | 9 / 13 | — | 10 / 21 |
| vercel/next-app-router-playground | b5c0f7e | 20 / 28 | — | 12 / 20 | — | 15 / 30 |
| sveltejs/realworld | df79670 | 7 / 11 | — | 6 / 7 | 6 / 7 | 7 / 6 |
| antfu-collective/vitesse-lite | 0b35297 | 24 / 20 | — | 14 / 12 | 8 / 12 | 12 / 12 |

- Baseline version `b4c3e4f0eb83` failed before the MDX blog listened. Next
  16.5.3 requested a native TypeScript 7.1.2 binary. Using Next's config
  reader (`2d8b23cb35d4`) exposed a second failure in manifest evaluation.
  Supporting parameterized `vm.compileFunction` (`6556722bb893`) rendered the
  example posts. This does not implement native type checking.
- The original checker counted Tailwind's custom 404 as success. Its console
  showed a missing `contentlayer/generated` followed by GET / 404. The checker
  now rejects these root failures. On `2db673b90342`, the dev plugin waited
  for the first Contentlayer result. Both runs showed Latest and its first post,
  HTTP 200. The check cannot rule out every timing issue. Both still
  reported the hydration warning seen on Node in the October 6 checks.
- With the same build, Vitesse Lite showed its Vue starter and no longer
  logged `spawn open ENOENT`. A Buffer deprecation warning remains.
- Additional interaction check on the playground (Next 16.4.0-canary.12).
  Click Open from the homepage, open Menu, choose Nested Layouts and look
  for the All (9) heading. Chromium passed. WebKit showed the server HTML
  but the menu did not open and the heading timed out after 40 s. A request
  trace showed a background React error aborting main-app.js. After forwarding
  worker errors to process listeners, WebKit opened the menu and reached
  Nested Layouts without a page exception. Next still logged development
  validation and cache errors. The last two builds share runtime.js. The
  final worker.js SHA-256 prefix is `3ddd94c38f7b`, version `4d97668607f9`.

## 2026-12-27 — memory-directory-index on the Next demo

[Finding and reproduction](../performance/findings/memory-directory-index.md). M6 Mac, 32 GB,
Darwin 27.2.0, Node 24.22.3, Bun 1.3.10. Playwright Chromium 151.0.7922.34 and WebKit 26.5.
No phone release or iOS run. Other activity uncontrolled, another dev server present.

`d1b24a1+wt` on both sides with existing editor work and probes, profiler, test and notes in progress.
Baseline B is that commit's runtime.js (`a3c290cdb024`, node version `10519e2331cf`).
C changes the two directory scans in packages/node/src/memory.js and the generated bundle
(`938dc08d30a0`, version `b4c3e4f0eb83`). The new iterator checks the separator, prefix and depth
before extracting a name. Both implementations are JavaScript, with no persistent index or new flags.
For demo runs, only runtime.js intercepted, other assets identical, including buffer.wasm
`c105a0a58e56`, zlib-rs.wasm `3e7ac6903a0d`, sha256.wasm `6f9f6163a0e9`.
No claim about which WASM kernels ran. The microbench needs none.

### Browser directory operations

`node benchmarks/micro/memory-directories.mjs <B> <C>`. Fresh pages in B/C/B/C order per
engine, Chromium first, seven samples per case after ≥150 ms warmup, 30 ms target. Fixed 16 children,
16/2048/8192 total files. Medians per page in µs. Raw `2026-12-28_00-39-23_memory-directories.json` (UTC).

| Case | Chromium B | Chromium C | WebKit B | WebKit C |
|---|---|---|---|---|
| List, 16 | 2.56 / 2.73 | 2.93 / 2.74 | 2.31 / 1.90 | 2.49 / 2.11 |
| List, 2048 | 41.72 / 40.35 | 14.89 / 16.99 | 27.65 / 41.40 | 9.88 / 7.78 |
| List, 8192 | 158.28 / 181.29 | 55.77 / 46.03 | 139.31 / 114.73 | 29.29 / 37.39 |
| Existing write, 8192 | 0.215 / 0.254 | 0.222 / 0.179 | 0.183 / 0.133 | 0.168 / 0.152 |
| Create + unlink, 8192 | 67.78 / 68.01 | 65.35 / 53.67 | 84.03 / 84.47 | 75.94 / 89.04 |
| Seed + list, 8192 | 12907 / 12593 | 14385 / 13115 | 5510 / 5407 | 4371 / 4440 |

Large listings improved in all pairs. The smallest case was slightly slower and Chromium
seed + list rose in both pairs. There is no new insertion or deletion work. The reason for
the seed difference is unknown. No sustained mutation slowdown established.

### Demo load and edit

`bun run bench next-app --runtime <snapshot>` with `bun run demo`, Next 16.3.8,
package-lock.json SHA-256 prefix `b6fc17151e14`. One cold and one warm open per context,
live registry, alternating B/C. Page column is from server ready to iframe load including
compilation. Total starts at navigation. All values in ms. Raw `2026-12-27_<time>.json` (local).

| Time | Engine | Build | Cold page | Total | Edit | Warm page | Total | Edit |
|---|---|---|---:|---:|---:|---:|---:|---:|
| 19-40-09 | chromium | B | 2364 | 5561 | 300 | 2335 | 3745 | 379 |
| 19-40-20 | chromium | C | 2235 | 5009 | 294 | 2011 | 3519 | 294 |
| 19-40-30 | chromium | B | 2848 | 5634 | 367 | 2590 | 4232 | 312 |
| 19-40-41 | chromium | C | 2298 | 4796 | 318 | 2099 | 3574 | 273 |
| 19-40-50 | chromium | B | 2050 | 4538 | 256 | 2351 | 3684 | 296 |
| 19-40-59 | chromium | C | 1984 | 4383 | 250 | 1915 | 3269 | 278 |
| 19-41-08 | webkit | B | 3123 | 5867 | 327 | 2355 | 4298 | 284 |
| 19-41-20 | webkit | C | 2485 | 5013 | 279 | 2464 | 5104 | 273 |
| 19-41-32 | webkit | B | 3165 | 6028 | 310 | 2445 | 4885 | 286 |
| 19-41-44 | webkit | C | 2640 | 5261 | 353 | 2413 | 5182 | 279 |

Chromium 3+3. All loads and edits passed with four snapshot hits per pair of opens and
47 cache hits warm. Median page phase 2364 → 2235 ms cold (−5.5%), 2351 → 2011 ms warm
(−14.5%). Median navigation totals 5561 → 4796 ms cold and 3745 → 3519 ms warm. All three
pairs improved for both phases and totals, but the cold ranges overlap. Cold install also
fell from 1767 to 1595 ms. Warm edits 312 → 278 ms. The previous swc-install-reuse run on
the same machine had much slower totals even for this baseline, so compare within this run.

WebKit 2+2. All passed with two snapshot hits and zero reported cache hits even warm.
Median cold page 3144 → 2562.5 ms, total 5947.5 → 5137 ms. Warm page 2400 → 2438.5 ms,
total 4591.5 → 5143 ms. Warm install alone rose 1378 → 1912 ms (1202/1554 → 1860/1964).
Both warm totals got worse. The page phase moved in opposite directions across the two pairs.
The timing does not isolate the cause of the install difference. No WebKit warm win claimed.

### Exploratory profiles

[Profile script](../experiments/profile/example.mjs), one cold Chromium session per build,
B before the trial, C after all timing runs. Two snapshot requests each. Raw UTC files
`2026-12-28_00-38-09_next-profile.json`, `2026-12-28_00-41-56_next-profile.json` and
matching `-trace.json` files. Traced through install, first page and edit. The busiest dedicated
worker's inclusive memory readdir samples were 356 → 96 ms. The new child scan accounted for
89 ms within C. Total non-idle/non-program samples on that worker were 4613 → 3253 ms,
renderer main 409 → 262 ms. These are diagnostic samples. B had a 10.8 s session start vs 0.33 s
for C, and the demo and machine had warmed up. Do not compare traced load times or attribute
the whole worker difference to this change. No process CPU, blocked time, heap, GC allocation
volume or idle wakeup measurement. The scan remains linear.

### Compatibility

From apps/demo, `node scripts/try-repos.mjs shadcn-ui/next-template sveltejs/realworld --record`
and again with `--webkit`, distinct `--out test-results/try-repos/dirs-<engine>` directories.
One cold launch per default branch per engine on C. Both showed content in Chromium (24 / 8 s)
and WebKit (22 / 12 s). These are compatibility checks only. The first Chromium repo overlapped
the Node suite. Raw summary `2026-12-28_00-42-36_directory-repos.json` (UTC).
All four directory tests passed. The Node suite had 261 passes, 3 skips and the same three
failures as the preceding build (detached buffers, service worker navigator mock, ReadableStreamTee).
Keep the filtered scan. No release or deployment.

## 2026-12-27 — swc-install-reuse

[Finding and commands](../performance/findings/swc-install-reuse.md). M6 Mac, 32 GB, Darwin 27.2.0,
Node 24.22.3, Bun 1.3.10, Playwright Chromium 151.0.7922.34 and WebKit 26.5. Browser-only installer,
iOS skipped. Both builds at `7f8a33e+wt` with an existing demo editor edit and local probes.
B reproduces HEAD (runtime.js SHA-256 prefix `d04dd0d38806`, node version `750625725b21`).
C changes packages/node/src/install.js and the generated runtime.js (`a3c290cdb024`, version
`10519e2331cf`). Test and measurement files were edited during the run. No runtime flag changes.
The fixture is apps/demo/examples/next-app, Next 16.3.8, package-lock.json `b6fc17151e14`.

### Demo first page

`bun run bench next-app --runtime <snapshot>`, alternating B/C, 3+3 Chromium then 2+2 WebKit.
Each pair of cold and warm loads used a fresh browser context then the same context. Live registry,
local dev server. First baseline included early demo asset requests. Other activity and network
latency uncontrolled. Each JSON is `2026-12-27_<time>.json` in this folder (local time).
All passed including edits. Each reported four runtime.js snapshot hits in Chromium and two in WebKit.
Only runtime.js was intercepted. Other runtime assets were identical, including buffer.wasm
`c105a0a58e56`, zlib-rs.wasm `3e7ac6903a0d` and sha256.wasm `6f9f6163a0e9`. Installer uses
JS, Web Crypto and DecompressionStream. No claim about WASM kernel execution or transform speed.

| Time | Engine | Build | Cold install ms | Cold page ms | Edit ms | Warm install ms | Warm page ms | Edit ms |
|---|---|---|---:|---:|---:|---:|---:|---:|
| 19-27-44 | chromium | B | 3439 | 9530 | 421 | 1019 | 6157 | 447 |
| 19-28-26 | chromium | C | 2092 | 7078 | 423 | 1055 | 5821 | 386 |
| 19-28-41 | chromium | B | 1976 | 6766 | 426 | 1230 | 5785 | 434 |
| 19-28-55 | chromium | C | 1999 | 7623 | 406 | 984 | 6047 | 452 |
| 19-29-10 | chromium | B | 1908 | 6547 | 428 | 960 | 5788 | 441 |
| 19-29-25 | chromium | C | 2096 | 6728 | 381 | 728 | 4283 | 367 |
| 19-29-37 | webkit | B | 1927 | 8402 | 457 | 1411 | 6544 | 459 |
| 19-29-58 | webkit | C | 1717 | 6915 | 403 | 1373 | 5923 | 342 |
| 19-30-12 | webkit | B | 1661 | 6700 | 413 | 1359 | 5719 | 366 |
| 19-30-26 | webkit | C | 1796 | 6429 | 366 | 1514 | 6097 | 424 |

Chromium medians, cold install 1976 → 2092 ms and total 6766 → 7078 ms, warm install
1019 → 984 ms and total 5788 → 5821 ms. 47 cache hits on every warm install. WebKit reported
zero hits even warm. Its medians (midpoint) were cold install 1794 → 1756.5 ms, total 7551 → 6672 ms,
warm install 1385 → 1443.5 ms, total 6131.5 → 6010 ms. Spreads overlap. No clear page win.
The older October child-idle-quiet run recorded compatibility on another machine, so it is
not a matched baseline.

### Isolated cached install

To separate registry variance from the changed step, [next-install.mjs](micro/next-install.mjs)
primes tarballs and metadata once from npm, then times only install on a fresh in-memory tree in
a new Chromium page each time. Uses the browser Cache API and the same fixture and bundles as above.
Page main thread, no dev server startup, SWC compilation or app execution. Chromium only, since
WebKit's demo runs reported zero cache hits. Raw `2026-12-28_00-30-41_next-install.json` (UTC).
Alternating B/C five times, ms:

| Build | Samples in order | Median |
|---|---|---:|
| B | 537.3, 536.9, 615.0, 515.2, 514.6 | 536.9 |
| C | 492.4, 504.6, 497.8, 476.8, 478.7 | 492.4 |

Every install made two SWC archive cache lookups on B and one on C. The installed Next-local
wasm_bg.wasm SHA-256 began `e205a5ede641` in all ten runs. Median reduction 44.5 ms (8.3%).
No measurements of process CPU, blocking, memory, GC, energy or idle wakeups. Retaining the
unpacked compiler until replacement placement may change peak memory.

### Compatibility

`node scripts/try-repos.mjs leerob/next-mdx-blog` from apps/demo, then with `--webkit`.
One cold open per engine on C, then on B to check the failure. The default branch failed on both
builds before listening, unable to resolve `@typescript/typescript-darwin-arm64`. Chromium and
WebKit respectively took 10/8 s on C and 6/8 s on B to report failure, not load timings.
Raw summary `2026-12-28_00-31-18_swc-repos.json` (UTC), reports in demo test-results/try-repos.
No evidence that this repo used the duplicate SWC path. The 12 install tests passed. Node unit
suite on C: 260 passed, 3 skipped, 3 failed. A clean source archive of B with the same dependencies
had the same failures (detached buffer, service worker navigator mock and ReadableStreamTee),
257 passed and 4 skipped. Keep the change for the measured install saving only. No release.

## 2026-11-24 — large-next-app on Android, Runtime Lab for Android: cold 25.4 s on a Pixel 11 Pro

Exploratory, 1 run per device. The first time the runtime ran on Android, in a new harness: `apps/android`, Runtime
Lab's twin (a Kotlin loopback server with NodeFS's routes, the outbound fetch, and two WebViews: the runtime's
`host.html` and the site). Same case for both devices, staged with `lab.mjs stage --install` on the M6 MacBook Pro:
`code-d2a16607` (large-next-app at its desktop working tree, runtime snapshotted from `720635e`; runtimeHash `c636d10c863e`),
check `title` contains "large-next-app". Each run gets a fresh WebView profile. Raw reports: the case's `runs/` folder on
that Mac (`code-d2a16607-62bfea71` emulator, `code-d2a16607-e9969c5f` phone).

| | Pixel 11 Pro (Android 17, 7 cores to the app, thermal 1 "light") | Pixel 11 emulator (Android 17, 4 cores, M6 host) |
|---|---|---|
| Unpack 302 MiB pack | 5.5 s | 2.1 s |
| `next dev` ready (`next-prepared`) | 8.2 s | 1.5 s |
| First `GET /` | 13.9 s | 3.8 s |
| Cold: start of host page → check passed | **25.4 s** | 6.3 s |
| Warm reload → check passed | 2.4 s | 0.8 s |

- **Not cross-origin isolated.** WebView 158 gives `crossOriginIsolated: false` and no `SharedArrayBuffer` despite COOP
  and COEP on the runtime's page, so the OPFS store is off (`fs-store` "needs a cross-origin isolated page") and the
  worker reads every file by synchronous XHR (no relay). The iPhone path keeps the store.
- **Two ports are required.** With the site and the runtime on one port, the site's 6 JS chunk requests (Chrome's
  per-host limit) waited on the runtime while its worker needed a 7th connection for NodeFS: a deadlock until the
  harness's 180 s timeout. The runtime's page now has its own port.
- **Chrome is isolated (engine `chrome`, `--chrome`).** The same Lab with the runtime's page in Chrome 145.0.7632.218
  (the site in a `credentialless` iframe, the app serving from a foreground service): `crossOriginIsolated: true`, the
  OPFS store open (274 hits, 507 puts in the cold run). Emulator, 1 run each: 6.84 s cold / warm failed on a hydration
  warning the harness caused (its agent script first in `<head>`, `code-d2a16607-ee39a1cb`); after moving it before
  `</head>`, **6.71 s cold, 0.50 s warm, no errors** (`code-d2a16607-356b13f0`), against WebView's 6.27 / 0.80 s. On the
  **Pixel 11 Pro, 1 run** (`code-d2a16607-13da6c4d`, phone idle on its home screen, thermal 0): Next ready 3.5 s (WebView
  8.2 s), `GET /` 12.3 s (13.9 s), **cold 17.5 s (WebView 25.4 s), warm 1.26 s (2.36 s)**, no errors. An earlier try was
  stopped while the phone was in use: Android didn't let the app bring Chrome to the front.
- **The app's file server, then a restart (same day, Pixel 11 Pro, Chrome, 1 run per step, alternation not done).**
  Server time per NodeFS op added to the report (`serverStats`). Baseline `code-d2a16607-*` (instrumented, debuggable
  build): server 4.07 s handling + 1.09 s writing for ~1,080 requests (a `stat` ~1.4 ms); the runtime blocked 7.08 s on
  625 sync XHRs; cold 17.6 s. **Step 1, the app not debuggable and AOT-compiled** (`cmd package compile -m speed`;
  cases now go through the app's external files folder instead of `run-as`): server 1.84 s, runtime blocked 5.33 s,
  **cold 15.3 s**. **Step 2, server code** (project root resolved once, packs read into one exact buffer, no
  floating-point mtime formatting, buffered writes): packs 2× faster (`pack-folder` 424 → 220 ms), server 1.63 s, but
  cold 15.9 s, within one run's noise: no page gain shown. What remains is Chrome's own cost per sync XHR (~6 ms beyond
  the server). **Restart phase added** (runtime stopped, the page reloaded on the same origin: OPFS and the runtime's
  read list kept): cold 16.2 s, warm 1.04 s, **restart 8.5 s** (Next ready 2.05 s, `GET /` 5.1 s; sync XHRs 156 / 1.11 s
  against 624 / 5.9 s cold; store reopened with 1,534 entries, 150 MB), `code-d2a16607-5e2d4932`. The first restart
  try hung: the old page's long poll took the new page's first request (fixed: polls carry a page ID).
- **Not comparable with the iPhone Lab numbers** above (different harness, no OPFS, first run). The phone copied the
  case over Wi-Fi through an adb tunnel (28.6 s), outside the timed run.

---

## 2026-10-22 — A child's idle quiet, 3 s → 300 ms: node unit suite 36.1 → 11.2 s

Finding: [`child-idle-quiet`](../performance/findings/child-idle-quiet.md). Baseline `720635e` (shipped `runtime.js`
sha256 `2828fc77e389…`), change `720635e`+wt: `packages/node/src/page-work.js` (new), `runtime.js`, `natives.js`,
`timers.js`, `test/liveness.test.mjs` (shipped `runtime.js` `d04dd0d38806…`). M3 Pro, macOS 26 (Darwin 25.6.0).

**Why the suite took 36 s:** `test/liveness.test.mjs` alone took 35.9 s, the suite's wall time (files run in
parallel); its slow tests took 3.06 s or multiples, the 3 s quiet a child waits before it ends. `node-eval` took
21.7 s for the same reason. Under Node, `clearNodeTimeout` took Node's timer objects for setImmediate handles and left
cleared timers running (browser timer ids are numbers, unaffected), which kept the test process open ~9 s more once
the quiet was short.

**Unit suite** (`bun run test node`, Node 22.19.0, Bun 1.3.11, sequential runs, nothing else running):

| | run 1 | run 2 | run 3 | tests |
|---|---|---|---|---|
| `720635e` | 36.2 s | 36.2 s | 36.1 s | 262: 259 pass, 3 skipped |
| change | 11.2 s | 11.2 s | 11.2 s | 265: 262 pass, 3 skipped (3 new) |

One run of the change's `unit.test.mjs` alone failed while the demo bench ran beside it; its log was overwritten
before it was read, so which test is unknown. The file passed in 5 runs after it under the same load.

**Node's own tests** (`cd packages/node && node test/node-suite.mjs child worker process timers --concurrency 8
[--browser webkit]`), baseline then change, one run each, the shipped `runtime.js` swapped (the JSON's `runtime`
field says `880211c8ef69` for both for that reason):

| | Chromium 151.0.7922.34 | WebKit 26.5 |
|---|---|---|
| pass | 81 → 83 | 79 → 82 |
| timed out | 15 → 13 | 12 → 7 |
| crashed | 0 → 0 | 6 → 6 |
| wall | 147.7 → 80.1 s | 134.1 → 71.0 s |

No pass became a failure. New passes: worker-uncaught-exception (both), worker-terminate-null-handler (Chromium),
worker.js and worker.mjs (WebKit, crashed before). process-warnings and worker-memory now fail instead of timing out;
two WebKit timeouts (worker-messaging-errors-timeout, worker-nexttick-terminate) became page crashes. Raw:
`2026-10-22_13-02-53` → `13-06-27_node-suite-chromium.json`, `13-05-07` → `13-07-38_node-suite-webkit.json`.

**Demo examples** (`bun run bench --browser all`, baseline by `--runtime /tmp/base/node` holding the committed
`runtime.js`, then the change; one run each, cold then warm): all 16 examples ok in both browsers on both sides. A
breakage check, not a timing: one run, not alternated, and the baseline's first Chromium examples overlapped unit
runs (astro cold 43.3 s). WebKit react-router cold 11.7 → 24.7 s, one run. Raw: `2026-10-22_08-37-29.json` (baseline),
`2026-10-22_08-49-09.json` (change). An earlier baseline that day, interrupted, had next-app (`Failed to fetch`),
nuxt (`@rollup/rollup-darwin-arm64`) and react-router (`lightningcss.darwin-arm64.node`) fail on the committed
runtime; all three ran in the later pair.

`bun run test node-browser`: 93 of 93 with the change. Not measured: CPU, phone, RepoGo, REPOS.md.

## 2026-10-10 — sveltekit on the iPhone Air, 0.1.66: **loads in 1.86 s**

**What ran:** runtime `0.1.66` (`6494956`), RepoGo Debug of `9e5ef646`+wt (pin 0.1.66; other sessions' uncommitted
RepoGo work in it), deployed 19:07 EDT; deploy log `Runtime: … @ 0.1.66`. iPhone Air, iOS 27.0. Chrome and Safari
skipped: the demo hands its files over in memory and never takes NodeFS's async route that failed.

**How:** `node scripts/repogo-bench.mjs sveltekit --device <device-id>`, one open, the copy left by the
clean 0.1.65 rerun (port 5186; its packages already cached). Raw: `2026-10-10_23-08-16_repogo-0.1.66.json`.

**Observed:** server 1.0 s, page 1.86 s, 78 requests by 15 s. The node log since the deploy has no `Cannot use
relative URL` line and no exit on port 5186. On 0.1.65 the same site exited at Vite's start, twice (section below).
**Limitation:** the 0.1.65 failures were first opens (the second from a cleared package cache); this open had its
packages cached, so its time isn't comparable to a first open; it shows the crash is gone, one run.

---

## 2026-10-10 — 0.1.65 on the iPhone Air, all 16 examples: **14 of 16 load**; sveltekit crashes on SvelteKit's fetch guard

**What ran:** runtime tag `0.1.65` (`93d48f3`), in a RepoGo Debug build of `3decf3b9`+wt (pin `58ad3a78`; other
sessions' uncommitted RepoGo work in it), deployed 18:44 EDT; deploy log `Runtime: … @ 0.1.65`. iPhone Air, iOS 27.0,
WKWebView. Chrome and Safari skipped (a RepoGo load). The runtime repo's checkout was `7d48cfc` (one behind origin).

**How:** `bun run ios-examples` (RepoGo) copied the 16 examples, but RepoGo gave the new folders no port until it lists
them, so `ios-examples --fresh --port 5175 <all 16>` copied them again with ports 5175–5190. Then
`node scripts/repogo-bench.mjs <all 16> --device <device-id>`, one round, a fresh launch per site, first
opens (each site's packages installed at its open; RepoGo's package cache kept). Raw:
`2026-10-10_22-57-16_repogo-0.1.65.json`.

**Against 0.1.57** (`2026-10-08_21-30-15_repogo-0.1.57.json`, the same 16 on the Air). The script compared with the
newest 0.1.57 file, a one-site run (`repogo-web`), so this table is by hand. First page, with the server's start:

| Site | 0.1.57 | 0.1.65 |
|---|---|---|
| astro | not done by 45 s (server 6.6 s) | 10.06 s (6.8 s) |
| express | 1.44 s (1.2 s) | 0.78 s (0.7 s) |
| hono | 0.33 s (0.2 s) | 0.20 s (0.1 s) |
| nest | 2.41 s (2.3 s) | 1.39 s (1.2 s) |
| next-app | 9.52 s (4.8 s) | 6.50 s (2.5 s; `next-prepared` 2.57 s) |
| nuxt | 13.58 s (4.2 s) | **not done by 45 s** (2.9 s) |
| react-router | 2.95 s (2.7 s) | 3.36 s (2.3 s) |
| sveltekit-3 | 8.56 s (6.3 s) | 8.05 s (5.6 s) |
| sveltekit | 3.13 s (2.2 s) | **not done by 45 s** (1.5 s, then exited) |
| websocket | 0.89 s (0.8 s) | 0.63 s (0.5 s) |
| react-counter, svelte-5, svelte, tailwind, tanstack-router, vue | not started (RepoGo's bundler then) | 1.26, 1.62, 1.49, 1.60, 2.54, 1.44 s |

**Observed:** 14 of 16 loaded. One run each; differences of a few hundred ms may be chance.

- **sveltekit** (port 5186): Vite was ready in 1.5 s, then `Uncaught Error: Cannot use relative URL
  (/__repogo/node/fs/pack?path=%2Fnode_modules%2Fclsx) with global fetch — use event.fetch instead`, at `sendAsync`;
  the process exited with 1, and again at 22:54:41 when Swift restarted it. **Inferred:** `loopback.js` `sendAsync`
  calls the global `fetch` when it's called, and SvelteKit's dev server had replaced it with its guard against relative
  URLs during SSR, so the runtime's own NodeFS read went through the project's fetch. Not attributed to a commit: it
  loaded on 0.1.57, and `sendAsync` is older than both. **Rerun at the user's request, from a clean state**
  (`repogo-bench sveltekit --fresh 5186 --clear-caches`: copied examples, package cache and WebKit data deleted;
  `2026-10-10_23-01-51_repogo-0.1.65.json`): the same error at 23:00:56 (Vite ready in 1.9 s; stack
  `runtime.js` `sendAsync` ← `lifecycle.js` ← `store.js`), and again on Swift's restart at 23:01:54. Not stale data.
- **nuxt** (port 5180): Nuxt and Nitro built by 22:50:56; the first request's headers came at 5.43 s (status 200,
  `startupWait` 1.62 s), then `Response stream on port 5180 ended: … CancellationError`, and no page by 45 s.
  **Unknown:** what cancelled the stream. The user opened nuxt by hand at 22:59 on the same build and it loaded
  (server 1.0 s with packages kept, first response headers 2.76 s, its assets and HMR socket after), so the bench's
  run is one failed open, not a broken site.

**Not measured:** CPU, memory beyond RepoGo's own lines, a second round.

---

## 2026-10-10 — Liveness tokens, synchronous children and events: **638 of 1,840 in Chromium, 637 in WebKit**; real repos unchanged

Plan: [plans/node-compatibility.md](../plans/node-compatibility.md) (decisions 1, 3, 4). Compatibility work; the only
timing here is exploratory.

**What changed** (`7d48cfc`+wt, shipped `runtime.js` `3de09c23aaac`): `src/runtime.js` (`liveness().hold()` tokens,
`nodeProcess`, `runNode.sync`, a forked child's channel hold, non-enumerable child globals, `--unhandled-rejections`
values), `src/child-process.js` (tokens per child, `spawnSync`/`execFileSync`/`execSync`, `commandWords`, a
disconnected fork still exits), `src/sync-children.js` (new: shared-memory output and exit code), `app/process.js`
(the `sync` child), `src/port-files.js` and `app/files-worker.js` (`makeProcess`), `app/worker.js` and `app/thread.js`
(`children`; a main-module throw goes to 'uncaughtException'), `src/worker-threads.js` (Worker and parentPort tokens,
threads end when idle, `holdWhileListening`), `src/watch.js`, `src/net.js` (socket tokens, `read(0)` at EOF),
`src/timers.js` and `src/builtins.js` (the process's timers for `node:timers` and `timers/promises`), `src/process.js`
(`stdin` input), `src/events.js`. Unit tests 238 pass (`test/liveness.test.mjs`, `test/child-sync.test.mjs` new).

**Node's suite, 31 categories** (`bun run node-suite <the 31> --concurrency 8`, Node 22.19.0's tests, Playwright's
Chromium 151.0.7922.34 and WebKit 26.5, one run each, M3 Pro Mac, nothing else running):

| | `7d48cfc` (morning runs, `2026-10-10_11-06-36`, `_11-19-54`) | `7d48cfc`+wt (`2026-10-10_18-05-48`, `_18-19-27`) |
|---|---|---|
| Chromium pass / counted | 611 / 1,839 (8 crashed, 94 timed out) | **638 / 1,840** (8 crashed, 88 timed out) |
| WebKit pass / counted | 592 / 1,845 (32 crashed, 98 timed out) | **637 / 1,840** (8 crashed, 102 timed out) |

By category (Chromium; WebKit moved the same way): child 6 → 12, worker 24 → 33, event 17 → 20 of 25, events 3 → 4 of
5, net 35 → 39, path 11 → 16 (its 5 were crashes), module 3 → 5, timers 19 → 20, url 10 → 11, promise 2 → 3, os 0 → 1.
Chromium lost 11 that passed in the morning: 7 process tests on a page that crashed (below), 3 fs tests failing on
ENOENT in `test/.tmp.0` (fs passed 54–57 across today's runs: the tests share a temporary folder), and
`test-process-warnings.mjs` (a child's warnings reach its parent's stderr: Node's `warning.js` is bound to the first
process). WebKit lost 2 (that test, and `test-zlib-type-error.js` in a crash).

**Page crashes.** A full run crashes its page about once, in Chromium both before (path, net) and after (process); the
crashed page's running tests count as crashes. Each crashing group passed when rerun alone and together (one rerun
each: `--tests` with the 8, and `fs process`), so the cause is unknown. One crash was this work's: Node's
`test-promise-unhandled-flag.js` spawns itself synchronously with `--unhandled-rejections=foobar`, which Node refuses;
taken, each child spawned another until the page crashed. The runtime now refuses the value with Node's exit code 9.

**Gate: no premature exit in the demo.** The demo's Playwright tests on the shipped runtime (Chromium and WebKit, one
run): 65 passed, 5 failed: outbound ×2, a WebKit preview back/forward test (failing at `7253437` too), the GitHub-clone
probe `owner-scratch` (failing in the morning's run too), and WebKit's terminal test ("Navigation canceled by policy
check" while the page opened; passed when rerun once).

**Real repos** (`apps/demo/scripts/try-repos.mjs` over `experiments/real-repos/repos.txt`, 17 repos, Chromium, 240 s
each; the demo of `7253437` on port 3100 from a worktree with `next dev --webpack`, of `7d48cfc` on 3000; **both ran at
the same time**, so times carry each other's load). Raw: `2026-10-10_13-04-09_try-repos-{before-7253437,after-7d48cfc}.json`.

| Result | `7253437` | `7d48cfc` |
|---|---|---|
| Worked | 7 | 7 (the same 7: shadcn-ui/next-template, leerob/next-mdx-blog, vercel/next-app-router-playground, sveltejs/realworld, satnaing/astro-paper, Atinux/content-wind, withastro/blog-tutorial-demo) |
| Broke | 5 | 5 (steven-tey/precedent, onwidget/astrowind; eleventy, gatsby and nuxt/starter "Preview unavailable": the demo bundles them, the runtime never runs them) |
| Timed out | 5 | 5 (nextjs-portfolio-starter and tailwind-nextjs-starter-blog answered their first page but the harness saw no preview text; vitesse and vitesse-lite still "Building preview"; the portfolio kit) |

Times per repo within 3 s of each other. The first part's 27 suite gains changed no repo's result; this second part's
were not run against the list.

**Exploratory, `emit`'s wrapper:** 5 million `emit('data', 1)` with one listener, Node 22.19 (V8), 6 alternating runs
while Playwright ran beside it: the package's emit 59.1 ns, the patched one 49.2 ns (median). No measurable cost on V8;
JavaScriptCore and the phone not measured.

**Not measured:** startup or a site's load with these changes (no phone run); the sync children's cost (a Web Worker
and a `runtime.js` load per call).

## 2026-10-10 — next-app on the iPad, before and after the Node-compatibility work: **no regression**

Plan: [plans/node-compatibility.md](../plans/node-compatibility.md), its first gate (startup on a device). A
regression check of the unreleased work, not an optimization.

**Builds:** both staged by `apps/lab/scripts/lab.mjs stage apps/demo/examples/next-app --dependencies --restarts 1
--checks apps/lab/.runs/next-app-checks.json`: `HEAD` (`7253437`) from a clean worktree, case `next-app-b955c3ca`,
runtime `bd5b1f4a4a98`; the working tree (`7253437`+wt, the Node-compatibility work as recorded in the sections
below), case `next-app-90686d76`, runtime `fd2ead525acf`. Same project (`6c7aa82baee3`, as the 2026-10-09 iPad runs)
and workload. **Device:** iPad Pro 11" (2018, iPad8,1), iPadOS 26.7.1, Runtime Lab Release, harness `b411fb1d34b9`
(the one the 2026-10-09 iPad runs used). WASM SWC, the file relay on, in every run. **Order:** HEAD, change, HEAD,
change, one cold load, reload and restart each. Raw: `benchmarks/2026-10-10_12-20_lab-node-compat-ipad-{1..4}-*.json`
(gitignored).

| Run | Build | Cold load | `next-prepared` (cold) | First `GET /` | Reload | Restart | `next-prepared` (restart) |
|---|---|---:|---:|---:|---:|---:|---:|
| `c8abf723` | HEAD | 13,169 ms | 3,897 ms | 6.3 s | 894 ms | 8,360 ms | 1,730 ms |
| `f4e01397` | change | 12,342 ms | 3,806 ms | 6.0 s | 870 ms | 8,094 ms | 1,776 ms |
| `0db579eb` | HEAD | 11,994 ms | 3,623 ms | 5.9 s | 886 ms | 8,268 ms | 1,744 ms |
| `ec938637` | change | 12,104 ms | 3,667 ms | 6.0 s | 859 ms | 7,701 ms | 1,777 ms |

All four passed their check. **Measured:** the cold loads, reloads and restarts of the two builds overlap; no
regression shows. Next was ready on restart 35–45 ms later with the change in both pairs (ranges not overlapping).
**Inferred, not shown:** that's Node's util and its internals compiling at their first require, which the desktop
measured at 4–6 ms (more on this 2018 iPad), plus Node's fs checks on the loader's calls. Two runs a side can't
separate 40 ms from noise on a 12 s load. **Not measured:** the iPhones, RepoGo (needs a release), CPU and memory.

## 2026-10-10 — Node's own tests across 31 categories: **601 of 1,857 in Chromium**; startup no slower

Plan: [plans/node-compatibility.md](../plans/node-compatibility.md) (decisions, with Codex's two read-only reviews).
Compatibility, plus one startup measurement for its cost.

**Build:** `7253437`+wt, unreleased. Shipped `runtime.js` `4cc04ba2a28e` (2.44 MB) for the suite and the startup
runs; `b1b5fae9b59c` for the worker rerun (Node's MessagePort methods added). `HEAD`'s shipped build is
`dd0c64594393` (2.09 MB). **Where:** Playwright's Chromium 151.0.7922.34 and WebKit 26.5, Node v22.19.0, M3 Pro; iOS
not run.

**Harness changes (`packages/node/test/node-suite.mjs`):**
- A test that skips itself (`1..0 # Skipped`, exit 0) is a skip, as Node's tools count it, not a pass. The first wide
  run this morning (`2026-10-10_08-58-47`) counted them as passes: its crypto 94/94, https 59/59 and webcrypto 23/23
  were tests that skipped because `process.versions.openssl` was missing. Not comparable with what follows.
- A page that crashes (out of memory: some tests allocate gigabytes) loses only the tests it was running, recorded as
  crashes; a new page runs the rest. One crash in the run below, 8 tests.

**Runtime changes since the 2026-10-09 entry:** `server.listen(cb)` and `close(cb)` as Node's (`this` is the server;
105 tests read `this.address()`), servers' `ref`/`unref`; eval Workers (`new Worker(code, { eval: true })`, through
the runtime's `evaluate`, as `node -e`); Node's debuglog set up; `path.matchesGlob` (Node's bundled minimatch);
`util.getCallSites` from its caller; Node's fs argument checks (`src/fs-checks.js`, a table by function); `fs.Stats`
and `http.Agent` callable without `new`, `Agent.getName`; `net.connect(port, callback)`; `truncate(fd)`;
`process.getuid` and the rest; `process.versions.openssl`; `crypto.getCiphers`/`getFips`/`setFips`;
`crypto.randomInt` secure (it was `Math.random()`); `spawnSync('node')` fails with `ENOSYS`, not `ENOENT`; Node's
MessagePort methods; the dispose symbols defined once, before anything reads them.

**Results, Chromium (`2026-10-10_09-54-06_node-suite-chromium.json`):** 2,150 tests, 203 skipped (flags,
`parallel.status`), 90 that fail or skip on this Mac's Node left out. Of 1,857: **601 pass**, 1,134 fail, 94 time
out, 20 skip themselves, 8 crashed.

| Category | Pass / counted | | Category | Pass / counted |
|---|---|---|---|---|
| stream | 143 / 165 | | fs | 54 / 161 |
| stream2 | 23 / 25 | | net | 35 / 137 |
| buffer | 49 / 56 | | http | 81 / 362 |
| querystring | 4 / 4 | | vm | 19 / 66 |
| string | 3 / 3 | | async | 10 / 40 |
| url | 10 / 12 | | timers | 19 / 47 |
| assert | 11 / 16 | | process | 15 / 77 |
| util | 12 / 16 | | worker | 19 / 127 (24 after MessagePort) |
| path | 12 / 16 (4 crashed) | | zlib | 10 / 59 |
| event | 17 / 25 | | crypto | 4 / 92 |
| require | 9 / 20 | | webcrypto | 1 / 23 |
| whatwg | 15 / 41 | | https | 1 / 58 |
| events | 3 / 5 | | child | 6 / 96 |
| console | 5 / 20 | | diagnostics | 6 / 45 |
| promise | 2 / 12 | | module | 3 / 26 |
| os | 0 / 5 | | | |

**Final runs, after fixing a bug this work introduced (`f8c829952f7a`):** the fs checks' wrappers had dropped what the
functions carried (`fs.realpathSync.native`, `fs.realpath.native`), which broke Next's and Astro's start in the demo
(36 Playwright failures); now carried, with a unit test. Then: **Chromium 611 of 1,858 (32.9%)**, 1,126 fail, 94 time
out, 19 skip themselves, 8 crashed (one page crash); fs 54 → 59, worker 19 → 24. **WebKit 592 of 1,864 (31.8%)**, 1,123
fail, 98 time out, 19 skip themselves, 32 crashed (four page crashes, under memory pressure; recorded, not retried).
WebKit's other differences are mostly its own error wording. Raw: `2026-10-10_11-06-36_node-suite-chromium.json`,
`2026-10-10_11-19-54_node-suite-webkit.json`.

**The demo's Playwright tests** (`apps/demo`, Chromium and WebKit) on the final build: 64 passed, 6 failed, 4
skipped. The same 5 of those failed on `HEAD`'s runtime, run from a clean worktree on port 3100 (outbound in both
engines; preview's back-and-forward in both and its hydrate-edit test in Chromium); the sixth clones from GitHub and
was cancelled. No regression from this work.

**What blocks the most, by cause:** raw sockets written as HTTP bytes to an `http.Server` (about 40 http tests,
deliberately not supported); crypto key generation (35), ciphers and Diffie-Hellman; http2 servers (13 diagnostics);
synchronous child processes (most of child's 89, and spawned checks elsewhere); things a browser can't give (file
permissions, other users, signals, V8's own error wording); the long tail of our http, net and fs against Node's.

**Startup (`experiments/runtime-startup/run.mjs`, raw `2026-10-10_10-00-00_runtime-startup-*.json`):** a fresh
page per round, no code cache; in a Web Worker: import `runtime.js`, make a runtime on an empty project, require
util, then assert. 8 rounds per build, alternated A B. Medians [min–max], ms:

| | Chromium A → B | WebKit A → B |
|---|---|---|
| import `runtime.js` | 48.7 [47.7–50.6] → **32.1** [31.6–33.1] | 44.0 [41.5–56.2] → 42.4 [40.3–45.0] |
| createRuntime | 1.8 → 1.6 | 1.7 → 1.9 |
| first `require('util')` | 0.1 → **4.3** [4.2–4.4] | 0.1 → **5.5** [5.4–6.2] |
| first `require('assert')` | 0.0 → 0.6 | 0.0 → 0.9 |

Observed: loading the build with Node's sources isn't slower; in Chromium it's faster. Inferred: the npm assert and
url packages are gone, and Node's sources are string literals, cheap to parse until required. The cost moved to the
first `require('util')`: Node's inspect, errors and validators compile then, once per process. Not measured: the
phone, and a site's load.

## 2026-10-09 — Node's own tests, second round: **256 of 295 in Chromium, 250 in WebKit**; Buffer's checks cost 4–6 ns on small WebKit calls

Finding: [outside-ideas](../performance/findings/outside-ideas.md). The suite is compatibility, not speed;
the Buffer microbench below measures what the new checks cost.

**Build:** `7253437`+wt, unreleased. Shipped `runtime.js` (SHA-256) as measured: the final suite runs `fdc4052834c6`, the microbench rounds `ac2e469e986a`, `68ace02bced6`, `fdc4052834c6` against `HEAD`'s
`dd0c64594393`. Others' uncommitted work in the tree (demo, `native-swc.md`, `repogo-bench.mjs`, LOG and
TIMELINE) isn't in the runtime. **Where:** Playwright's Chromium 151.0.7922.34 and WebKit 26.5, Node v22.19.0, M3 Pro.

**What changed in the runtime (`packages/node`):**
- **Node's own lib files** run unchanged (`scripts/vendor-node-internals.mjs` writes them from Node 22.19.0;
  `src/node-internals.js` runs them with Node's own primordials and binding shims): `assert`, `util` (inspect, format,
  isDeepStrictEqual, types, parseArgs, MIMEType, diff), `url` (legacy parse/format/resolve), warnings, the comparisons
  and errors behind them, `duplexPair`, and Buffer's numeric reads and writes (installed on first use). `npm assert`,
  `npm url` and the hand-written util are gone. What JavaScript can't see, the shims don't know: a promise's state, a
  Proxy, an iterator's remaining entries.
- **Written to Node's behaviour, each checked against Node's tests or Node itself:** `node:test` (test, describe, it,
  hooks, subtests); string_decoder; `util.parseEnv` (Node's dotenv parser ported); `node -e` and `-p` (child processes
  and `exec`/terminals); a child process's console writes to its own stdout and stderr (it went to the page's);
  `'uncaughtException'` and `'unhandledRejection'` listeners take errors and the process runs on; events'
  `listenerCount(type, listener)`, `getMaxListeners` and `addAbortListener` checks; Buffer's argument checks and
  Node's errors, `copyBytesFrom`, `SlowBuffer`, the `Buffer()` function with DEP0005, UTF-16 and empty-needle searches;
  `_stream_*` names; `net.Server()`/`http.Server()` without `new`; `Writable[Symbol.asyncDispose]`; `Symbol.dispose`
  and `asyncDispose` defined before readable-stream loads (WebKit).
- Unit tests: 216 pass (`node --test test/*.test.mjs`), `@repogo/runtime` 47 (`bun test`).

| Category | Tests | Skipped | Chromium (round 1 → 2) | WebKit (round 1 → 2) |
|---|---|---|---|---|
| assert | 19 | 3 | 0 → 13 | 0 → 9 |
| buffer | 64 | 8 | 19 → 50 | 19 → 48 |
| events | 9 | 4 | 1 → 3 | 1 → 3 |
| path | 17 | 0 | 14 → 16 | 14 → 16 |
| querystring | 4 | 0 | 4 → 4 | 4 → 4 |
| stream | 171 | 6 | 137 → 144 | 135 → 144 |
| string-decoder | 3 | 0 | 0 → 3 | 0 → 3 |
| url | 13 | 1 | 1 → 10 | 1 → 10 |
| util | 28 | 11 | 2 → 13 | 2 → 13 |
| **all** | **328** | **33** | **178 → 256 / 295** | **176 → 250 / 295** |

**What's left, by cause:** WebKit's own error wording where a test asserts V8's (`object is not extensible`); tests
that spawn a non-`node` command (`echo`, `spawnSync`); `path.matchesGlob`; readline; V8-only details (a constructor
name for a null-prototype object, `processTicksAndRejections` in a stack); Buffer's `MAX_LENGTH` (2³¹−1 here, Node
2⁵³−1) and the V8 message at that limit; `test-assert-first-line` (a fixture loaded by path).

**Buffer's cost:** `benchmarks/micro` (harness `702d4b1eabf9`), Buffer cases (`--filter uffer`), 7 samples each, run
from a copy of the harness that doesn't write LOG.md, base (`HEAD`'s shipped `runtime.js`) and change alternated 2+2,
three rounds as the wrappers were tightened. Round 3 (raw `2026-10-09_16-24-40` to `16-25-47_runtime-apis.json`):
geometric mean of change ÷ base over 27 cases **0.974 Chromium, 0.992 WebKit**. Consistently slower in all three
rounds, WebKit only: `readUInt32LE` 0.027 → 0.033 µs (1.18–1.22×, Node's own code and its validator), `Buffer.from(hex)`
0.056 → 0.064–0.068 µs (1.13–1.17×), `Buffer.from(base64)` 16 B 0.08 → 0.09 µs (1.11–1.13×), `indexOf(byte)` 0.061 →
0.067 µs (1.07–1.13×). Large calls unchanged. Round 3's first base run was slow on several cases (its "faster" entries
are that run). Rounds 1–2: `2026-10-09_16-20-03` to `16-21-06`, `16-22-46` to `16-23-48`. Not measured: a site's load,
on any engine or the phone; `runtime.js` grew from 2.09 to 2.37 MB with Node's sources (parsed at load, run only when
required).

Raw: `2026-10-09_16-30-02_node-suite-chromium.json`, `2026-10-09_16-33-52_node-suite-webkit.json`. Rerun: `cd
packages/node && bun run node-suite path querystring url events string-decoder assert util buffer stream [--browser
webkit]`.

## 2026-10-09 — Node's own tests in the runtime: path, querystring, url, events, string-decoder, assert, util, buffer, stream: **178 of 295 in Chromium, 176 in WebKit**

Finding: [outside-ideas](../performance/findings/outside-ideas.md) (another Node runtime runs
Node's suite). A compatibility measure, not speed: no timing here means anything.

**Build:** `7253437`+wt, shipped runtime `26d7237c3c25`. Uncommitted: the harness, and the runtime fixes it needed to
count anything (below), plus other sessions' `TIMELINE.md`, `LOG.md` and demo work. **Tests:** `.repos/node` at
`v22.19.0`, the version the runtime reports. **Baseline:** this Mac's Node v22.19.0. **Where:** Playwright's Chromium
151.0.7922.34 and WebKit 26.5, M3 Pro. iOS not run (it needs Runtime Lab or RepoGo to drive `exec`).

**How (`packages/node/test/node-suite.mjs`):** every `test/parallel/test-<category>[-.]*` runs on real Node first; one
that fails there would be left out (none did). Skipped: 33 with `// Flags:` or a SKIP in `parallel.status`. The rest
run in one session per browser, handed `test/common`, the tests and the fixtures their sources name, each as `node
<test>` through `session.exec`, 4 at once, 30 s each. A test passes when it exits 0. Five checks run first, in Node
and the browser, and the run stops if one is wrong: a pass, an uncalled `mustCall`, a late throw, `process.exitCode`,
a failed assert. One change to Node's files, in the browser's copy only: `test/common/index.js` allows the globals a
blank Web Worker in that browser has (`postMessage`, `indexedDB`), since its leak check would otherwise fail every test.

**What the harness found before it could count (fixed, unreleased):**
- `net.getDefaultAutoSelectFamilyAttemptTimeout` and its three siblings were missing; `test/common` reads one.
- The loader read `__esModule` and a symbol on every CommonJS module's exports after loading it. Node doesn't, and a
  Proxy that throws on unknown names (`test/common`'s exports) threw. It reads own descriptors now.
- **A process that ran out of work ended with 0 and no `'exit'` event**, ignoring `process.exitCode`; `process.exit()`
  didn't emit `'exit'` either. Both now go through `beforeExit`, then `exit` with the code. Without this, every
  `mustCall` check passed silently: the first run's self-checks caught it.
- `process` and `Buffer` were enumerable globals; Node's aren't.
- `util.getCallSites` (Node 22.9) was missing; `common.mustCall` uses it. Adding it took the first full run from 139
  to 178 passes (raw: `2026-10-09_14-48-30` → `14-52-14_node-suite-chromium.json`).

| Category | Tests | Skipped | Chromium | WebKit |
|---|---|---|---|---|
| assert | 19 | 3 | 0 | 0 |
| buffer | 64 | 8 | 19 | 19 |
| events | 9 | 4 | 1 | 1 |
| path | 17 | 0 | 14 | 14 |
| querystring | 4 | 0 | 4 | 4 |
| stream | 171 | 6 | 137 | 135 |
| string-decoder | 3 | 0 | 0 | 0 |
| url | 13 | 1 | 1 | 1 |
| util | 28 | 11 | 2 | 2 |
| **all** | **328** | **33** | **178 / 295** | **176 / 295** |

**Biggest causes left (Chromium):**
- `node:test` missing: 19 tests.
- `assert.CallTracker` missing.
- Error messages and types that differ from Node's in `assert.throws` checks: about 30 tests.
- `util` is hand-written and thin; `isDeepStrictEqual`, for one, compares with `JSON.stringify`.
- `path.matchesGlob` missing.
- `require('path/posix')` and `require('path/win32')` aren't the same objects as `path.posix` and `path.win32`.

WebKit's two extra failures: `Symbol.asyncDispose` on streams (`test-stream-readable-dispose`,
`test-stream-transform-destroy`).

Raw: `2026-10-09_14-52-14_node-suite-chromium.json`, `2026-10-09_14-54-55_node-suite-webkit.json`,
`2026-10-09_14-41-34_node-suite-node.json` (path's baseline). Rerun: `cd packages/node && bun run node-suite path
querystring url events string-decoder assert util buffer stream [--browser webkit]`.

## 2026-10-09 — CPU and memory of WASM and native SWC, traced, on the 14 Pro: **every traced open hung in its first compile**

Finding: [native-swc](../performance/findings/native-swc.md). Asked for: which of the two uses more CPU and memory.

**Method:** `experiments/phone-resources/run.sh wasm|native <label>` (tracked): RepoGo `ios-examples --fresh --clear-caches`,
a plain launch left 75 s, then `xcrun xctrace record --template 'Activity Monitor' --all-processes --time-limit 50s`
started just before `scripts/repogo-bench.mjs next-app:5174` opens the site; `summarize.py` counts the processes that
started inside the trace (RepoGo, WebKit web content, networking, GPU): CPU time, peak footprint each, the largest sum
of footprints at one sample ("together"), idle wakeups, disk. Order WASM, native, WASM; native 2 never ran (the loop
hit its 30-minute limit: each trace took ~8 min to save on the Mac, `xctrace` at ~85% CPU). Runtime tag `0.1.64` as
deployed; this checkout was `fa3a674` (another session's commit) when they ran.

| 50 s from the link | RepoGo CPU / peak | web content CPU / peak | all four CPU | together | disk written |
|---|---|---|---|---|---|
| WASM 1 (hung) | 18.5 s / 592 MB | 17.3 s / 1500 MB | 38.9 s | 1752 MB | 551 MB |
| native 1 (hung) | 19.8 s / 580 MB | 17.0 s / 1519 MB | 40.0 s | 1776 MB | 590 MB |
| WASM 2 (hung) | trace cut off while saving; unreadable | | | | |

- **Measured:** each traced open installed its packages, started the server (3.7 s) and logged `○ Compiling / ...`,
  then answered nothing for the rest of the run (in native 1, ten minutes later still nothing); no error, no `fs-store`
  give-up line, no `swc-pool` line. The runtime page's web content process did ~16 s of CPU and reached 1.15–1.2 GB by
  ~20 s, then stayed idle (0.1 s CPU per 5 s) at that footprint; RepoGo's own process peaked at ~590 MB during the
  install. The two hangs stopped at different file reads (native after `fs tree` lookups, WASM after Next's React
  packs). Untraced the same day: 1 hang (WASM) in 3 opens. 4 hangs in 6 opens from nothing, both SWC modes.
- **Inferred:** in these hung loads the two SWC modes used the same CPU and memory up to the hang: the 1.2 GB is the
  runtime and its stores, not SWC's WebAssembly. A completed load's comparison is still missing. The tracer's own load
  on the phone may make the hang likelier (3 of 3 traced), but that isn't shown.
- **Not known:** what the compile waits on. Needs a watchdog line naming pending NodeFS, store, worker and SWC calls.
- Raw: `2026-10-09_12-33-46_repogo-0.1.64-trace-wasm-1.json`, `…12-44-41…trace-native-1.json`, `…12-57-56…trace-wasm-2.json`;
  traces were in `/tmp/phone-resources` (not kept).

## 2026-10-09 — WASM against native SWC from nothing on the 14 Pro: **page at 8.47 against 8.56 s, no difference**

Finding: [native-swc](../performance/findings/native-swc.md). Asked for: the same next-app first open with the runtime's
WebAssembly SWC, then with the app's native SWC, each after clearing every cache.

**Setup, each run:** `IOS_DEVICECTL_ID=<14 Pro> bash scripts/ios/examples.sh --fresh --clear-caches --port 5174 next-app`
in RepoGo (a new Debug launch option, `--clear-caches`, moves the package cache `Caches/npm`, `Library/WebKit` and
`Caches/WebKit` to the purge trash: the runtime's OPFS store opened with 0 entries, `reset: true`, in both runs); a
plain launch, 75 s for the trash to empty, no site started; then `node scripts/repogo-bench.mjs next-app:5174
--checkpoints 15,30,45,60`, WASM with `--app-args "-repogo.node.nativeSWC NO"` (the flag off for that launch), then
native with the flag at its default (on), then WASM again (the user asked for a rerun after the first stalled). A first attempt deleted the caches at launch and was killed by iOS
(signal 9) before anything ran; the move to the trash replaced it. Order: WASM, native, WASM; one native run.

| | Install | `next-prepared` | First page | `child-ahead` (tsc) |
|---|---|---|---|---|
| WASM 1 (`SWC pool: 4 workers`) | 6.17 s | 4.16 s | **none**: one 404, then no request for 45 s; not done by 60 s | used, waited 203 ms |
| native (`SWC pool: native`) | 5.19 s | 3.74 s | `GET / 200 in 4.7s`, response at **8.56 s** | used, waited 128 ms |
| WASM 2 (`SWC pool: 4 workers`) | 5.46 s | 3.55 s | `GET / 200 in 4.8s`, response at **8.47 s** | used |

- **Measured:** both installs restarted the server when packages landed ("Packages changed on port 5174"). In the WASM
  run the preview never requested `/` after the restart, so it has no page time; the runtime had answered (server
  started, 404 served). The rerun (WASM 2) loaded normally: the stall did not repeat. Native's 8.56 s is close to the earlier fresh native run (8.11 s, same build
  apart from the new option, warm caches then).
- **Not known:** why the WASM run's preview stalled (it may be the loading page missing the restarted server, not SWC);
  why native SWC gained nothing here (Next's compile 4.7 against 4.8 s) when Lab's rotated runs gained ~1 s; one run per side, so a difference under ~0.5 s is within chance. Lab's rotated A/B (section below) remains the controlled
  WASM/native comparison: 7.46/7.86 against 6.55/6.76 s with maps on.
- Raw: `2026-10-09_12-21-17_repogo-0.1.64-wasm-swc.json`, `2026-10-09_12-24-00_repogo-0.1.64-native-swc-clean.json`, `2026-10-09_12-27-12_repogo-0.1.64-wasm-swc-2.json`.

## 2026-10-09 — Every example in Runtime Lab on the 14 Pro: **13 of 16 load, hono 0.5 s to nuxt 9.9 s**

Asked for: the Node runtime timed on every example, in Runtime Lab on the iPhone 14 Pro. A baseline: one run each, no
comparison run.

**What changed to run it:** Lab could only start Next (`next`) or build Vite apps with the bundler (`vite`). It now has
a `node` kind: any project with a `dev` script runs it in the runtime with WebRuntime's `devCommand(for:)`, as RepoGo
starts it (`apps/lab/Sources/Lab.swift` `startServer`; `lab.mjs stage` picks `node` for a project with a dev script,
and keeps the bundler for a Vite app with `--bundler` or without a dev script). Each report records the command.

**Method:** `2fe3031`+wt (the Lab change, uncommitted then); Runtime Lab Release, harness `9fc629335615`, installed from
that tree; iPhone 14 Pro, iOS 26.6. Each example staged from `apps/demo/examples` with `--dependencies` where it has
`node_modules` on this Mac (astro, express, hono, nest, next-app, nuxt, websocket) and `--install` (`bun install
--ignore-scripts` in the staged copy) where it hasn't; check: the page shows an `h1` (every example renders one).
Native SWC off (the runtime's WebAssembly SWC). One run per example, in the order below; `cold` is a fresh runtime
start through the check, `warm` a reload; thermal state nominal before every run (no cooling waits). Each case's
runtime snapshot hashed differently although the runtime didn't change between stagings (not explained). Raw:
`benchmarks/2026-10-09_14-20_lab-14pro-examples-<name>.json` (gitignored).

| Example | Command | Status | Cold (to the h1) | First response | Warm reload |
|---|---|---|---:|---:|---:|
| astro | `bun run dev` | failed | — | — | — |
| express | `bun run dev` | passed | 868 ms | 555 ms | 108 ms |
| hono | `bun run dev` | passed | 520 ms | 236 ms | 108 ms |
| nest | `bun run dev` | passed | 1,362 ms | 1,067 ms | 108 ms |
| next-app | `next dev` | passed | 7,793 ms | 6,347 ms | 657 ms |
| nuxt | `bun run dev` | passed | 9,857 ms | 9,409 ms | 114 ms |
| react-counter | `bun run dev` | passed | 2,739 ms | 1,172 ms | 108 ms |
| react-router | `bun run dev` | passed | 4,396 ms | 3,821 ms | 107 ms |
| svelte | `bun run dev` | passed | 3,120 ms | 1,576 ms | 102 ms |
| svelte-5 | `bun run dev` | passed | 3,219 ms | 1,596 ms | 108 ms |
| sveltekit | `bun run dev` | failed (HTTP 500) | — | 2,398 ms | — |
| sveltekit-3 | `bun run dev` | failed | — | — | — |
| tailwind | `bun run dev` | passed | 3,094 ms | 1,505 ms | 108 ms |
| tanstack-router | `bun run dev` | passed | 5,715 ms | 2,852 ms | 140 ms |
| vue | `bun run dev` | passed | 2,155 ms | 1,336 ms | 106 ms |
| websocket | `bun run dev` | passed | 759 ms | 466 ms | 108 ms |

"First response" is the runtime's `response` line for request 1 (`elapsedMS` from the runtime's start); `cold` is
Lab's, from before the host page loaded to the check passing. `bun run dev`: the staged copies have a `bun.lock`.

**Failures, kept (one run each, not retried):**
- **sveltekit:** `GET /` answered 500: "Cannot use relative URL (/__repogo/node/fs/pack-folder?path=…) with global fetch
  — use `event.fetch` instead". Inferred: during server rendering SvelteKit replaces the global `fetch` with one that
  refuses relative URLs, and the runtime's async file reads (`loopback.js` `fetch(url(op, path))`, 0.1.62's
  [async-reads](../performance/findings/async-reads.md)) call the global `fetch` with a relative URL. Vite's dependency
  scan failed the same way. RepoGo runs the same runtime code.
- **sveltekit-3:** "Cannot find native binding" from Rolldown, then exit 1 before listening. Inferred: Lab's `--install`
  ran bun on the Mac, which leaves out `@rolldown/binding-wasm32-wasi` (a `wasm32` package); the runtime's own installer
  keeps it (`natives.js` `WASM_BUILDS`). A staging gap, not shown to be a runtime failure.
- **astro:** "TypeError: The superclass is not a constructor" while loading, exit 1. Staged with the Mac's installed
  packages; cause unknown. It loaded in RepoGo on the iPad the same day (section below), so possibly staging.

**Earlier numbers to compare:** next-app 7.79 s matches the 14 Pro's 0.1.64 Lab first open (7.7 s, RepoGo's pin commit).
No earlier Lab run of the other examples on the 14 Pro.

**Not measured:** CPU, memory; repeat runs; Chrome and Safari.

## 2026-10-09 — The examples in RepoGo on the iPad, interrupted after 9 of 16

`node scripts/repogo-bench.mjs <16 examples> --fresh 5174 --device <iPad> --checkpoints 15,30,45,60 --label
0.1.64-ipad-examples`, after `bun run ios-deploy:ipad` from RepoGo `f71a5da2`+wt (others' uncommitted work, including
native SWC on for Next 16.3.8; deploy log `Runtime: … @ 0.1.64`, `NextSWC: … @ local`). iPad Pro 11" (2018), iPadOS
26.7.1. Each site a fresh copy alone on port 5174 (its package install included), one run. The session ended during
svelte-5, so the script saved no JSON; these numbers come from its printed lines.

| Example | Server started | First page |
|---|---:|---:|
| astro | — (not logged) | 28,402 ms (at the 45 s read) |
| express | 1.5 s | 2,213 ms |
| hono | 0.5 s | 720 ms |
| nest | 3.1 s | 3,301 ms |
| next-app | 5.5 s (`next-prepared` 5,623 ms) | 14,573 ms |
| nuxt | 6.0 s | 20,580 ms |
| react-counter | 2.2 s | 3,547 ms |
| react-router | 5.8 s | 8,738 ms |
| svelte | 2.9 s | 3,401 ms |

Not run: svelte-5 onward. No earlier run of these examples on the iPad to compare with.

## 2026-10-09 — Native SWC through the NativeTools package on the iPad: **next-app first open 0.9 s faster**

Finding: [native-swc](../performance/findings/native-swc.md).

**What changed:** native SWC moved out of Lab's own code into `NativeTools/`, a Swift package of its own (not in the
root `Package.swift`, so apps that pin `WebRuntime` don't see it): `NativeTools.register(on:)` adds the `nodeSWC`
handler, and `NativeTools.environment(for:)` returns `REPOGO_NATIVE_SWC=1` only when the project installs Next 16.3.8
(looked up as Node would, in the project's and its parents' `node_modules`). Lab's `--native-swc` uses both and records
what it turned on (`native-tools` event). The library is the tuned build (LTO, mimalloc). The runtime's JS is
unchanged.

**Run:** `fa3a674`+wt; Runtime Lab Release (harness `b411fb1d34b9`) on the iPad Pro 11" (2018), iPadOS 26.7.1; case
`next-app-e37425ae` (runtime `15cbbd161ea1`, project `6c7aa82baee3`); cold first open; WASM, native, WASM, native;
thermal nominal. Raw: `benchmarks/2026-10-09_13-45_lab-nativetools-ipad-{1..4}-*.json` (gitignored).

| Run | SWC | Cold load | `next-prepared` | First `GET /` | Compile, summed | Per compile (median) | SWC busy |
|---|---|---:|---:|---:|---:|---:|---:|
| `791b7f97` | WASM | 12,534 ms | 3,824 ms | 6.0 s | 2,995 ms | — | 3,312 ms |
| `35493938` | native | 11,610 ms | 3,614 ms | 5.3 s | 1,280 ms | 1.2 ms | 3,300 ms |
| `a33fc6b7` | WASM | 12,135 ms | 3,671 ms | 6.0 s | 3,907 ms | — | 3,689 ms |
| `07a3c902` | native | 11,234 ms | 3,602 ms | 5.2 s | 1,056 ms | 1.2 ms | 3,319 ms |

390 transforms, no fallbacks, all passed; both native runs had `REPOGO_NATIVE_SWC=1` from the version gate.

**Measured:** native's cold first opens were 0.5–1.3 s faster than WASM's (medians 11.42 against 12.33 s, ~7%), and
the first page 0.7–0.8 s sooner. Same direction as the 0.1.64 A/B with the untuned build (11.53 against 12.02 s).

**Not measured:** CPU and memory per process; other devices; RepoGo (next).

## 2026-10-09 — Turbopack against webpack in native Node: **2.7× faster, not 10×**

Finding: [native-turbopack](../performance/findings/native-turbopack.md). Exploratory: would porting Turbopack to run
natively in the app (as native SWC runs) be worth it for a first open?

**Method:** a copy of `apps/demo/examples/next-app` (Next 16.3.8, its own `@next/swc-darwin-arm64`) in `/tmp`; `.next`
removed before each start; `node node_modules/next/dist/bin/next dev --webpack|--turbopack -p <port>`, launch to `GET /`
200 polled every 50 ms; alternated webpack, Turbopack, Turbopack, webpack, webpack, Turbopack. macOS, M3 Pro, Node
22.19.0, `NEXT_TELEMETRY_DISABLED=1`; other sessions' work may have been running.

| Bundler | Launch → `GET /` 200 | Next's `Ready in` | Next's `GET / 200 in` |
|---|---|---|---|
| webpack | 7.26, 3.82, 3.24 s | 353, 204, 310 ms | 3.5, 2.6, 2.1 s |
| Turbopack | 1.54, 1.41, 1.43 s | 255, 198, 193 ms | 874, 931, 930 ms |

**Measured:** Turbopack's cold first page took 1.43 s (median) against webpack's 3.82 s, about 2.7×; its first-page
compile 0.87–0.93 s against 2.1–3.5 s. The first webpack start (7.26 s) probably paid cold OS caches.

**Not measured:** an iOS build of Turbopack (feasibility unknown), any phone, memory.

## 2026-10-09 — Native SWC linked into RepoGo (Debug) on the 14 Pro: **next-app first open, page at 8.1 s**

Finding: [native-swc](../performance/findings/native-swc.md).

**What:** without any WebRuntime change, RepoGo's Debug build links NextSWC from this repo's `experiments/next-swc`
(a local Swift package reference in `repogo.xcodeproj`, the xcframework built here), registers a `nodeSWC` script
message handler in `NodeSiteHosts`' `attach` hook (before the runtime's page loads), and adds `REPOGO_NATIVE_SWC=1`
to a site's environment when its `node_modules/next` is 16.3.8 (`RepoGoNativeSWC` default, on unless set false).
RepoGo `f71a5da2` plus others' uncommitted work; these changes are not committed. Deployed with `ios-deploy:14pro`
(deploy log: `Runtime: … @ 0.1.64`, `NextSWC: …/experiments/next-swc @ local`).

**Run:** `node scripts/repogo-bench.mjs next-app --fresh 5174 --label 0.1.64-native-swc`, one round, a fresh copy
(the phone's copies removed, next-app copied alone; its install inside).

- **Measured:** install resolved 48 packages in 0.81 s; `SWC pool: native`; `child-ahead` used (thread 342 ms, Next
  waited 132 ms); `next-prepared` 3.18 s; `GET / 200 in 4.5s`; first page's response at 8.11 s; sync XHRs 68 / 1.45 s,
  relayed calls 86 / 146 ms by then. A memory warning at 9.3 s (app 204 MB), nothing ended.
- **Not comparable:** no earlier fresh next-app run on the 14 Pro at a nearby version (0.1.50's was 11.53 s); Lab's
  numbers time the page's check, not the response.

## 2026-10-09 — Native SWC and source maps off on the 14 Pro: **first open 7.7 → 6.0 s**

Findings: [native-swc](../performance/findings/native-swc.md), [source-maps](../performance/findings/source-maps.md).

**Setup:** Runtime Lab reinstalled on the iPhone 14 Pro (iOS 26.6) from `8b067be`, which carries NextSWC
(`experiments/next-swc`, the tuned xcframework of `d4ea957`) and NodeFS `c95f9b4`. The two next-app cases of the
source-map runs (runtime `84e61c1`+the `REPOGO_SOURCE_MAPS` switch; one with `off` in its environment.json), each run
with and without `--native-swc`. Order: default, off, default+native, off+native, off+native, default+native, off,
default (07:22–07:27). All passed.

| Variant | first open | restart | reload | SWC on the first open (calls, worker ms, busy ms) |
|---|---|---|---|---|
| WASM SWC, maps on (shipped) | 7.46, 7.86 s | 4.81, 4.52 s | 524, 551 ms | 390, 2418 / 3331, 2378 / 2724 |
| WASM SWC, maps off | 6.83, 6.85 s | 4.05, 4.12 s | 215, 215 ms | — |
| native SWC, maps on | 6.55, 6.76 s | 4.51, 4.58 s | 631, 586 ms | 390, 823 / 660, 1607 / 1498 |
| native SWC, maps off | **6.04, 6.04 s** | **4.04, 4.04 s** | 220, 327 ms | — |

(The swc-pool's settled line wasn't logged before the page went on the maps-off runs.)

**Inferred:** the two add up: native SWC takes ~1 s off a first open (it compiles in a quarter of the time), source
maps off ~0.8 s and ~0.6 s off a restart. Against 0.1.61's 12.84 s, 6.04 s is ~2.1×.

**Not measured:** RepoGo (native SWC exists only in Lab; +26 MiB to the app per its finding); the error overlay
without source maps.

Raw: `2026-10-09_07-27-00_lab-native-swc-source-maps.json`.

## 2026-10-09 — Next's development source maps off: **on the 14 Pro, first open 1.13×, restart 1.14×, reload 2.7×**

Finding: [source-maps](../performance/findings/source-maps.md). Experiment only: `REPOGO_SOURCE_MAPS` in the site's
environment (worker.js) removes Next's `EvalSourceMapDevToolPlugin` from every compile (`off`), from the browser's only
(`client-off`), or swaps in webpack's own without columns (`cheap`). Default unchanged.

**Desktop** (Chromium, next-app, `ENV_JSON` through `experiments/worker-cold/run.mjs`, two rounds of default / off /
cheap): first open 3.77, 3.82 / 3.39, 3.24 / 3.58, 3.75 s; reopen 2.06, 2.12 / 1.92, 1.84 / 1.97, 2.02 s.

**14 Pro** (Runtime Lab, NodeFS `c95f9b4`, runtime `84e61c1`+wt; next-app copies with an environment.json, staged
with `--env`; cold check / reload / restart):

| Variant | runs | first open | reload | restart |
|---|---|---|---|---|
| default | 4 | 8.06, 7.26, 7.71, 7.61 s | 553, 566, 625, 551 ms | 4.70, 4.60, 4.65, 4.68 s |
| off | 2 | 6.86, 6.64 s | 210, 207 ms | 4.06, 4.05 s |
| client-off | 2 | 7.23, 6.92 s | 309, 317 ms | 4.28, 4.25 s |

Orders: default, off, off, default (06:57–06:59); client-off, default, client-off, default (07:01–07:03).

**Inferred:** the browser bundle's inline source maps (`main-app.js` 12.2 MB) cost the phone most in loading and
parsing it; the compile's share is smaller. Without them Next's overlay shows bundled code for client errors
(`client-off`), and for server errors too (`off`).

**Not measured:** the error overlay's frames with each variant.

Raw: `2026-10-09_07-05-00_source-maps.json`.

## 2026-10-09 — Next's tsc --showConfig run ahead, and import verdicts: **14 Pro first open 11.3 → 7.7 s**

Findings: [tsc-showconfig-ahead](../performance/findings/tsc-showconfig-ahead.md), [import-verdicts](../performance/findings/import-verdicts.md).

**Diagnosis (14 Pro, Lab, next-app copy with `REPOGO_MODULE_TIMING=1` in its environment.json, one run):** Next's
server modules 2.41 s (convert 0.78 s, 0.66 s of it webpack's `bundle5.js`), and a child process
`typescript/bin/tsc` 3.15 s (convert 1.94 s of `_tsc.js`, run 1.07 s) before `next-prepared` at 6.34 s. The run then
failed: WebKit ended the web content process later in it. On the desktop the child's command line is
`tsc --showConfig --project /tsconfig.json --pretty false` (Next's loadJsConfig, `experimental.useTypeScriptCli`
true by default in 16.3.8).

**Phone A/B** (iPhone 14 Pro, iOS 26.6, Runtime Lab built from NodeFS at `c95f9b4`, base case staged from a worktree
at `ec3f3bc`, `--dependencies --restarts 1`; cold check / `next-prepared` / restart):

| Build | runs | cold | `next-prepared` | restart |
|---|---|---|---|---|
| base (`ec3f3bc`) | 4 | 11.45, 11.44, 11.35, 11.23 s | 6.00, 5.93, 5.99, 5.93 s | 4.64, 4.64, 4.62, 4.66 s |
| tsc ahead, port not transferred | 2 | **failed**: `TypeError` at postMessage stopped Next's start | — | — |
| tsc ahead, no verdicts | 2 | 10.47, 11.42 s | 5.13, 6.15 s | **6.85, 6.95 s** (waited 2.3 s for the thread) |
| tsc ahead + verdicts (released) | 2 | **7.80, 7.59 s** | **2.10, 2.12 s** | 4.60, 4.74 s |

Order: base, fail, fail, base; ahead, base, ahead, base; ahead+verdicts, base, ahead+verdicts, base (05:02–05:13).
The thread's `child-ahead` line: 2.5 s and 2.3 s waited without verdicts; 0.22 s and 0–3 ms waited with them.

**Output check:** the thread's `--showConfig` output against native Node 22.19 `tsc` on next-app: `compilerOptions`
equal, 19 `files` each.

**Desktop A/B** (`experiments/worker-cold/run.mjs`, base `ec3f3bc` shipped, 3+3 alternated; WebKit nest stopped
unfinished when the release started):

| First page, median | base | change |
|---|---|---|
| Chromium next-app first open / reopen | 3.91 / 2.16 s | 3.80 / 2.08 s |
| WebKit next-app first open / reopen | 4.91 / 2.82 s | 4.24 / 2.85 s |
| Chromium nest first open / reopen | 939 / 279 ms | 862 / 299 ms |

Two earlier desktop loops hung (the harness had no per-run limit and left nodefs-serve holding a pipe); the harness
now limits each run (`RUN_LIMIT_MS`) and always ends nodefs-serve. Those runs, overlapping each other, gave only a
correctness check (all 200).

Raw: `2026-10-09_05-15-00_lab-tsc-ahead-next-app.json`, `2026-10-09_05-50-00_tsc-ahead-desktop.json`.

## 2026-10-09 — Tuning NextSWC's Rust build: **17% faster compiles, 29% smaller, the iPad's open unchanged**

Finding: [native-swc](../performance/findings/native-swc.md).

**Hypothesis:** the experiment's Rust build used Rust's default release profile (no LTO, 16 codegen units, the system
allocator) and serialized each result twice; tuning it makes each compile faster and the linked library smaller. Keep
a setting if it compiles faster or smaller with identical output. Not expected to shorten the iPad's open, which the
earlier stage trace showed waits on the runtime thread.

**Builds:** from `experiments/next-swc` (Next 16.3.8 transforms, SWC core 73.0.0, nightly-2026-07-29), each variant
built on top of the last: **B** `lto = "fat"`, `codegen-units = 1`; **C** B + mimalloc (`mimalloc` 0.1.52,
`#[global_allocator]`); **D** C + `serde_json::to_string(&output)` instead of `to_value` then `to_string`. A clean
fat-LTO build took 2 m 24 s (macOS) and 2 m 10 s (iOS) on the M3 Pro.

**macOS method:** a Swift probe per build (`next-swc-probe`, one process per round, 305 requests); corpus
`Scripts/corpus.py` (300 of next-app's `next/dist/client` and `next/dist/shared/lib` files, seed 1, plus its `.tsx`
files; 1,432 KB; sha256 `00b6e91d03e0`); `Scripts/builds.py`, 5 rounds rotating the order, every output checked equal
to the first build's. The baseline's binary twice (A/A) gives the noise. Measured while the machine was otherwise idle; a
first try during a Rust build swung 182–504 ms and was discarded.

| Comparison | Baseline | Baseline again (A/A) | Variant |
|---|---|---|---|
| base, B, base | 113.3 ms (109.3–151.1) | 109.6 (108.3–163.7) | B 109.2 (108.6–114.0) |
| base, B, C, base | 111.5 (110.7–161.5) | 113.9 (110.4–171.0) | B 110.8; **C 93.8 (93.4–98.6)** |
| base, C, D, base | 115.5 (112.9–157.8) | 111.3 (108.9–160.4) | C 95.1; **D 94.4 (91.5–98.2)** |
| base, D (`Scripts/builds.py`) | 101.6 (100.3–157.7) | — | D 84.2 (82.9–123.6) |

Medians of 5 rounds' summed compile time (range). macOS probe binary: 52.4 MB (base) → 33.9 MB (B).

**iOS size** (`size.sh`'s method: a dead-stripped arm64 executable calling the library, stripped, minus an empty one):
**37.31 MiB → 26.33 MiB** added; gzip -9 of the executables 12.1 → 9.1 MiB. Runtime Lab's app: 54 → 37 MB.

**iPad:** Runtime Lab built twice from `75f1e5c` (runtime unchanged), with the old library (harness `4bc8361e266b`)
and with D (`cc3d2b59d017`), installed in turn with `devicectl` before each run; one staged next-app case
(`next-app-dfcbecbe`), all runs `--native-swc`, cold first open, thermal nominal. Raw:
`benchmarks/2026-10-09_12-30_lab-native-swc-tuned-ipad-{1..4}-*.json` (gitignored).

| Run | Library | Cold load | `next-prepared` | First `GET /` | Compile per call (median / p90) | Compile, summed | SWC busy |
|---|---|---:|---:|---:|---:|---:|---:|
| `8f7250a5` | old | 11,467 ms | 3,674 ms | 5.2 s | 1.5 / 3.9 ms | 1,455 ms | 3,323 ms |
| `6b8695d7` | tuned | 11,730 ms | 3,710 ms | 5.3 s | 1.2 / 3.5 ms | 1,304 ms | 2,747 ms |
| `4d553c86` | old | 11,227 ms | 3,702 ms | 5.2 s | 1.6 / 5.0 ms | 1,642 ms | 3,274 ms |
| `83dc4124` | tuned | 11,296 ms | 3,650 ms | 5.3 s | 1.2 / 3.4 ms | 1,276 ms | 3,332 ms |

**Measured:** LTO alone didn't change speed but shrank the library by about a third; mimalloc made compiles about 16%
faster on the Mac; serializing once changed nothing measurable. On the iPad each compile is about 20% faster and the
summed compile 15% lower, but the cold open and first page did not change (within the spread). Fixture parity with
SWC's WASM build still holds (`swift test`, 5 tests).

**Not measured:** memory (mimalloc keeps more memory in its own pools), other devices, CPU across processes.

## 2026-10-09 — Where a native SWC call's time goes: **the reply waits on the runtime thread; native 0.5 s faster on 0.1.64**

Finding: [native-swc](../performance/findings/native-swc.md). The next experiment the earlier iPad run named.

**Hypothesis (diagnostic first):** native calls spend their round trips crossing the page's and Swift's main threads,
which the runtime's NodeFS relay also uses; if so, a transport that skips them (the worker fetching Swift's loopback
directly) would help. Measure each hop before building one.

**What ran:** `84e61c1` (0.1.64, released by another session) + this change: every native call carries wall-clock
stamps from the worker (`sent`, `back`), the page (`pageIn`, `pageOut`) and Swift (`swiftIn`, `start`, `end`,
`swiftOut`); `swc-pool.js`'s settled line reports each stage's median, p90, max and sum (`nativeStages`), the most
compiles at once (`nativeConcurrency`), and the runtime thread's time parsing native replies (`nativeParseMS`) and
keeping results in the cache (`cacheKeepMS`, both sides). Stamps mix Swift's `Date` and the page's and worker's
`performance.timeOrigin + now()`; no stage came out negative. Runtime Lab Release, harness `4bc8361e266b`, iPad Pro 11"
(2018), iPadOS 26.7.1; next-app staged as before (project `6c7aa82baee3`), cold first open (empty store), thermal
nominal throughout. Raw: `benchmarks/2026-10-09_11-00_lab-native-swc-stages-ipad-{1..6}-*.json` (gitignored). Chrome
and Safari skipped (the handler exists only in Lab).

**Per call, two native runs** (runtime `3746573f06eb`; ms, median / p90 / max):

| Stage | Run `84bdbbbe` | Run `5c943ef5` |
|---|---|---|
| worker → page | 0.4 / 1.2 / 4.8 | 0.6 / 1.5 / 3.6 |
| page → Swift | 0.3 / 0.4 / 1.7 | 0.3 / 0.8 / 6.3 |
| waiting for a thread in Swift | 0 / 0.1 / 1.0 | 0 / 0.1 / 1.7 |
| compile | 1.5 / 4.0 / 280 | 1.5 / 4.5 / 296 |
| back to Swift's main thread | 0 / 0.1 / 6.0 | 0 / 0.1 / 0.6 |
| Swift → page | 0.3 / 1.0 / 22.6 | 0.4 / 1.6 / 23.9 |
| page → worker, until it reads the reply | **16.7 / 72.8 / 806** | **30.9 / 113 / 845** |

Up to 8 compiles at once (all cores). Of 22.4 / 25.9 s summed round trips, 20.2 / 23.7 s is the last stage.

**Then native against WASM**, alternated (runtime `45fc334a62d5`, adds the parse/cache timing):

| Run | SWC | Cold load | `next-prepared` | First `GET /` | Compile, summed | SWC busy | Parse + cache keep |
|---|---|---:|---:|---:|---:|---:|---:|
| `5510803a` | WASM | 12,068 ms | 3,648 ms | 6.0 s | 3,729 ms | 3,510 ms | — + 87 ms |
| `fe40eeb4` | native | 11,207 ms | 3,637 ms | 5.2 s | 1,524 ms | 2,579 ms | 25 + 53 ms |
| `5c38290b` | WASM | 11,973 ms | 3,646 ms | 6.0 s | 2,612 ms | 3,201 ms | — + 79 ms |
| `64452b02` | native | 11,847 ms | 3,666 ms | 5.3 s | 1,262 ms | 2,849 ms | 26 + 59 ms |

390 transforms, no fallbacks, every run passed; warm reloads 860–891 ms.

**Measured:** the bridge is not where native calls wait: each WebKit crossing is under a millisecond at the median and
Swift's threads are free. The reply waits in the runtime worker's queue (17–31 ms median) because that thread is busy
running webpack and Next. On 0.1.64, native's cold first opens (11.21, 11.85 s) were both faster than WASM's (12.07,
11.97 s): medians 11.53 against 12.02 s, about 0.5 s; the first page answered 0.7–0.8 s sooner in all four;
`next-prepared` was the same on both sides, so the earlier 0.4–0.9 s gap at 0.1.62 did not recur. Native replies cost
the runtime thread about 80 ms in all (parse plus cache), less than WASM's cache keep alone.

**Inferred:** a loopback transport would not help: it would skip hops that take under a millisecond, and the reply
would still wait for the runtime thread. What's left on the SWC side is small: compiles are 1.3–1.5 s across 8
cores, and the runtime thread's share is ~80 ms. A faster open needs less work on the runtime thread.

**Not measured:** CPU across processes, memory, energy; other devices; a project bigger than next-app.

## 2026-10-09 — Native SWC in Runtime Lab on the iPad: **compiles in a third of the time, first open unchanged**

Finding: [native-swc](../performance/findings/native-swc.md). First phone run of native SWC.

**Hypothesis:** Next's async transforms compiled natively (NextSWC: Next 16.3.8's `next-custom-transforms`, Rust, C
ABI, `experiments/next-swc`) instead of in SWC's WebAssembly pool make a Next first open faster on a device, despite
each call crossing WebKit's bridge. Keep it if the cold first open is faster beyond the spread; drop it otherwise.

**What ran:** runtime `62fc1e3`+wt: `swc-pool.js` takes `native` (async transforms go to the app, no WASM workers
start; cache and stats unchanged), `host.js` relays them to a `nodeSWC` script message handler when the page has one,
and `worker.js` uses it only with `REPOGO_NATIVE_SWC=1`. Runtime Lab links NextSWC (`apps/lab/project.yml`) and
registers `NativeSWCMessages` (`apps/lab/Sources/NativeSWC.swift`) only when launched with `--native-swc`
(`lab.mjs run --native-swc`), which also sets the variable; each call compiles on a detached task, and the reply
carries the compile's `ms`. RepoGo and `NodeSiteHosts` register no `nodeSWC`, so nothing changes there. The
xcframework is the one built at `98ae650` (`Scripts/build.sh`, not tracked).

**Conditions:** iPad Pro 11" (2018, iPad8,1, A12X, 8 cores), iPadOS 26.7.1, connected over the local network; Runtime
Lab Release (harness `30ae22586cec`). One staged case, `lab.mjs stage apps/demo/examples/next-app --dependencies`
(check: `title` = "Next.js in the browser"; case `next-app-8385fee6`, runtime hash `a79d4f98cf91`, project
`506f86762ec8`), run four times in the order native, WASM, native, WASM. Each run is a new persistent website store, so
the transform cache is empty (0 hits): every transform compiles. Thermal state nominal throughout (no cooling wait).
Chrome and Safari skipped: Lab is the only place the handler exists. Raw:
`benchmarks/2026-10-09_09-50_lab-native-swc-ipad-{1..4}-*.json` (gitignored).

| Run | SWC | Cold load | `next-prepared` | First `GET /` (Next's log) | Compile, summed | SWC busy | Parallelism | Round trips, summed | Peak in flight |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 `ea40e9f3` | native | 18,670 ms | 10,221 ms | 5.3 s | 1,543 ms | 3,343 ms | 0.46 | 31,681 ms | 29 |
| 2 `6156aa19` | WASM | 18,577 ms | 9,421 ms | 6.3 s | 4,466 ms | 4,005 ms | 1.12 | 18,724 ms | 20 |
| 3 `c390d51e` | native | 17,903 ms | 9,803 ms | 5.4 s | 1,523 ms | 3,374 ms | 0.45 | 34,392 ms | 31 |
| 4 `375c4f28` | WASM | 17,712 ms | 9,280 ms | 6.0 s | 2,974 ms | 3,569 ms | 0.83 | 14,449 ms | 21 |

390 transforms in every run, no fallbacks. Warm reloads 846–938 ms on both sides.

**Measured:** native SWC needs about a third to a half of the compile time (1.5 s against 3.0–4.5 s summed across
calls) and the first `GET /` came 0.6–1.0 s sooner. The cold first open did not get faster: 18.67 / 17.90 s native
against 18.58 / 17.71 s WASM, within the spread, because `next-prepared` came 0.4–0.9 s later on the native runs.

**Inferred, not shown:** native compiles are not the bottleneck while SWC is busy: native parallelism is 0.46 (the
compiles sit idle half of the ~3.4 s window) and the summed round trips (bridge plus queueing) grew to 32–34 s, so the
calls wait on the bridge and on what feeds them, not on compiling. Why `next-prepared`, which comes before any
transform, is later with native is unknown: the native runs differ there only in the larger app (NextSWC linked, about
37 MiB) and in starting no WASM workers; two runs a side can't separate it from noise.

**Not measured:** CPU across processes, memory, energy; Vite and Nuxt (they don't use SWC, and Lab has no runner for
Nuxt's dev command); the 14 Pro or the Air.

## 2026-10-09 — Tuning the C is_utf8 against simdutf8: **a tie in WebKit, within 4% in Chromium, C ahead on ASCII**

Finding: [wasm-buffer](../performance/findings/wasm-buffer.md). Exploratory microbench; the runtime keeps the Rust module.

**Steps** (`experiments/wasm-buffer-c/buffer.c`, each built with `build.sh`, `OPT` and `OUT_WASM` choosing the level and
output; timed with `EXTRA=name=path,… node experiments/wasm-buffer-c/bench.mjs --rounds 5` beside the shipped Rust):
- **v3:** simdutf8's structure, read from its source (`simdutf8-0.1.5/src/implementation`): a first loop over the
  leading ASCII (128 bytes a step here) carrying nothing, and the ASCII test as `all_true(lt(v, 0x80))` instead of
  `bitmask`. Built at `-O3`, `-O2`, `-Os`: no difference between them.
- **Disassembly:** clang's `-S` output for the C and wabt 1.0.36 for the Rust module (wabt couldn't read clang 21's
  module). C's `is_utf8` had 29 `v128.const` (the lookup tables and splats, inside the loop), Rust's 22.
- **v4:** the tables and constants read once a call from an external array the compiler can't fold back into
  constants (`repogo_utf8_tables`), passed into the block check: 5 `v128.const` left.

| µs per call (Chromium / WebKit) | Rust | C v2 | C v3 | C v4 |
|---|---|---|---|---|
| `is_utf8` 1 MB ASCII | 11 / 11 | 15 / 16 | 9.96 / 9.77 | 9.91 / 9.77 |
| `is_utf8` 64 KB ASCII | 0.67 / 0.61 | 0.97 / 1.01 | 0.52 / 0.52 | 0.52 / 0.52 |
| `is_utf8` 1 MB mixed | 82 / 82 | 99 / 90 | 97 / 82 | 85 / 82 |
| `is_utf8` 1 MB CJK | 83 / 82 | 99 / 90 | 97 / 82 | 86 / 82 |
| `is_utf8` 64 KB mixed | 5.10 / 5.13 | 6.23 / 5.62 | 6.05 / 5.13 | 5.30 / 5.13 |
| `is_utf8` 4 KB mixed | 0.33 / 0.35 | 0.42 / 0.35 | 0.40 / 0.35 | 0.35 / 0.35 |

**Correctness:** every build agrees with `TextDecoder` on all 7,104 cases in both engines.

**Inferred:** WebKit hoists the constants out of the loop itself; Chromium rebuilt them each time, the C port's last
Chromium gap. With the same algorithm and the constants held in locals, C and Rust run within a few percent; C's
128-byte ASCII prefix is 10–20% faster on ASCII than simdutf8's 64-byte one.

**Not measured:** the phone.

Raw: `2026-10-09_03-55-00_wasm-buffer-c-tuning.json`.

## 2026-10-09 — Rust's is_ascii, 128 bytes a step: **as fast as C, 3–4× faster than before**

Finding: [wasm-buffer](../performance/findings/wasm-buffer.md).

**Change:** `packages/node/buffer-rs/src/lib.rs` `is_ascii` OR-combines eight 16-byte loads (128 bytes) and tests their
high bits once, then 16-byte blocks, then bytes, the C version's loop. Built with `node packages/node/scripts/wasm.mjs`
(rustc 1.87.0): the unchanged source first rebuilt `buffer.wasm` byte for byte (`82529c1330ac`), so the toolchain
reproduces the shipped module; after the change `c105a0a58e56` (12,143 bytes); `zlib-rs.wasm` and `sha256.wasm`
rebuilt unchanged.

**Run:** `OLD_RUST=<old buffer.wasm> node experiments/wasm-buffer-c/bench.mjs --rounds 5`, the old and new Rust and the
C module in one page per engine. Correctness: all three agree with `TextDecoder` on all 7,104 cases in both engines.
`packages/node/test/buffer-rs.browser.mjs` (loaded, missing, invalid module) passes in both; unit tests 203 pass.

| µs per call (Chromium / WebKit) | old Rust | new Rust | C |
|---|---|---|---|
| `is_ascii` 4 KB | 0.15 / 0.18 | 0.05 / 0.05 | 0.05 / 0.05 |
| `is_ascii` 64 KB | 2.17 / 2.56 | 0.61 / 0.67 | 0.60 / 0.64 |
| `is_ascii` 1 MB | 34 / 41 | 11 / 11 | 10 / 10 |
| `is_ascii` 1 MB + copy | 49 / 55 | 25 / 25 | 24 / 23 |
| `is_utf8` 1 MB mixed | 82 / 82 | 84 / 82 | 100 / 86 |

**Not measured:** the phone; any application effect (rarely called; microseconds a megabyte).

Raw: `2026-10-09_03-40-00_rust-is-ascii-128.json`.

## 2026-10-09 — Buffer's validators in C against the Rust module: **C `is_ascii` 3.3–4× faster; Rust's `is_utf8` 5–35% faster**

Finding: [wasm-buffer](../performance/findings/wasm-buffer.md). Exploratory microbench; nothing in the runtime changed.

**What:** `experiments/wasm-buffer-c/buffer.c`, the Rust module's ABI (`allocate`, `release`, `is_ascii`, `is_utf8`) in C:
`is_ascii` OR-reduces 64 (v1) then 128 (v2) bytes a step; `is_utf8` is the Keiser–Lemire lookup algorithm (as in
simdutf8) on WebAssembly SIMD with a 64-byte ASCII fast path, error checked each block (v1) or once at the end (v2).
Built with Apple clang 21 (`--target=wasm32 -O3 -msimd128`) and rustup's stable `rust-lld -flavor wasm`
(`build.sh`): 2,123 bytes (v2) against Rust's 12,019. Rust: the shipped `packages/node/app/buffer.wasm`.

**How:** `node experiments/wasm-buffer-c/bench.mjs --rounds 5`, Playwright Chromium 151.0.7922.34 and WebKit 26.5, M3
Pro; one page per engine; each variant's time per call is the median of 5 alternating rounds (each round repeats
until ≥ 20 ms). "+ copy" includes the copy into WebAssembly memory buffer-rust.js makes each call.

**Correctness:** 7,104 inputs (edge cases at block boundaries, 6,000 fuzzed, 2,917 valid): C and Rust agree with
`TextDecoder` fatal on every one, in both engines, both versions.

| µs per call, v2 (Chromium / WebKit) | Rust | C | TextDecoder (runtime fallback) |
|---|---|---|---|
| `is_ascii` 64 KB | 2.28 / 2.69 | 0.63 / 0.67 | `every`: 338 / 273 (v1 run) |
| `is_ascii` 1 MB | 36 / 45 | 11 / 11 | `every`: 5,350 / 4,375 (v1 run) |
| `is_utf8` 1 MB ASCII | 11 / 11 | 16 / 17 | 191 / 328 |
| `is_utf8` 1 MB mixed | 86 / 90 | 100 / 94 | 1,066 / 2,063 |
| `is_utf8` 1 MB CJK | 82 / 86 | 100 / 94 | 697 / 1,125 |
| `is_utf8` 64 KB mixed | 5.40 / 5.37 | 6.54 / 5.86 | 61 / 133 |

v1 (errors checked each block, 64-byte ASCII steps): `is_ascii` 1 MB 13 / 16 µs, `is_utf8` 1 MB mixed 102 / 94 µs.
The copy into WebAssembly memory adds ~15 µs per MB to either.

**Inferred:** the gap is the algorithm, not the language: Rust's `is_ascii` checks 16 bytes a step, C's 128; the
same loop in Rust would be expected to match C. For `is_utf8`, simdutf8's tuned loop beats this C port. Both kernels
are 10–20× faster than the TextDecoder fallback, as the finding's earlier numbers say.

**Not measured:** the phone; any application effect (the finding estimates milliseconds).

Raw: `2026-10-09_03-30-00_wasm-buffer-c.json`.

## 2026-10-09 — Everything since 0.1.61 on the iPhone 14 Pro in Lab: **next-app's first open ~1.1× faster, restart 4%; Swift's tree 2.4×**

Findings: [read-ahead](../performance/findings/read-ahead.md), [dynamic-import-precheck](../performance/findings/dynamic-import-precheck.md),
[async-reads](../performance/findings/async-reads.md), [nodefs-tree-walk](../performance/findings/nodefs-tree-walk.md),
[same-static-copies](../performance/findings/same-static-copies.md).

**Builds:** base = the 0.1.61 runtime (case `next-app-6dd8d238-base`, staged from a worktree at `5ae1dd8`) with Lab
built from NodeFS at `5ae1dd8` (harness `4bf22a849783`); change = the `c95f9b4` runtime (case `next-app-786e1028`)
with Lab built from NodeFS at `c95f9b4` (harness `2a8f9679f6ca`). Lab reinstalled before each side
(`install.sh`), order base, change, change, base, 02:24–02:29. Lab serves NodeFS without WebRuntime's stored packs
(RepoGo has them), so its Swift times are the live walk's.

| | base | change |
|---|---|---|
| cold check | 13.16, 12.52 s | 12.02, 11.28 s |
| cold `next-prepared` | 7.59, 6.58 s | 6.43, 5.93 s |
| cold sync XHRs | 341: 4.54, 3.60 s | 81: 2.10, 2.13 s |
| cold `loopback:tree` (27 calls) | 1.14, 1.18 s | 0.47, 0.48 s |
| reload | 656, 666 ms | 605, 517 ms |
| restart | 4.78, 4.78 s | 4.59, 4.59 s |
| restart sync XHRs | 18–19: 0.21 s | 14: 0.14 s |

**Earlier tonight:** a probe run (the read-ahead case on the old Lab) passed at 02:21 and was deleted as a phone
availability check, not a comparison. Before 02:20 two attempts stalled with the phone locked (see above).

**Inferred:** the first open's remaining extra over a restart (~7 s) is mostly SWC (390 transforms, ~3.5 s of worker
time on the base's first open), the 62 `pack-folder`s webpack reaches (~2.3 s summed, part async now) and Sucrase.

Raw: `2026-10-09_02-30-00_lab-all-changes-next-app.json`.

## 2026-10-09 — Next's unchanged static chunks moved aside, not copied again: **Chromium reopen 2.39 → 2.13 s**

Finding: [same-static-copies](../performance/findings/same-static-copies.md).

**Builds:** base `55e1991` (shipped), change `55e1991`+wt (memory.js `copies`, worker.js `diskCopies`, store.js
`keysWith`). `experiments/worker-cold/run.mjs apps/demo/examples/next-app`, alternated B C C B B C per engine.

| next-app first page, median (runs) | base | change |
|---|---|---|
| Chromium first open | 3.60 s (3.56–3.77) | 3.72 s (3.57–4.14) |
| Chromium reopen | 2.39 s (2.30–2.46) | 2.13 s (2.10–2.16) |
| WebKit first open | 4.45 s (4.22–4.71) | 4.45 s (4.32–4.54) |
| WebKit reopen | 2.74 s (2.70–2.85) | 2.69 s (2.65–2.77) |

**Measured:** a reopen's `persist/batch` uploads 0.12, 4.20, 4.19, 4.22, 0.17 MB → 0.12, 0.31 MB; `main-app.js`
(12,188,110 bytes) the same each start (SHA-1 `b50305b1…`), and the same on disk after a reopen moved it back.
Sync XHRs: first open 158 → 160, reopen 79 → 78. All 24 loads 200. A first version stat'ed every static file Next
deleted (first open +19 XHRs); it now looks only at paths the store remembers.

**Not measured:** the phone (locked); WebKit's reopen difference is within its spread.

Raw: `2026-10-09_03-40-00_same-static-copies.json`.

## 2026-10-09 — Async reads and a faster NodeFS tree walk: **desktop only; the phone A/B blocked**

Findings: [async-reads](../performance/findings/async-reads.md), [nodefs-tree-walk](../performance/findings/nodefs-tree-walk.md).

**Async reads:** base `ffa81f3` (runtime.js `72d91e89d47b`), change `ffa81f3`+wt memory.js (`ec13fdd19cf7`);
`experiments/worker-cold/run.mjs apps/demo/examples/next-app`, alternated, nodefs-serve unchanged. All 36 loads 200.

| next-app first page, median (runs) | base | change |
|---|---|---|
| Chromium first open (3+3) | 4.05 s (3.47–4.19) | 3.59 s (3.53–3.65) |
| Chromium reopen | 2.31 s (2.24–2.32) | 2.28 s (2.23–2.31) |
| WebKit first open (6+6) | 4.60 s (4.42–5.33) | 4.41 s (4.12–4.79) |
| WebKit reopen | 2.68 s (2.65–2.80) | 2.72 s (2.66–2.84) |

Sync XHRs on a first open 204 → 158, on a reopen 83 → 79.

**Tree walk:** `experiments/nodefs-tree` probe, `swiftc -O`, M3 Pro, `/node_modules/next` (9,240 entries): walk
72.7–80.2 → 34.0–38.8 ms, `respond` 86.6–93.1 → 46.4–49.6 ms (runs 2–5 of 5). Every route's answer parses equal.

**Phone, not measured:** a Lab A/B on the 14 Pro (Lab rebuilt with the old and new NodeFS in turn) stalled on its first
run at 01:46 with an empty run folder; the phone was most likely locked. Stopped; no result. The phone's Lab is left
with the old NodeFS.

Raw: `2026-10-09_03-00-00_async-reads-tree-walk.json`.

## 2026-10-09 — Read-ahead on the iPhone 14 Pro in Runtime Lab: **next-app's first open ~4% faster; sync XHRs 341 → 120, but still ~3 s**

Finding: [read-ahead](../performance/findings/read-ahead.md).

**Builds:** Lab staged each runtime from source: base from a worktree at `5ae1dd8` (0.1.61, Lab runtime hash
`33befd55150d`), change from `5ae1dd8`+wt (`be1c72650462`; checked: the base's runtime.js has no read-ahead code).
Lab installed on the phone from `5ae1dd8`+wt (`install.sh`), harness `4bf22a849783`.

**Run:** `node apps/lab/scripts/lab.mjs run <case> --device <device-id>`, next-app staged with
`--dependencies --restarts 1` and a title check, order base, change, change, base, back to back (22:13–22:16).
Each cold phase opened an empty store (`fs-store` `reset: true`). Chrome and Safari: see the desktop section.
Raw: `2026-10-09_02-20-00_lab-read-ahead-next-app.json`.

| | base | change |
|---|---|---|
| cold check | 12.45, 12.89 s | 12.13, 12.26 s |
| cold `next-prepared` | 6.63, 7.58 s | 6.51, 6.62 s |
| cold sync XHRs (at the first page) | 341: 3.54, 4.50 s | 120: 3.08, 3.00 s |
| reload | 589, 634 ms | 640, 637 ms |
| restart | 4.82, 4.65 s | 5.29, 4.83 s (one `next-prepared` 1.81 s against ~1.2) |

**Measured:**
- The 120 XHRs left cost ~25 ms each: 62 `pack-folder`s the loader couldn't see (1.46 s), 27 trees (1.05 s; next's
  own ~0.9 s at the start, as in RepoGo's logs), 49 reads.
- Waits on fetches ahead: `hitMS` 465 ms over 262 store hits.
- SWC pool on the base's first open: 390 transforms, 3.45 s of worker time, `busyMS` 2.86 s; a restart takes them
  all from the store.

**Inferred:** on the phone the first open's extra over a restart (~7.6 s) is about half transport and half work a
restart takes from the store (SWC, Sucrase) or never repeats. Fetching ahead removes requests but not the cost of
the ones it can't predict, which are the bigger ones here.

**Not measured:** RepoGo (no release); memory.

## 2026-10-08 — Fetching ahead what the loader will read (`read-ahead`): **first opens of next-app 1.2×, nest and express 1.5× on the desktop; reopens unchanged**

Findings: [read-ahead](../performance/findings/read-ahead.md), [dynamic-import-precheck](../performance/findings/dynamic-import-precheck.md).

**Builds:** base = the shipped 0.1.61 (`5ae1dd8`, `runtime.js` `62f3e2315473`); change = `5ae1dd8`+wt, `bun run ship`
(version `7f8507bb2984`, `runtime.js` `72d91e89d47b`). Tree otherwise clean.

**Harness:** `experiments/worker-cold/run.mjs <project> --browser <engine> --runtime <folder>` (new, tracked): the
runtime's host page over nodefs-serve's real routes, cross-origin isolated, `npm run dev` then `GET /`; each run in a
new persistent profile (Playwright's ephemeral WebKit opens no OPFS, so the store was off there in a first try): a
first open with an empty store, then a reopen in a new page. Projects: the demo's installed next-app, nest, express.
Order per project and engine: base, change, change, base, base, change. M3 Pro, nothing else heavy running.
Raw: `2026-10-08_23-59-00_read-ahead.json`.

| First page (median, runs) | Chromium base | Chromium change | WebKit base | WebKit change |
|---|---|---|---|---|
| next-app first open | 4.33 s (4.06–4.36) | 3.72 s (3.70–3.81) | 5.17 s (4.75–5.89) | 4.43 s (4.36–4.53) |
| next-app reopen | 2.36 s (2.30–2.47) | 2.34 s (2.34–2.36) | 2.77 s (2.72–2.78) | 2.71 s (2.63–2.76) |
| nest first open | 1.14 s (1.12–1.42) | 0.75 s (0.74–0.76) | 1.34 s (1.20–1.68) | 0.92 s (0.80–0.92) |
| nest reopen | 283 ms (283–285) | 287 ms (284–287) | 345 ms (325–346) | 330 ms (329–332) |
| express first open | 434 ms (427–532) | 320 ms (309–327) | 454 ms (448–528) | 297 ms (295–299) |
| express reopen | 140 ms (138–143) | 142 ms (141–144) | 152 ms (150–158) | 150 ms (149–150) |

**Measured:**
- Sync XHRs on a first open: next-app 534 → 204, nest 281 → 29, express 216 → 24. Reopens unchanged (83, 9, 8).
- Every one of the 72 loads answered 200.
- Base first open, Chromium trace (`experiments/profile/desktop.mjs`, next-app): worker busy 5.46 s against 2.44 s
  on a reopen; `syncRequest` 2.62 s self against 0.40.
- Oracle, one run each: with the previous run's 319 bulk requests as the warm list, the base's blocking batch gave
  5.52 s, the same list fetched ahead 3.85 s.
- nodefs-serve alone, the 457 bulk requests of a next-app first open replayed: 1.4 s one at a time, 0.53 s four at a
  time, 0.43 s eight.
- Sucrase: of the 171 files in next-app's node_modules with `import(` in their text, the parse alone and the transform
  agree on every one; 778 against 1,712 ms (Node 22.19).
- Fetching the unpredicted reads through the file worker too, instead of XHR, was not faster (two runs: 7.5 and
  5.1 s against 5.5 and 5.1 s); dropped. Eight fetches at once against four: no difference on the desktop (two runs).
- A first version looked at every module on a reopen too (nest's reopen 286 → 314 ms, express 140 → 146, 4+4);
  it now looks only once the store has missed something (nest 284.5 → 282, 4+4).

**Inferred:** what's left of a first open over a reopen is mostly CPU a reopen takes from the store (Sucrase on ES
modules, SWC) and requests the loader can't see (webpack's resolver, `.next` lookups, next's own `tree`).

**Not measured:** CPU in the file worker and NodeFS; memory; the phone (Lab A/B next).

## 2026-10-08 — project-r with node:crypto keys (0.1.61): **loads in Chrome; on the 14 Pro webpack's parser overflows WebKit's stack and the web process ends**

**Build:** runtime 0.1.61, which adds asymmetric keys and signatures (see `TIMELINE.md`).

**Chrome:**
- project-r's `code/web` was staged with its installed `node_modules` (`--dependencies`, `--env`), plus the
  `lightningcss-wasm` the phone's installer adds.
- Before 0.1.61, `/` was 500: `crypto.createPrivateKey is not available` (Firebase Admin's `cert(serviceAccount)`).
- On 0.1.61, `GET /` is 200 in 23.4 s (21.9 s in Next), and 0.49 s on reload. The only errors were HMR WebSocket
  403s, which the desktop runner doesn't forward.

**14 Pro:**
- **Layout:** project-r's `code/` has `web/` and `packages/` side by side and no root `package.json`. RepoGo mounts a
  workspace root or the app's own folder, so `web` couldn't reach `../packages`, there or in a real clone. The test
  copy was given a root `package.json` with `workspaces: ["web"]`, in `/tmp`, not the project.
- **Install:** 1,183 packages in 47.0 s, the server in 8.4 s (`next-prepared` 8.7 s).
- **Compile:** `○ Compiling /(scrollable)/page`, then 44 warnings in 2 s of
  `RangeError: Maximum call stack size exceeded`. The stack is `evaluateExpression` / `anonymous`, repeated, which
  is webpack's `JavascriptParser` in `next/dist/compiled/webpack/bundle5.js`; WebKit truncates it, so no module is
  named.
- **End:** the web process ended at 31 s. Its cause, memory or the overflow, isn't known from one run.
- The same warning showed in desktop WebKit for project-p, which still loaded.

**Inferred:**
- A very deep expression in a module that `/` imports (a long chain of `+`, for example) recurses deeper than
  WebKit's worker stack allows; Chrome's is larger.
- Not confirmed: the module, and whether webpack retries it.

**Next:**
1. Run project-r in desktop WebKit to find the module and count the overflows.
2. Then decide between rewriting that recursion in webpack's parser (a `nextAtRoot`-style patch) and running
   webpack where the stack is larger.
3. RepoGo: mount a repository whose app imports siblings outside a workspace.

## 2026-10-08 — The bigger projects in RepoGo on the iPhone 14 Pro: **11 of 13 load**, after two fixes to the copy script

**Run:** the 13 projects that work in desktop Chrome, on runtime 0.1.60, RepoGo Debug on the 14 Pro (iOS 26.6).
- `experiments/desktop-apps-on-phone/run.sh`: each copied alone and fresh by `ios-project` on port 5174.
- A workspace's app goes as the root's files, the app, `packages` and `vendor`.
- These are first opens, so each installs its packages first.

**First pass:** 5 never started (booking, project-k, project-j, project-f, project-m). RepoGo answered `/` with
a 296-byte reply and logged no runtime start.

**Two copy-script fixes (RepoGo `scripts/ios/project.sh`, `examples.sh`):**
- **The port was overwritten.** A RepoGo process ran while the copy landed (iOS relaunched it after
  `--reset-copies` quit). It gave the new folder its own first free port, 5173, and saved over `sites.json`, so 5174
  pointed nowhere. Seen in `sites.json` before and after a launch. Now the scripts copy, then stop any running RepoGo
  (`devicectl process terminate`), then write the ports.
- **A workspace member was missing.** project-f's install failed in a loop (`NodeTarball.Failure code 1`, 0.2 s
  each). Running the installer on the copy on the Mac gave the cause: `Workspace package apiv2 was not found`. The
  slim copy left out a workspace member the lockfile names. `--only` now also copies every member's `package.json`.
- **Logging, runtime source, unreleased:** `NodePackages` logs a tarball failure's own message, which has no URLs.

| Project | App | First page | Server |
|---|---|---|---|
| project-a | apps/docs | 14.6 s | 8.7 s |
| project-a | apps/web | 18.8 s | — |
| booking | apps/web | 22.7 s (after the port fix) | — |
| project-f | apps/project-f | 23.5 s (after both fixes) | — |
| project-e | apps/studio | 25.2 s | 9.1 s |
| project-g | apps/project-g | 25.4 s (the app's own 404) | 8.8 s |
| @owner | apps/web | 26.3 s (after the port fix) | 13.2 s |
| project-h | project-h | 31.5 s | 12.9 s |
| @owner | apps/project-j | 34.6 s (after the port fix) | 12.3 s |
| project-i | (root) | 36.6 s | 11.2 s |
| @owner | apps/connectors | 38.7 s | 13.9 s |
| project-m | apps/web | **not started**: its `environment.json` has `envFrom: ['support-chat']`, so RepoGo asks "Share secrets?" on the phone and waits for a tap; seen twice | — |
| project-n | web | **not done by 120 s**: `○ Compiling / ...` at 10 s, nothing after 105 s (one run) | 8.3 s |

**Not run on the phone:**
- project-e sites (`node:tls`) and RepoGo web (`@swc/core`), which fail in Chrome too;
- project-r, which in Chrome needs `crypto.createPrivateKey` (Firebase Admin), and whose `code/` has no root
  `package.json` for RepoGo to find its app by.

## 2026-10-08 — This Mac's bigger projects in desktop Chrome: **14 of 16 work; a stream fix (0.1.60); `node:tls` and `@swc/core` open**

**The loop:** `node experiments/desktop-apps-on-phone/desktop.mjs [--env] [--restage] <folder>[::<app>]`.
- Runtime Lab stages a copy with `bun install`.
- `apps/lab/scripts/desktop.mjs --next-dev` runs it in Playwright's Chromium, reading the copy's files from disk
  through nodefs-serve. Dev scripts that wrap Next in portless or concurrently are bypassed.
- A project counts as working when its server starts and `/` answers 200, or the app's own 404. Later timeouts on
  page sub-resources don't count.
- These are first starts on a Mac (M3 Pro), so the times say nothing about the phone.

| Project | App | Result | Server |
|---|---|---|---|
| booking | apps/web | works | 2.5 s |
| project-a | apps/web, apps/docs | work | 2.5 s, 3.0 s |
| @owner | apps/web, connectors, project-j | work | 2.4–2.7 s |
| project-e | apps/studio | works | 3.5 s |
| project-e | apps/sites | **fails** | 2.6 s |
| project-i | (root) | works | 2.8 s |
| project-f | apps/project-f | works | 3.1 s |
| project-m | apps/web | works with `--env` (without it, `Missing NEXT_PUBLIC_FIREBASE_API_KEY`) | 2.5 s |
| project-g | apps/project-g | works with `--env`: `/` is the app's own `notFound()` | 3.0 s |
| project-n | web | works | 2.1 s |
| project-h | apps/project-h | works | 3.1 s |
| RepoGo | apps/web | **fails**: `Failed to load native binding` (`@swc/core`, via Vercel Workflow) | — |

**project-e sites:**
- First failure: Firestore's gRPC streams, `Cannot set property pipesCount …`. Fixed in 0.1.60 (see `TIMELINE.md`).
- After the fix: the Chrome tab crashed during the first compile, with `node:tls createSecureContext is not
  available` logged. Not fixed: the runtime has no TLS.

**Regression check after the stream fix:** booking (2.6 s), project-f (3.9 s) and project-a web (3.8 s) still work,
as do the demo's server examples.

**Not run:** WebKit, and the phone; the phone is next.

## 2026-10-08 — This Mac's own projects in RepoGo on the iPad: **every Next app loads after two loader fixes (0.1.58, 0.1.59)**

**Procedure:** `experiments/desktop-apps-on-phone/run.sh`. For each project, RepoGo's `ios-project` runs:
- the Debug `--reset-copies`, which deletes earlier copies;
- writing the port, 5174;
- copying the folder without `node_modules`, build output, git or iOS/Android projects, with env files kept.

Then `repogo-bench` opens it once and reads it at 15, 30, 60, 90 and 120 s. These are **first opens**, so packages
install inside the times.

**Device:** iPad Pro 11-inch (2018, A12X), iOS 26.7.1. Runtime 0.1.57, then 0.1.58 and 0.1.59 for the retests.

**Not run:** the workspaces (project-e, project-m, project-f, RepoGo itself).

**Cleanup also removed:** the 14 demo example copies on the iPad and 16 on the 14 Pro, the standard benchmark's
sites there. `bun run ios-examples` restores them, with new ports.

| Project | Next | Result | Server | First page |
|---|---|---|---|---|
| project-s | 16.3 | page | 12.2 s | 20.9 s |
| video-editor | 16.3 | page | 12.5 s | 29.4 s |
| sobriety-badge | 16.3 | page | 14.9 s | 29.7 s |
| project-t | 16.4 | page | 13.5 s | 32.1 s |
| personal-site | 16.2 | page | 21.0 s | 43.2 s |
| project-o | 16.3 | page on **0.1.58** (on 0.1.57, 14 Pro: `Unexpected keyword 'export'`) | 14.6 s | 43.6 s |
| react-router-ui | Vite 8 (Node) | page | 13.8 s | 46.3 s |
| large-next-app | 16.3 | page | 21.8 s | 52.8 s |
| project-u | 16.3 | page | 14.6 s | 57.1 s |
| project-p | 16.2 | page on **0.1.58** (on 0.1.57: `Unexpected keyword 'export'`) | 22.8 s | 61.0 s |
| next14-app | **14.2** | page on **0.1.59** (on 0.1.57: shiki default import; on 0.1.58: `Failed to load SWC binary`) | 12.6 s | 62.4 s |
| powerball | 16.3 | page | 15.4 s | 67.0 s |
| project-q | 16.3 | page **after the 120 s window**: `GET / 200 in 71s`, with a memory warning while compiling | — | — |
| markdown-testing, scrolling-mockups | Vite | not started: RepoGo's bundler serves them, not timed | — | — |
| project-i | 16.2 | **copy failed**: 15,046 files (244 MB), devicectl timed out writing to the iPad | — | — |

**The fixes:**
- **0.1.58:** `Module#_compile` converts ES syntax handed in from outside, and WebKit's wording of the error is
  recognised.
- **0.1.58:** an ES module's default import of `__esModule` CommonJS is its whole exports, as in Node.
- **0.1.59:** Next 14.2 tries its WebAssembly SWC first.

Details are in `TIMELINE.md`.

**Not known:**
- whether the slow first pages (60–71 s) are the 2018 iPad or these projects;
- reopen times, since every run here was a first open.

Next: the same list on the 14 Pro and the Air, and project-i's copy as an archive.

## 2026-10-08 — The fresh-per-site procedure on the iPhone Air: **first five sites; astro loads fresh, next-app doesn't within 45 s; run stopped by hand**

This was the first run of `repogo-bench --fresh 5174`. Before each site, RepoGo's `ios-examples --fresh --port 5174
<name>` does three things:
- launches the RepoGo Debug build with `--reset-examples`, which deletes every copied `*-example` folder and its
  `sites.json` entry, then quits. devicectl can't delete files.
- writes the site at port 5174.
- copies that one example.

Every site is therefore a first open, on the same port. The runtime's OPFS store is one file per origin, stamped
with the project's lockfiles and install record, so each new project on 5174 starts with an empty store.

**Build:** runtime 0.1.57, RepoGo `2582bd2a` with the reset hook uncommitted. iPhone Air, iOS 27.0.

**Stopped:** at the user's request the run was stopped during nuxt. The script saved no JSON; the numbers are from
its console log.

| Site | Outcome | Server | First page | Requests |
|---|---|---|---|---|
| astro | page | 5.8 s | 9.54 s | 6 |
| express | page | 0.9 s | 1.41 s | 6 |
| hono | page | 0.2 s | 0.24 s | 5 |
| nest | page | 1.9 s | 2.41 s | 7 |
| next-app | **not done by 45 s** | 4.6 s (`next-prepared` 4.62 s) | — | 1 |

**Against the all-at-once run an hour earlier** (same build and phone, copies already present, not fresh):
- astro wasn't done by 45 s there and loaded here.
- next-app loaded in 9.52 s there and wasn't done here.

Each is one run, so neither difference is explained. Next: rerun next-app fresh alone and read past 45 s.

**Also killed by this stop:** the cleanup's `pkill` pattern matched another session's devicectl launch, an iPad
RepoGo Clip benchmark (`-BenchStages lazy`), and ended it. That run's results are incomplete.

## 2026-10-08 — Every demo example in RepoGo on the iPhone Air, 0.1.57 (the relay on): **9 of 10 Node sites load; astro doesn't answer within 45 s; no earlier Air run to compare**

Finding: [message-handler-transport](../performance/findings/message-handler-transport.md). This is the first
run on this device, so there's no regression comparison.

**Build:** runtime 0.1.57 (`463d11c`). RepoGo Debug was built from `de142120` with the 0.1.57 pin uncommitted and
other sessions' uncommitted work; the pin was committed afterwards as `2582bd2a`. The installed app's
`Runtime/node/version` is `c9ab1371ef96`, which is 0.1.57's.

**Device:** iPhone Air, iOS 27.0 (devicectl and UDID `<device-id>`).

**Preparation:**
- `bun run ios-examples` (RepoGo) copied all 16 examples, without `node_modules`, as `<name>-example`.
- The Air had no `Library/Application Support/LocalHost/sites.json`: its local data started at 17:21 and RepoGo
  hadn't listed ports. It was written by hand in RepoGo's format, `[{root, port}]`, with ports 5173–5188 in folder
  order, as `LocalSites.port(for:)` would assign them.

**Run:** `node scripts/repogo-bench.mjs astro express hono nest next-app nuxt react-counter react-router svelte
svelte-5 sveltekit sveltekit-3 tailwind tanstack-router vue websocket --device <device-id>
--version 0.1.57`, one round, a fresh launch per site.

These were **first opens on the Air**: each Node site installed its packages from RepoGo's package cache before
starting, and that time is inside the numbers.

| Site | Outcome | Server started | First page | Requests | Relayed calls (time) / XHR (time) |
|---|---|---|---|---|---|
| hono | page | 0.2 s | 0.33 s | 5 | 8 (10 ms) / 15 (172 ms) |
| websocket | page | 0.8 s | 0.89 s | 4 | 74 (102 ms) / 138 (677 ms) |
| express | page | 1.2 s | 1.44 s | 6 | 76 (115 ms) / 140 (940 ms) |
| nest | page | 2.3 s | 2.41 s | 6 | 95 (132 ms) / 186 (1,647 ms) |
| react-router | page | 2.7 s | 2.95 s | 23 | 348 (470 ms) / 167 (1,701 ms) |
| sveltekit | page | 2.2 s | 3.13 s | 75 | 328 (400 ms) / 103 (1,043 ms) |
| sveltekit-3 | page | 6.3 s | 8.56 s | 80 | 5 (14 ms) / 2 (14 ms), main worker only |
| next-app | page | 4.8 s (`next-prepared` 4.86 s) | 9.52 s | 10 | 236 (367 ms) / 331 (4,922 ms) |
| nuxt | page | 4.2 s | 13.58 s | 149 | 559 (866 ms) / 861 (7,968 ms) |
| astro | **not done by 45 s** | 6.6 s | — | 0 | no `fs-transport` line |
| react-counter, svelte, svelte-5, tailwind, tanstack-router, vue | not started (not timed) | — | — | — | — |

**What was measured:**
- **Errors:** across the whole run, no web process ended, no relayed call gave up, and fallbacks were at most 6
  per site.
- **Relayed calls on the Air:** about 1.2–1.6 ms each, against ~2–15 ms average for the XHRs, which include the
  bulk routes.
- **Astro:** the install finished at 21:24:31, then `Packages changed on port 5173: starting its server again`.
  The server started in 6.6 s (`astro v7.3.8 ready in 1311 ms`), Vite started pre-bundling dependencies, and six
  threads started. No response came by 45 s and no error was logged. The next site's launch ended it.
- **The six client-only examples:** RepoGo's in-browser bundler serves them, not the Node runtime. The ~350 KB
  `forward.pipe_data` pushes in their windows are that page. The script times only the runtime, so it has no number
  for them.

**Script bug, fixed:** the script took a site with no runtime start for a page, after one check (`page NaN`). It
now waits for its next check and records `not started`. The saved JSON's six outcomes were corrected, with a `note`
saying so.

**Contamination:** RepoGo restored the nuxt tab after relaunching, and nuxt's file polling ran during the
react-counter window. The Node sites' launches logged no other site starting (`otherSites` 0).

**Unknown:** why astro's first page didn't come within 45 s. It could be the cold dependency pre-bundle on the Air
or something stuck; one run doesn't say. Next: open astro alone on the Air and read its log past 45 s.

## 2026-10-08 — 0.1.56 in RepoGo on the iPhone 14 Pro, the NodeFS relay on for the bench sites: **all three load; the relay carries few calls on a reopen**

Finding: [message-handler-transport](../performance/findings/message-handler-transport.md).

**Build:** runtime 0.1.56 (`01a5bae`), RepoGo `de142120`+wt. The working tree held other sessions' uncommitted
work; the pin was bumped to 0.1.56 with `bun run runtime-pin`, and `bun run ios-deploy:14pro` built it with
`-user-module-version 0.1.56`. The deploy log had no `Runtime: … @ tag` line, so the script was given
`--version 0.1.56`.

**How it ran:**
- `environment.json` = `{"services":[{"name":"web","cmd":"npm run dev","env":{"REPOGO_FS_RELAY":"1"}}]}`, copied
  to `next-app-example`, `sveltekit-3-example` and `nuxt-example`, none of which had one. Each site's start logged
  `environment.json service web, 1 variable(s)`. Afterwards the files were set back to `{"services":[]}`.
- `node scripts/repogo-bench.mjs next-app sveltekit-3 nuxt --version 0.1.56`: one round, a fresh launch per site,
  the AGENTS.md procedure.

| Site (port) | 0.1.55: server, page | 0.1.56 with the relay: server, page | Relayed calls (main worker), total time |
|---|---|---|---|
| next-app (5177) | 1.3 s, 5.41 s | 1.5 s, 5.78 s | 105, 158 ms (`next-prepared` 1.46 → 1.75 s) |
| sveltekit-3 (5183) | 4.8 s, 8.47 s | 5.7 s, 8.06 s | 4, 14 ms |
| nuxt (5178) | 1.5 s, 3.73 s | 1.4 s, 3.50 s | 2, 5 ms |

- **Measured:** every site loaded, and no web process ended or gave up.
- **Inferred:**
  - A RepoGo reopen with its stores filled makes few small Swift calls, so the relay's ceiling here is about
    0.15 s on next-app and almost nothing on the Vite sites.
  - The differences above are one run each and within run-to-run spread, so none is attributed to the relay.
- **Not measured:** the Rolldown holder's and threads' own relayed calls (`fs-transport` counts only the main
  worker), and a cold first open.

## 2026-10-08 — The NodeFS relay (Atomics + script message handler) in Lab on the 14 Pro: **small calls ~30% faster; cold start ~0.25 s faster in the shipped build, but ~1 s slower in two earlier builds, cause unknown**

Finding: [message-handler-transport](../performance/findings/message-handler-transport.md).

**What changed:** a worker's synchronous call to the site's own NodeFS routes can go through the page:
- `loopback.js` waits with `Atomics.wait` while `host.js` asks WebRuntime's `nodeFS` handler
  (`NodeFSMessages.swift`), which answers what the route would, base64.
- Bulk routes (`tree`, `tree-light`, `sources`, `pack`, `pack-folder`, `batch`) stay on XHR, as do bodies and
  answers over the limit.
- Threads and the Rolldown holder get a port of their own.
- Lab's runtime view registers the handler.

**Where:** iPhone 14 Pro, iOS 26.6, Runtime Lab, next-app staged with `--dependencies --restarts 1` (check: the
title). Thermal state 0 throughout. Desktop can't run the relay, since it needs WebKit's handler. There, the XHR
path was checked with `bun run test`, `node-browser` (93/93) and the demo's next-app and nuxt tests.

**Raw:** `2026-10-08_2030_lab-relay-next-app.json`. Each run's `fs-transport` lifecycle line counts calls through
the page (`native`) and by XHR.

| Build (harness) | Relay runs: cold check, `next-prepared` | XHR runs: cold check, `next-prepared` | Small calls summed (relay / XHR) | `pack-folder` XHRs (relay / XHR) |
|---|---|---|---|---|
| relay on, 4 MiB limit (`00ae82c3`), R X R X | 13.58, 13.01 s; 7.80, 7.57 s | **12.52, 12.24 s**; 6.59, 6.55 s | 474, 470 / 678, 685 ms | 2.66, 2.64 / 1.65, 1.61 s |
| relay on, 64 KiB limit (`13a23676`), R X R X | 13.35, 13.31 s; 7.56, 7.62 s | **12.48, 12.64 s**; 6.78, 6.87 s | 451, 486 / 695, 720 ms | 2.68, 2.73 / 1.63, 1.71 s |
| opt-in, `--fs-relay` (`207f047b`), R X R X R | **12.40, 12.22, 12.31 s**; 6.64, 6.62, 6.65 s | 12.61, 12.55 s; 6.74, 6.78 s | 473, 485, 474 / 669, 702 ms | normal (bulk XHRs 3.50–3.57 vs ~3.36–3.40 s) |

Reload and restart didn't differ beyond their spread (restart 4.54–5.11 s).

**What was measured:**
- 202–205 of the cold start's small calls went through the page, about 1.7 ms each, against ~3.3 ms by XHR.
- In the first two builds, every relay run's `pack-folder` XHRs (235 calls, 47 MB, never relayed) took ~1 s
  longer, which made the cold start ~0.8–1 s slower.
- In the shipped build, that didn't happen in 3 of 3 runs.

**Ruled out:**
- The large answers through the page: the 64 KiB build was still slow.
- An XHR paying a cost right after a relayed call: a probe of timed XHRs right after relayed calls cost
  1.96–2.16 ms, the same as after XHRs (`experiments/webview-probes/transport`, rerun at harness `13a23676`).

**Unknown:**
- Why the earlier builds' bulk XHRs slowed.
- One difference remains: the shipped build registers the handler and posts the port in both modes. The earlier
  baselines registered neither.

**Decision:** released in 0.1.56, off by default. A site opts in with `REPOGO_FS_RELAY=1` in its environment.

## 2026-10-08 — Three WebView ideas, probed in Lab on the iPhone 14 Pro: **shared-memory maximum limits a page to 3 Rolldown memories; a reply handler beats sync XHR 4–5×; `.none` doesn't keep a detached page at speed**

Findings: [wasm-shared-memory-maximum](../performance/findings/wasm-shared-memory-maximum.md),
[message-handler-transport](../performance/findings/message-handler-transport.md),
[webview-inactive-scheduling](../performance/findings/webview-inactive-scheduling.md). Exploratory: probes, not the
runtime.

**Build:** `1e5d7bb`+wt. Uncommitted in the run:
- `apps/lab/Sources/Lab.swift`:
  - a `labRead` `WKScriptMessageHandlerWithReply` that reads a project file in Swift (detached task) and answers it
    base64;
  - a `scheduling-probe` message that opens four extra web views;
  - `makeWebView(inactive:)`.
- `experiments/webview-probes/`: tracked with this entry.
- These docs.
- Others' `apps/demo` work, not in the runtime.

**Where:**
- **Phone:** iPhone 14 Pro, iOS 26.6, Runtime Lab Release. Harness `2c396048` for memory, transport and the
  first scheduling run; `2931ca2f` for the scheduling rerun.
- **Desktop:** the memory probe only, in Playwright's Chromium 151.0.7922.34 and WebKit 26.5 (M3 Pro). Transport and
  scheduling need Lab's Swift, so desktop was skipped for them.

**Conditions:**
- Thermal state 0 before and after every phone run.
- One run per probe. Each static case runs its probe on load (cold) and again on Lab's reload (warm).
- Raw results: `2026-10-08_1951_lab-webview-memory.json`, `2026-10-08_1952_lab-webview-transport.json`,
  `2026-10-08_1952_lab-webview-scheduling.json` (invalid `.none` view), `2026-10-08_1954_lab-webview-scheduling.json`,
  `2026-10-08_1950_desktop-webview-memory.json`.

### Shared WebAssembly memories (`memory`)

Method: one fresh worker per case, holding `WebAssembly.Memory` objects of one shape until one throws or the case's
limit (128; 64 for the Rolldown shapes), then growing the last one by a page. The worker is terminated after each
case, with 1 s between cases. The first case runs again last.

| Shape (pages: initial / maximum) | 14 Pro cold | 14 Pro warm | WebKit 26.5 | Chromium 151 |
|---|---|---|---|---|
| shared 16 / 4096 (256 MiB) | **18**, then `RangeError: Out of memory` | 18 | 128 (limit) | 123, then "could not allocate memory" |
| shared 16 / 16384 (1 GiB) | **6** | 6 | 38 | 123 |
| shared 16 / 65536 (4 GiB) | **3** | 3 | 15 | 123 |
| unshared 16 / 65536 | 128 (limit) | 128 | 128 | 123 |
| Rolldown as 0.1.46 makes it, shared 2048 / 65536 | **3** | 3 | 15 | 64 (limit) |
| shared 2048 / 4096 | **18** | 18 | 64 (limit) | 64 (limit) |
| shared 16 / 4096, again | 18 | 18 | 128 | 123 |

Every held memory still grew.

- **Measured:** on the 14 Pro, a page's workers hold at most 3 shared memories with Rolldown's 4 GiB maximum.
  The count follows the declared maximum and not `initial`: Rolldown's 128 MiB start fits 3, like a 1 MiB start.
  Past the limit the constructor throws `RangeError: Out of memory`; nothing in these runs ended the process.
  A terminated worker's memories came back: the repeat case and the warm run matched the cold one.
- **Inferred:** shared memories reserve their maximum in a limited address-space budget. The totals differ (3 × 4 GiB,
  6 × 1 GiB, 18 × 256 MiB), so the budget isn't a simple sum.
- **Unknown:**
  - whether reservations count toward the memory limit at which iOS ends the web process;
  - how many such memories a real load holds. The runtime loads up to six napi-rs WebAssembly packages (`WASM_BUILDS`
    in `packages/node/src/natives.js`), and Rolldown keeps napi-rs's `maximum: 65536`; the others' maxima weren't
    checked.
  - whether past phone failures logged this `RangeError`. The RepoGo log server wasn't running, so its logs were
    not searched.

### Synchronous reads from a worker (`transport`)

Method: a worker reads the same staged files, `/1B.bin` to `/1MiB.bin`, three ways:
- `xhr`: sync XHR to NodeFS's `read` route, as `loopback.js` does;
- `relay-js`: `Atomics.wait` while the page answers from its memory;
- `relay-swift`: `Atomics.wait` while the page asks `labRead` and decodes with `Uint8Array.fromBase64`, which
  exists on 26.6.

Ten rounds, with the method order rotated each round, after 5 warm-up calls per method and size. Every read's
length and last byte were checked.

| Size (n) | xhr cold / warm | relay-swift cold / warm | relay-js cold / warm |
|---|---|---|---|
| 1 B (200) | 2.00 (p10–p90 1.92–2.14) / 1.98 ms | **0.38** (0.32–0.52) / 0.38 ms | 0.06 / 0.08 ms |
| 4 KiB (200) | 1.96 (1.88–2.04) / 1.96 ms | **0.42** (0.36–0.52) / 0.52 (0.34–0.72) ms | 0.08 / 0.10 ms |
| 64 KiB (100) | 2.08 (2.00–2.16) / 2.08 ms | **0.60** (0.42–0.80) / 0.58 ms | 0.08 / 0.08 ms |
| 1 MiB (30) | 3.52 (3.16–3.92) / 3.80 (3.22–4.30) ms | **1.56** (1.40–1.74) / 1.44 (1.26–1.90) ms | 0.22 / 0.10 ms |

- **Measured:** the reply handler's p90 is below XHR's p10 at every size, in both phases. That saves about 1.5 ms
  per call up to 64 KiB and ~2.1 ms at 1 MiB. XHR at 4 KiB matches the 2.00 ms recorded for `fs-transport`.
- **Not measured:**
  - Lab's main actor was idle; RepoGo's isn't, and the handler answers on the main actor.
  - The runtime's real calls go through `loopback.js` with batching and the OPFS store in front.
- **Estimate (inferred):** recorded loads make ~140–330 blocking Swift calls (0.1.54 next-app cold on the Air:
  ~330 calls, ~4.0 s summed). At ~1.5 ms each that is ~0.2–0.5 s per load, if the calls are on the critical path.
  Most of their summed time is Swift's work, not the transport.

### A page outside the window (`scheduling`)

Method: Lab opens `tick.html` in four more web views, each with its own persistent store:
- `attached`: 1×1 in the window, under the browser view, as `NodeSiteHost` attaches its page;
- `detached-default`, `detached-throttle`, `detached-none`: in no window, with `inactiveSchedulingPolicy` unset,
  `.throttle` and `.none`.

Each page counts a 100 ms page timer, a 100 ms worker timer and 20 ms of busy work every 100 ms, and logs once a
second. The views ran about 39 s, through both phases. The app was in front and the phone unlocked; app suspension
was not tested.

| View (rerun, `2931ca2f`) | Reports | Page timer | Worker timer | Busy work | Largest gap |
|---|---|---|---|---|---|
| attached | 39 in 39.2 s | 377 (9.6/s) | 376 | 60.0 M (100%) | 1.0 s |
| detached, `.none` | 23 in 39.7 s | 44 (1.1/s) | 249 (6.3/s) | 8.7 M (15%) | 2.1 s |
| detached, `.throttle` | 22 in 38.4 s | 43 (1.1/s) | 238 (6.2/s) | 7.4 M (12%) | 2.1 s |
| detached, default | 3, then none | 8 | 22 | 3.8 M | suspended at ~3 s |

The first run, at harness `2c396048`, gave the same attached, default and `.throttle` results. Its `.none` view
was not `.none`: the probe passed `.none` where an Optional was expected, which Swift reads as `nil`, and the run
recorded `policy: default`. That view stopped at ~3 s like the default one. The probe was fixed and run again;
the first run's JSON is kept.

- **Measured, on iOS 26.6:** `.none` keeps a detached page from being suspended, but throttles it as hard as
  `.throttle`. Attaching it to the window, as we do, runs it at full speed.
- **Unknown:** iOS 27. The Air wasn't run.

## 2026-10-08 — Rust/WASM file store, direct and as a shared-memory service, against memory.js and its capacity growth: **Rust and the service stopped; growth revise**

Findings: [`wasm-file-service`](../performance/findings/wasm-file-service.md) (Rust execution, worker transport) and
[`memory-append-growth`](../performance/findings/memory-append-growth.md) (the algorithm). Exploratory synthetic
microbench of isolated stores; no runtime, app, Swift persistence or iPhone involved. Hypotheses and keep/drop
criteria were committed before measuring (`816fc1b`).

**Variants**, all called from one dedicated caller worker in a cross-origin-isolated page: (1) `memory-js`, the
runtime's `files()` over `memory.js` bundled from `packages/node/src` as committed; (2) `memory-js-growth`, the same
with `growth-patch.mjs` (geometric capacity on append) applied to a snapshot; (2b) `js-growth`, a minimal JS store
with exactly the Rust store's algorithm, the control separating memory.js's layering from the language; (3)
`wasm-direct`, `src/lib.rs` (no_std, power-of-two blocks, open-addressed path table) on a shared
`WebAssembly.Memory`, `handle()` called in the caller; (4) `wasm-service`, the same module in a dedicated worker on the
caller's shared memory, Atomics.wait/notify, one outstanding request. Times are complete caller-visible latency:
path/string encoding, copies into the request area, waits, and the copy out of a read. Every operation starts with
`reset()`. memory.js's adapter makes a missing parent folder on the first write into it (the other stores have no
folders).

**Correctness first** (`--tests-only`, then again at the start of each timed run): all variants pass overwrite,
repeated append with stat/read between, empty and missing files, buffer offsets, ownership/mutation after calls, 2,000
files and reset, strings with non-ASCII paths, and a 5 MiB write beyond the 4 MiB request area, in both engines. WASM
also: ENAMETOOLONG, ENOSPC at a 10 MiB memory maximum (store still usable after), ENFILE at 16,384 files. Service also:
a trap answers EIO and every later call fails at once; a 100 ms timeout fails ETIMEDOUT after 105–110 ms and later
calls fail at once; `close()` refuses at once. Found by the tests: **Chromium refuses `TextEncoder.encodeInto()` into
a shared view** (WebKit allows it), so Chromium encodes into a private buffer and copies; **Chromium let a service
blocked in Atomics.wait answer a call 200 ms after `worker.terminate()`** (ETIMEDOUT by 2 s), WebKit timed out at 200 ms.

Command: `node experiments/wasm-file-service/build.mjs && bun experiments/wasm-file-service/run.mjs --engines <e>`,
then `node experiments/wasm-file-service/summarize.mjs <report>`. Order: per engine, fresh page per variant for
tests; cold init on 20 fresh pages (4 rounds, variant order rotating and reversing); timing on 4 fresh pages, each
running all five variants in the rotated/reversed order (timeOps: 7 samples, 20 ms target, ≥100 ms warmup); then in
the same page an OS CPU reading around ~300 ms of each operation; then retained memory on 10 fresh pages. Values below
are the median of the 4 round medians, range of the round medians in parentheses. Machine activity uncontrolled
(user's Chrome and other sessions' tools running). Host Apple M3 Pro, macOS 25.6.0.

Identities: checkout `816fc1b` +wt (only `run.mjs`: progress lines, per-engine save, call timeout; committed as
`9794aae`). store.wasm `d4072b5c4ed98592196c6560b9a6d9ddb23acd213793aac7cb995abe291a7b0b` (2,465 bytes,
nightly-2026-07-29, lib.rs `8491fa77…`); memory.js `129ff4da…` (unchanged source). Bundles differ between the two
reports only by the temp-folder path in Bun's comments (checked by diff): memory-base `b6a1a51f…`/`2b573519…`,
memory-growth `1cdbc919…`/`21d362bf…` (WebKit/Chromium). Raw: `2026-10-08_08-12-23_wasm-file-service.json` (WebKit
26.5), `2026-10-08_08-15-33_wasm-file-service.json` (Chromium 151.0.7922.34).

**Runs that failed:** two full runs with both engines in one process stalled at WebKit's cold pass, right after its
tests passed, at 0% CPU for 11–20 min; both were killed and their reports never written (the Chromium half of the
second had completed; its numbers are in no file and are not used). The runner then gained a per-engine save and a
120 s call timeout; each engine was run on its own and both completed. Cause unknown; not reproduced with WebKit alone.

µs per operation (1 → 2 is the algorithm in memory.js, 2b → 3 Rust execution, 3 → 4 the worker transport; >1× means
the second is faster):

| Chromium 151 | memory-js | memory-js-growth | js-growth | wasm-direct | wasm-service | 1→2 | 2b→3 | 3→4 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 MiB in 1 append | 71.2 (67.2–75.2) | 61.6 (58.4–65.2) | 63.7 (55.5–66.1) | 300 (297–301) | 314 (310–321) | 1.16× | 0.21× | 0.95× |
| 1 MiB in 16 | 417 (349–461) | 105 (99.3–107) | 100 (95.4–102) | 322 (322–325) | 472 (444–485) | 3.97× | 0.31× | 0.68× |
| 1 MiB in 64 | 1619 (1418–1726) | 111 (106–113) | 101 (96.1–103) | 341 (339–343) | 684 (683–688) | 14.6× | 0.30× | 0.50× |
| 1 MiB in 256 | 7029 (6433–8498) | 145 (140–147) | 114 (113–115) | 438 (432–450) | 2031 (2024–2039) | 48.4× | 0.26× | 0.22× |
| 1 MiB in 1024 | 32005 (27430–35785) | 235 (224–241) | 126 (124–135) | 913 (805–967) | 6588 (6374–6778) | 136× | 0.14× | 0.14× |
| 1 MiB in 256 string appends | 8755 (7122–9105) | 967 (938–987) | 877 (869–974) | 910 (894–966) | 2147 (2106–2155) | 9.05× | 0.96× | 0.42× |
| small: write 256 B, stat, read | 2.69 (2.38–2.81) | 2.82 (2.74–3.07) | 0.53 (0.50–0.56) | 1.94 (1.91–1.96) | 24.1 (21.3–24.7) | 0.95× | 0.27× | 0.08× |
| large: write 2 MiB, stat, read | 249 (230–258) | 259 (246–269) | 256 (240–260) | 773 (771–776) | 803 (786–849) | 0.96× | 0.33× | 0.96× |
| mixed log: 256 × 4 KiB, stat each, read every 16th | 6743 (6698–7168) | 504 (494–509) | 448 (437–480) | 1367 (1331–1452) | 4522 (4484–4845) | 13.4× | 0.33× | 0.30× |
| many files: 1000 × 1 KiB, stat all, read all | 1916 (1568–1942) | 1617 (1583–1702) | 718 (639–778) | 2318 (2297–2556) | 20690 (20278–20858) | 1.19× | 0.31× | 0.11× |
| overwrite: one path 256 × 4 KiB | 145 (142–152) | 146 (144–150) | 14.8 (14.3–15.1) | 469 (430–478) | 2023 (2013–2051) | 0.99× | 0.03× | 0.23× |

| WebKit 26.5 | memory-js | memory-js-growth | js-growth | wasm-direct | wasm-service | 1→2 | 2b→3 | 3→4 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 MiB in 1 append | 28.2 (24.4–29.6) | **38.0 (30.2–46.6)** | 25.3 (22.7–26.5) | 28.2 (28.0–37.9) | 52.2 (51.5–52.5) | **0.74×** | 0.90× | 0.54× |
| 1 MiB in 16 | 248 (215–260) | 74.3 (58.8–92.0) | 58.8 (46.8–65.8) | 48.7 (48.3–49.1) | 173 (170–176) | 3.33× | 1.21× | 0.28× |
| 1 MiB in 64 | 956 (867–1011) | 81.5 (66.1–99.8) | 62.9 (48.8–69.2) | 44.0 (43.9–44.6) | 479 (465–491) | 11.7× | 1.43× | 0.09× |
| 1 MiB in 256 | 3725 (3400–3924) | 108 (94.7–124) | 70.4 (58.3–77.8) | 74.8 (73.6–75.3) | 1628 (1622–1632) | 34.5× | 0.94× | 0.05× |
| 1 MiB in 1024 | 14790 (13370–15500) | 183 (170–196) | 80.9 (66.8–84.0) | 164 (159–174) | 6320 (6285–6380) | 80.7× | 0.49× | 0.03× |
| 1 MiB in 256 string appends | 3932 (3530–4124) | 209 (196–226) | 171 (152–180) | 933 (930–936) | 2132 (2124–2148) | 18.8× | 0.18× | 0.44× |
| small: write 256 B, stat, read | 0.99 (0.95–1.04) | 0.98 (0.96–0.99) | 0.08 (0.08–0.09) | 0.41 (0.38–0.42) | 24.5 (24.3–24.7) | 1.01× | 0.20× | 0.02× |
| large: write 2 MiB, stat, read | 102 (86.2–109) | 92.9 (85.1–99.6) | 90.1 (86.5–91.6) | 89.2 (88.4–90.7) | 129 (124–131) | 1.10× | 1.01× | 0.69× |
| mixed log | 4015 (3540–4276) | 267 (241–298) | 236 (199–244) | 261 (256–270) | 3440 (3417–3470) | 15.1× | 0.90× | 0.08× |
| many files | 795 (768–828) | 787 (756–809) | 282 (258–286) | 714 (689–759) | 18500 (18450–18730) | 1.01× | 0.39× | 0.04× |
| overwrite | 82.1 (72.6–86.6) | 78.5 (72.1–83.7) | 15.3 (14.8–15.5) | 68.6 (65.2–71.9) | 1612 (1602–1626) | 1.05× | 0.22× | 0.04× |

**Cold initialization** (ms in the caller worker: bundle import / WASM fetch+compile+instantiate / service spawn and
instantiate, median of 4 fresh pages, range): Chromium memory-js 2.36 (2.34–2.42), growth 2.37 (2.24–3.19), js-growth
0.05, wasm-direct 1.47 (1.38–1.63), wasm-service 4.10 (4.08–4.12); WebKit 1.54 (1.46–2.58), 1.43 (1.38–1.54), 0.10,
2.78 (2.46–3.18), 6.95 (6.20–7.50). First 4 KiB write+read after that: 0.08–0.34 ms everywhere.

**Service round trip:** from many files (3,000 calls) and small (3 calls), about 6–8 µs per call above the direct
store in both engines.

**Shared-memory copies** (`copy-probe.mjs`, exploratory, 2 pages per engine, median of 15 × 200): Chromium 1 MiB
`set` into a private buffer 12.7 µs, into a SharedArrayBuffer or shared WebAssembly.Memory 35.2–36.0; `slice` out
64.1–64.3 vs 85.7–86.9. WebKit: no difference (12.6–13.2 set, 17.1–18.3 slice). That explains ~45 µs of Chromium's
~240 µs gap between wasm-direct and js-growth on a single 1 MiB append; the rest is inside the WASM call, plausibly
`memory.copy` on shared memory (inferred, not isolated).

**CPU (OS):** CPU time of the browser's process tree (Chromium's children; WebKit's launchd-started helpers under
Playwright's build) around each ~300 ms batch, 10 ms resolution. The harness alone (zero iterations) read 60–90 ms in
Chromium and 20–30 ms in WebKit per reading, so per-operation CPU includes that overhead. CPU/wall stayed 1.1–2.0
for every variant; the service's 1.12–1.42 is no higher than the direct store's (no busy polling), but its CPU per
operation follows its longer wall time (WebKit many files: 21,563 µs CPU per op, direct 850, js-growth 352). Not
measured: per-thread CPU, idle wakeups, GC and allocation counts.

**Memory, 8 × 1 MiB retained from 4 KiB appends** (fresh page per variant, 2 rounds): process-tree RSS delta,
measured, includes uncollected garbage (no forced GC): Chromium memory-js 192.5 / 213.4 MiB, growth 21.9 / 21.9,
js-growth 21.0 / 21.0, wasm-direct 16.2 / 16.2, wasm-service 16.7 / 16.7; WebKit 74.9 / 72.9, 21.2 / 21.5, 18.2 /
18.0, 15.3 / 15.3, 15.2 / 15.2. Accounted by the stores (not measured): js-growth capacity 8.0 MiB (1.0× logical, a
favourable case: 1 MiB is a power of two); WASM heap used 9.0 MiB (freed smaller blocks are not coalesced) in 14.0 MiB
of linear memory (5.1 MiB fixed: 4 MiB request area, slot table, stack). `performance.measureUserAgentSpecificMemory`
unavailable (SecurityError in headless Chromium, absent in WebKit). iOS skipped: no build of this exists for a phone,
and no release or deployment is part of this experiment.

**Against the pre-registered criteria:** Rust **fails** (wasm-direct is slower than js-growth in 10 of 11 Chromium
workloads and 7 of 11 WebKit ones; up to 33× slower on overwrite). Service **fails** (3 → 4 on mixed/small: 0.30× /
0.08× Chromium, 0.08× / 0.02× WebKit). Algorithm **passes the ≥2× gate** (256 appends 48× / 34×) but **fails the
no-regression gate** in one case: WebKit's single 1 MiB append is 0.74× (round ranges don't overlap). App gate not met,
so no Next.js/SvelteKit integration was run.

## 2026-10-08 — OPFS store reads through File snapshots (FileReaderSync, Blob.arrayBuffer, FileReader): **rejected**

Finding: [`opfs-file-reads`](../performance/findings/opfs-file-reads.md). Commit `5c1c3cc+wt`: the dirty paths were
other sessions' work; the experiment loads only `store.js`, `store-worker.js` and `store-file.js`, all unmodified
(hashes in the raw reports). Chromium 151.0.7922.34 and WebKit 26.5 (Playwright, temporary persistent profiles,
cross-origin isolated), Apple M3 Pro; iPhone 14 Pro (`<device-id>`), iOS 26.6, Runtime Lab (harness
`7fa3e733e423`), a fresh page then a reload, thermal state 0 for both. Nothing else was benchmarking at the time.

**Question:** can the runtime's thread read the store from a `getFile()` snapshot with `FileReaderSync` (no lock,
so the file worker keeps the handle and the writes) instead of the Atomics round trip, the obstacle that disabled
`DIRECT_STORE`? Keep if 4 KiB is near direct-read speed and snapshots survive writes; drop otherwise.

**Method:** `node experiments/opfs-file-read/run.mjs` (and `--phone`). One 17.9 MB file of 48 records (16 each of 4 KiB,
64 KiB, 1 MiB) in the production format. Seven modes, one at a time, six rounds with the order rotated: the
production bridge, a caller-owned SyncAccessHandle, and a `File` snapshot read by FileReaderSync (with and without
another worker holding the handle), `Blob.arrayBuffer()`, async `FileReader`, and a new `getFile()` per read. Each
cell is the median (range) of six round medians, each of three 20 ms batches after byte checks and ≥ 50 ms warmup.
Warm OS cache.

| µs per read, median [range] | Chromium 4K | 64K | 1M | WebKit 4K | 64K | 1M |
|---|---:|---:|---:|---:|---:|---:|
| bridge | 11.6 [10.7–15.4] | 18.7 [17.1–28.3] | 173 [159–248] | 10.7 [10.5–14.8] | 14.5 [12.2–15.8] | 79 [75–83] |
| direct | 1.7 [1.6–1.9] | 8.5 [7.0–14.8] | 132 [116–147] | 1.0 [1.0–1.2] | 5.0 [4.8–5.1] | 91 [89–92] |
| File + FileReaderSync, handle held | 205 [169–216] | 217 [209–250] | 679 [578–827] | 213 [205–252] | 224 [220–230] | 497 [484–594] |
| File + FileReaderSync, unlocked | 203 [156–236] | 199 [169–214] | 673 [544–805] | 210 [207–386] | 224 [215–259] | 482 [474–516] |
| File + arrayBuffer() | 207 [193–208] | 216 [191–228] | 662 [556–830] | 212 [208–215] | 222 [211–236] | 486 [478–700] |
| File + FileReader | 199 [142–218] | 208 [188–225] | 561 [496–598] | 250 [209–649] | 238 [213–314] | 489 [468–867] |
| getFile() per read | 288 [282–331] | 295 [273–342] | 680 [658–756] | 468 [456–476] | 493 [457–549] | 785 [741–841] |

| µs per read, iPhone 14 Pro, fresh page / reload | 4K | 64K | 1M |
|---|---:|---:|---:|
| bridge | 10.2 / 10.2 | 13.3 / 13.4 | 88 / 82 |
| direct | 1.3 / 1.3 | 8.3 / 8.4 | 139 / 138 |
| File + FileReaderSync, handle held | 184 / 180 | 196 / 197 | 471 / 470 |
| File + FileReaderSync, unlocked | 180 / 181 | 196 / 196 | 470 / 475 |
| File + arrayBuffer() | 182 / 187 | 200 / 200 | 477 / 475 |
| File + FileReader | 187 / 187 | 205 / 204 | 485 / 484 |
| getFile() per read | 651 / 655 | 664 / 673 | 958 / 960 |

Phone ranges were within ±4% of the medians except File + arrayBuffer() at 4K (166–194). Open and index (desktop):
bridge 5.3 / 5.6 ms, direct 1.1 / 0.8 ms, File modes 20–40 ms. 4,074 checks passed per engine and phase.

**Snapshots under writes** (probe after the rounds; another worker holds the handle): `getFile()` succeeds and reads
correctly while the handle is held. After that worker appends 4 KiB and flushes, the old snapshot fails in every
engine (Chromium `NotReadableError`, WebKit and iOS `NotFoundError`), for FileReaderSync and `arrayBuffer()` alike.
After a same-size overwrite, Chromium throws again; WebKit and iOS read without error and return bytes that no longer
match the snapshot.

**Measured:** a File read costs ~180–250 µs regardless of size up to 64 KiB, with or without the lock: 17–20× the
bridge and 120–200× a direct read at 4 KiB, and 3–8× the bridge at 1 MiB. **Inferred:** a per-read Blob read set-up
in another process, not the copy. **Not measured:** CPU across processes, memory, wakeups, any app.

**Runs:** desktop `2026-10-08_06-27-32_opfs-file-read.json` (the table). An earlier desktop run without the unlocked
control, `…06-26-25…`, agreed (Chromium FileReaderSync 206 / 214 / 679, WebKit 209 / 220 / 481 µs). The first
attempt (`…06-26-10…`, deleted) failed before measuring: the fixture's stamp was the old `version: 1` format and the
production file worker reset the file, a harness bug, fixed by using `stampOf`. The phone report
(`…06-30-27_opfs-file-read-ios.json`) re-read Lab's 06:28 result: Lab cut the page's summary line at 8,000
characters, so the summary was rebuilt from the raw samples and per-mode open times were lost; the page now logs
them on separate lines.

**Decision:** rejected; no runtime change. The bridge stays; `DIRECT_STORE` stays off.

## 2026-10-07 — 0.1.45 in RepoGo on the iPhone 14 Pro: **the memory warning stops idle sites; SvelteKit 3 still ends its web process on its own**

**What:** the 14 examples copied fresh (`bun run ios-examples --device "14 Pro"`), then every port opened in turn
with `repogo://browser?url=http://localhost:<port>/` deep links (`devicectl --payload-url`), each until its requests
stopped for 5 s or 2 minutes passed, read from the dev logs. **Build:** RepoGo 2.0.0 (46) Debug, `9e280d5b`+wt,
runtime `0.1.45` (`de9b818`). **Device:** iPhone 14 Pro, iOS 26.6. One run.

| Port | Project | Server ready | Requests done (from the link) |
|---|---|---|---|
| 5173 | express | (installed, then 0 s) | 2.5 s |
| 5174 | hono | 0.3 s | 4.6 s |
| 5175 | nest | 9.0 s | 14.6 s |
| 5176 | next-app | 9.4 s (install 5.2 s first) | 26.3 s |
| 5177 | nuxt | 5.4 s (install 6.3 s first) | 29.1 s |
| 5179 | react-router | 3.2 s | 10.2 s |
| 5182 | sveltekit-3 | 16.2 s, then 10.3 s | — (web process ended twice) |
| 5183 | sveltekit | 8.5 s | 18.8 s |
| 5178, 5180, 5181, 5184–5186 | react-counter, svelte-5, svelte, tailwind, tanstack-router, vue | RepoGo's in-browser bundler, not the Node runtime: no start logged (5178's navigation finished in 37 ms) | — |

- **The memory warning (22:17:02 UTC, 5 s after sveltekit-3 started)** stopped express, hono, nest, next-app, nuxt
  and react-router, idle 258–494 s, and kept sveltekit-3. Cut-off requests now read "The web process running this
  site ended (iOS ends one when memory runs low); it's starting again, so reload".
- **sveltekit-3's web process ended at 22:17:14 and 22:18:25**, each about 1 s after `VITE v8.3.3 ready` (16.1 s,
  then 10.2 s), answering `GET /` while Vite bundled its dependencies ("Forced re-optimization"), the second time
  with nothing else running. Its first page alone is past the 14 Pro's limit for one web process; the Air gets
  through most times. Suspect: Rolldown's WebAssembly threads and their shared memory. Next: measure what it
  reserves and how many threads it starts, and try less on the phone.

---

## 2026-10-07 — 0.1.44 in RepoGo on the iPhone Air: **large-next-app reopens in 7.4 s again**; every port opened in turn; nine sites at once end SvelteKit 3

**What:** after the store's stamp fix, large-next-app opened then reopened by hand; then a script opened every port from
5174 to 5187 in RepoGo's browser, one at a time (`xcrun devicectl device process launch --payload-url
"repogo://browser?url=http://localhost:<port>/" app.repogo`), each until its requests stopped for 5 s or 2 minutes
passed, read from the dev logs. **Build:** RepoGo 2.0.0 (46) Debug, `9e280d5b`+wt, runtime `0.1.44` (`332e91d`).
**Device:** iPhone Air, iOS 27.0. One run of each.

| Load (UTC) | Store | Next ready | First page done | SWC transforms |
|---|---|---|---|---|
| large-next-app 21:39:20, first open on 0.1.44 | wiped (the stamp's new format) | 5.8 s | 14.9 s | 693 |
| large-next-app 21:39:44, reopen | **kept, 1,439 entries (198 MB)** | **2.0 s** | **7.4 s** | 0 |

| Port | Project | Server ready | Requests done (from the link) |
|---|---|---|---|
| 5173 | express | 0.0 s | < 1 s |
| 5174 | hono | 0.2 s | 5.0 s |
| 5175 | nest | 0.6 s | 4.7 s |
| 5176 | next-app | running since 21:23 | 2.7 s |
| 5177 | nuxt | 1.3 s | 12.8 s |
| 5179 | react-router | 1.2 s | 6.9 s |
| 5182 | sveltekit-3 | failed (below) | — |
| 5183 | sveltekit | 1.4 s | 19.3 s |
| 5187 | large-next-app | running | 12.2 s |
| 5178, 5180, 5181, 5184–5186 | none on the phone: RepoGo's browser forwards a port that isn't the phone's to the paired Mac (`forward.pipe_open`); the examples not opened since storage was cleared have no port yet | — | — |

- Every store wiped on its first open on 0.1.44, as the stamp's format changed; none after.
- **sveltekit-3, 21:50:** `mkdir '/project/node_modules/.cache/repogo/tmp'` failed with code 19, a `NetworkError`
  from the synchronous request to Swift's persist route (no answer at all), and the run exited before it listened.
  Never seen before; the next start got past it.
- **sveltekit-3, 21:59:** Vite ready in 3.3 s, then its web process ended as it answered `GET /`, 9 s after a memory
  warning with **nine sites running**, each a hidden web view of its own (express, hono, nest, next-app, nuxt,
  react-router, sveltekit, large-next-app, sveltekit-3). Nothing stops a site but the app quitting; a memory warning was
  only logged. Fixed in 0.1.45: idle sites stop on a memory warning, a cut-off request says the web process ended,
  and a sync request that fails outright is made once more.

---

## 2026-10-07 — 0.1.43 in RepoGo on the iPhone Air: **nest and react-router start in half the time; large-next-app's reopen took 13.9 s**

**What:** the first loads on 0.1.43, opened by hand, not a scripted run. The app's storage was cleared and the demo's
examples copied again (`bun run ios-examples --device Air`) before the second round. Read from the dev logs
(`category = 'node'`): each load's project is told by the packages it reads (`@sveltejs/enhanced-img` is
sveltekit-3, `@nestjs/core` nest, …), its start by `The server started in` (from the runtime's start), large-next-app's
first page by its slowest response's `elapsedMS`. **Build:** RepoGo 2.0.0 (46) Debug, `9e280d5b` with other
sessions' uncommitted work, runtime `0.1.43` (`082cfa7`). **Device:** iPhone Air, iOS 27.0; the logs don't name the
phone, but the earlier build 43 was the Air's. One or two loads each, often opened back to back.

| Project | Before (logs) | 0.1.43 |
|---|---|---|
| hono | 0.1–0.2 s (10-05) | 0.2 s |
| express | 0.9 s ×3 (10-05); 2.7, 4.0 s (10-06) | 1.0, 1.0 s |
| sveltekit | 2.6 s (10-05) | 2.6 s |
| nest | 5.6 s (10-06) | **2.6 s** |
| react-router | 5.3 s (10-06) | **2.7, 2.9 s** |
| sveltekit-3 | 7.5 s (10-07 03:10, 0.1.42) | 6.8 s, 7.5 s |
| nuxt | — (never on the phone) | 3.8, 4.4 s |
| large-next-app, first open, first page done | 16–24 s cold (10-05); 12.9 s after a deploy (0.1.35) | **24.9 s** after clearing storage (Next ready 5.9 s; SWC 693 calls, 4.5 s of work, busy 13.9 s) |
| large-next-app, reopen, first page done | **7.0, 7.3, 8.0 s** (10-06, SWC cache answering every transform) | **13.9 s** (Next ready 3.7 s; SWC 0 calls; the page's handler 10.2 s) |

- **Faster:** nest and react-router, about twice; the rest as before. Not tied to one change: their last loads
  were on 10-06 (0.1.38–0.1.40).
- **large-next-app's reopen, one sample, slower:** the SWC cache answered everything, so the time went to Next's start
  and the page's handler. Next's path on the phone barely changed from 0.1.42 to 0.1.43 (the change hub serves only
  a Rolldown run's holder), and large-next-app has no loads on 0.1.41–0.1.42, so a regression, if it is one, may be older.
  large-next-app has an intermittent slow load on every release (the 0.1.35 entry). Next: two or three reopens.
- **sveltekit-3's web process ended twice** on the first round (21:13 UTC: 7.3 s in, as Vite bundled its
  dependencies and answered `GET /`, then 64.5 s after the restart), and not on the second (21:20, after clearing
  storage). Four loads on 0.1.42 never did. A request cut off by it reads "JavaScript execution returned a result
  of an unsupported type" (`NodeSiteHosts`), which should say the web process ended.
- Installs in the second round: 1,502 packages from the shared cache, 988 downloaded.

---

## 2026-10-07 — After the shared filesystem's first steps: **the default path is unchanged**; Nuxt in WebKit swings on both commits

**Why:** did plan 004's steps 1–3 (`8e6c838`, `f1d981b`, `4abced7`, `c19446d`) change anything for a session that doesn't share its files? That's every example on its bench page except SvelteKit 3, whose files the page now holds where its worker held them before.

**Setup**
- **Sweep:** `c19446d`, tree clean, `bun run bench --runs 3 --browser all`, as the baseline (`2026-10-07_13-23-49.json` and `2026-10-07_13-35-29.json`). Raw: `2026-10-07_15-07-36.json`.
- **Nuxt WebKit alone:** 4 runs at `c19446d` (`2026-10-07_15-22-18.json`), then an A/B swapping the shipped runtime (`Sources/WebRuntime/Runtime/node` from `52189c3`, then `c19446d`): old, new, old, new, 2 runs each. The four A/B raw files went the way of `bun run bench`; the numbers are below.
- **Engines:** Chromium 151.0.7922.34, WebKit 26.5 (Playwright), Apple M3 Pro, Node 22.19.0. iOS skipped.
- **Load:** average 5–8 at the sweep's start, 3.5–5.5 during the A/B. VS Code helpers busy throughout.

**Result: 84/84 ok.** Cold medians before → after, seconds:

| Example | Chrome | WebKit |
|---|---|---|
| express | 1.5 → 1.1 | 1.1 → 1.4 |
| hono | 0.9 → 0.8 | 0.9 → 0.9 |
| nest | 1.9 → 1.9 | 2.2 → 2.2 |
| next-app | 6.5 → 6.2 | 7.8 → 8.1 |
| nuxt | 11.6 → 10.5 | **13.0 → 30.8** |
| react-counter | 2.6 → 2.6 | 2.8 → 3.1 |
| react-router | 4.4 → 4.9 | 5.5 → 5.8 |
| svelte | 2.4 → 2.7 | 2.9 → 3.1 |
| svelte-5 | 3.1 → 2.8 | 3.0 → 2.9 |
| sveltekit | 3.3 → 3.7 | 3.5 → 3.8 |
| sveltekit-3 (page-held now) | 12.5 → 13.6 | 14.8 → 15.3 |
| tailwind | 3.5 → 4.2 | 3.3 → 4.0 |
| tanstack-router | 4.7 → 5.0 | 5.3 → 6.2 |
| vue | 2.3 → 2.7 | 2.6 → 2.9 |

- **Where the cold totals grew, it's the install,** packages downloaded from the registry: tailwind's 2.3 → 2.8 s, SvelteKit 3's 1.7 → 2.4 s in Chrome. The dev server's start and the first page are within about 0.1 s of the baseline for every example but Nuxt in WebKit. Warm totals, which don't download, are within about 0.3 s (Nuxt in WebKit aside: 27.8 → 29.1 s), and lower for next-app and Nuxt in Chrome.
- **SvelteKit 3,** the one example whose files moved (from its worker's holder to the page's), starts its dev server and serves its first page as before: Chrome dev ready 2.0 s and first page 8.4 → 8.5 s, WebKit 9.4 s both.
- **Nuxt in WebKit** has two speeds for its first page, about 5 s or about 22 s, as the baseline showed (16.7–21.6 s on 3 of its 6 loads). This afternoon the slow one came more often: 7 of 8 loads in 4 runs alone. The A/B gives both commits the same two speeds. Cold: old 30.7, 24.0, 30.5, 30.1 s; new 30.2, 34.5, 31.0, 15.0 s. Warm: old 12.1, 29.0, 13.2, 24.4 s; new 11.5, 17.1, 28.0, 28.3 s. **Not the change.** What sends Nuxt's first page to 22 s in WebKit is worth its own look.

## 2026-10-07 — Shared files against files in the session's worker: **a Nuxt hang found and fixed; Next.js pays for the round trips**

**Why:** plan 004's measure step. With `sharedFiles` the dev server's every file call is a round trip to the page's file holder (`files-worker.js`), not a lookup in its own worker. Is that slower, and does anything break?

**Setup**
- **Harness:** `bun run bench --ab shared`. Both sides run on a cross-origin isolated bench page (`?isolated=1`), so only the files differ. `isolated` keeps them in the session's worker, `shared` adds `?shared=1` (`create({ files, sharedFiles: true })`). Each run does both, and the order swaps every other run. SvelteKit 3 holds its files on both sides (Rolldown always has), so it's an A/A check.
- **Run 1:** `4abced7+wt`, the tree dirty only in the harness (`scripts/bench.mjs`, `app/bench/runtime-bench.tsx`, `tests/terminal.spec.ts`). Every example, 2 runs per side. `2026-10-07_14-03-09.json`.
- **Run 2:** `4abced7+wt` plus the fix below in `packages/node/app/worker.js`, shipped. Nuxt, SvelteKit 3 and next-app, 2 runs per side. `2026-10-07_14-35-24.json`.
- **Engines:** Chromium 151.0.7922.34, WebKit 26.5 (Playwright), Apple M3 Pro, Node 22.19.0. iOS skipped.
- **Load:** I waited for another session's Xcode build to finish before run 1. VS Code helpers stayed busy throughout. Load average 2–3 during both runs.

**Run 1 found a hang.** With shared files, Nuxt's first page never came: in Chromium it took exactly 120.0 s, a timeout, in all four runs; in WebKit it didn't finish within the bench's 180 s (0/2). The cause was the page-held files from step 2 (`f1d981b`). They gave every run real `worker_threads` threads, where only a project on Rolldown needs them. Nitro's dev server forwards each request to a server its worker thread starts, and only a Worker on the session's own thread can reach that server. **Fix:** real threads only when the project bundles with Rolldown (`data.realThreads`, from its package.json at spawn), held files or not. Run 2: Nuxt 8/8.

**Run 2, cold total, seconds (each run)**

| Example | Engine | In the worker | Shared |
|---|---|---|---|
| next-app | Chrome | 6.1, 6.1 | 6.9, 6.8 |
| next-app | WebKit | 8.2, 8.1 | 10.4, 12.6 |
| nuxt | Chrome | 12.9, 11.2 | 11.5, 11.1 |
| nuxt | WebKit | 35.3, 27.0 | 15.2, 15.8 |
| sveltekit-3 (both held) | Chrome | 13.1, 12.5 | 12.5, 12.4 |
| sveltekit-3 (both held) | WebKit | 16.5, 15.3 | 17.9, 14.9 |

**What it shows**
- **Next.js pays for the round trips:** about +12% cold in Chrome and +27–55% in WebKit. Its first page is the step that grows (WebKit 4.0–4.2 → 5.3–5.6 s). Its install too (WebKit 2.6 → 4.5 s median), since an install writes every package file through the holder.
- **Nuxt in WebKit is faster shared,** but its unshared side is the one the baseline found noisy (first page 16–23 s some runs). Don't read it as a speed-up without a longer run.
- **The rest, run 1:** express, hono, nest, react-counter, react-router, svelte, svelte-5, sveltekit, tailwind, tanstack-router and vue sit within about ±0.6 s of each other (Chrome and WebKit medians), except two in Chrome: nest 2.1 → 3.0 s and react-counter 3.4 → 4.3 s, both in their install.
- **One WebKit SvelteKit 3 page crashed** (run 1, shared side). Both sides hold its files, so it isn't the shared setting; it's noted as a WebKit crash.
- **Decision:** shared files stay opt-in (`sharedFiles`), on in the demo only on isolated pages, where a terminal runs commands in the session. Cutting Next's cost is the next work on this: batching or caching the holder's answers, as the routes path already does (cached.js).

## 2026-10-07 — Baseline before the shared filesystem: **every example runs in Chrome and WebKit**, SvelteKit 3 once the bench page is isolated

**Why:** a reference to compare plan 004's shared filesystem against (`.plans/planned/004-shared-filesystem-and-real-workers-10-06-2026.md`). No runtime change.

**Setup**
- **Commit:** `52189c3`, branch `shared-filesystem-shell`, tree clean (`2026-10-07_13-23-49.json`, `dirty: false`). `bun run ship:check`: the shipped runtime matches the sources.
- **SvelteKit 3 rerun:** `52189c3+wt`, the tree dirty only in the bench harness (`apps/demo/next.config.ts`, `apps/demo/scripts/bench.mjs`; `2026-10-07_13-35-29.json`). No runtime file changed.
- **Engines:** Chromium 151.0.7922.34 and WebKit 26.5 (Playwright), Apple M3 Pro, 11 cores, 18 GB, macOS 26 (Darwin 25.6.0), Node 22.19.0. iOS skipped by choice.
- **Runs:** `bun run bench --runs 3 --browser all`: each example cold (a fresh profile, packages from the registry), then warm (the same profile), 3 times. Chromium's 42 runs all came first, then WebKit's.
- **Other load:** I started after another session's Xcode build ended. A VS Code extension helper stayed at about 100% of one core throughout. Load average 10.9 a minute before the start and 19.3 at it, falling after. The SvelteKit 3 rerun started at load 2.1.

**The harness fix.** SvelteKit 3 failed all 6 runs on the bench page because the page wasn't cross-origin isolated, which Vite 8's Rolldown needs.
- Chromium: `DataCloneError: SharedArrayBuffer transfer requires self.crossOriginIsolated`.
- WebKit: `Can't find variable: SharedArrayBuffer`.

`/bench/runtime/<name>?isolated=1` had only COEP, which is enough for a framed page but not for a top-level one. It now gets COOP too, like the project pages. `bench.mjs` opens an example with `?isolated=1` when `lib/project.ts`'s `needsIsolation` says it needs it, which today is SvelteKit 3 only.

**Medians, seconds (min–max over 3 runs)**

| Example | Chrome cold | Chrome warm | WebKit cold | WebKit warm | Edit → reload (C / W) |
|---|---|---|---|---|---|
| express | 1.5 (1.3–2.3) | 0.7 (0.5–0.9) | 1.1 (1.1–1.5) | 0.7 (0.7–0.8) | – |
| hono | 0.9 (0.7–0.9) | 0.4 (0.3–0.4) | 0.9 (0.9–1.0) | 0.3 (0.3–0.3) | – |
| nest | 1.9 (1.8–2.5) | 0.9 (0.8–0.9) | 2.2 (2.1–2.5) | 1.7 (1.6–2.6) | – |
| next-app | 6.5 (6.4–6.5) | 5.3 (5.2–5.3) | 7.8 (7.5–7.9) | 8.6 (7.4–8.7) | 0.37 / 0.37 |
| nuxt | 11.6 (11.2–12.4) | 6.3 (5.6–7.3) | 13.0 (12.7–24.0) | **27.8 (12.7–28.3)** | – |
| react-counter | 2.6 (2.5–2.8) | 1.5 (1.4–1.5) | 2.8 (2.7–3.1) | 2.4 (2.4–3.1) | 0.08 / 0.09 |
| react-router | 4.4 (4.2–4.7) | 2.2 (2.2–2.2) | 5.5 (4.7–6.3) | 5.0 (4.6–5.7) | 0.09 / 0.09 |
| svelte | 2.4 (2.4–2.6) | 1.5 (1.5–1.6) | 2.9 (2.9–3.1) | 3.0 (2.4–3.3) | 0.07 / 0.07 |
| svelte-5 | 3.1 (2.6–5.0) | 1.6 (1.5–1.6) | 3.0 (3.0–3.2) | 2.5 (2.4–2.6) | 0.08 / 0.08 |
| sveltekit | 3.3 (3.2–3.4) | 2.2 (2.1–2.2) | 3.5 (3.5–4.1) | 3.9 (3.0–4.3) | 0.34 / 0.38 |
| **sveltekit-3** (isolated) | 12.5 (12.5–13.4) | 10.8 (10.8–10.8) | 14.8 (14.6–15.0) | 14.6 (14.5–15.3) | 1.7 / 1.6 |
| tailwind | 3.5 (3.0–3.8) | 1.6 (1.5–1.7) | 3.3 (3.3–3.9) | 2.9 (2.8–3.6) | 0.07 / 0.09 |
| tanstack-router | 4.7 (4.6–5.0) | 2.6 (2.6–2.6) | 5.3 (5.0–6.0) | 4.7 (4.5–5.2) | 0.09 / 0.11 |
| vue | 2.3 (2.3–2.4) | 1.3 (1.3–1.3) | 2.6 (2.4–3.0) | 2.2 (2.1–2.3) | 0.07 / 0.08 |

**What to watch when comparing**
- **Nuxt in WebKit is noisy.** Two of three warm runs, and one cold run, spent 16.7–21.6 s on the first page instead of about 5.5 s. It's the first-page step, not install or startup. Compare Nuxt WebKit by its minimum, or run it alone.
- **WebKit's warm runs don't reuse packages.** `packagesFromCache` is 0 in every WebKit warm run, so its warm install is about a cold one (next-app 2.4 s, against Chrome's 0.9 s). Playwright's WebKit profile keeps no HTTP cache between the two loads.
- **SvelteKit 3 is the slowest to start** (Chrome dev ready 2.0 s, WebKit 3.3 s), and its edit-to-reload is about 1.6 s against 0.07–0.4 s for the rest. It's the only example on Vite 8 and Rolldown, and plan 004's first target.
- **next-app matches the last sweep:** WebKit cold 7.8 s against 7.9 s on 10-05 (`29aa275+wt`, with `RUST_SHA256` off).

## 2026-10-06 — GitHub Next corpus after the fixes: **all three render and navigate in Chromium and on the iPhone 14 Pro**; plain WebKit deadlocks

**Commit** `a63ea10+wt`. Uncommitted at the runs: this work (Sucrase patch, `module.js`, `natives.js`, `builtins.js`
`os.cpus()`, `runtime.js` WorkerGlobalScope, `commands.ts`, lab `desktop.mjs`/`lab.mjs`/`Lab.swift`, tests) plus
another session's Sucrase `for (var …)` fix (entry below) and rebuilt `Sources/WebRuntime/Runtime/node`. Much of
the earlier part landed inside 7793950/a5c9536 (committed and shipped by another session at 13:43; the shipped
bundle was checked: it has every fix of that time). Corpus pinned in `experiments/next-compat/projects.json`
(local; `experiments/` is gitignored). Upstream sources unchanged; Bun installs with scripts off, as before.

**What each project needed** (each fix has a unit test comparing with native Node where it applies):

| Project | Blocker | Fix |
|---|---|---|
| blog | `Cannot access 'branch' before initialization` (`export { branch as if }` above `const branch`) | Sucrase patch: a local `export {a as b}` is a getter defined before the module runs (live, TDZ as ESM) |
| blog | `cross-env INIT_CWD=$PWD next dev` refused | `commands.ts`: `NAME=value` and `cross-env` before the command, `$PWD`/`${PWD}` only there, quotes; other shell syntax still refused |
| portfolio | bare `next` refused | `next` and `next -p …` are `next dev` |
| portfolio | Nextra opens `/.pages/index.mdx` | enhanced-resolve's `"." + path.slice(root.length)` drops the `/` at a root of `/`; native Node does the same (`experiments/next-compat/resolver.mjs`); `nextAtRoot` keeps it for Next's bundled webpack |
| blog | `export const either` after `export *` from an earlier import: "only a getter" | the star getter gets a setter that gives way to the module's own export |
| portfolio | vfile's `export {default as proc} from 'process'` undefined | default re-exports go through `interopRequireDefault` |
| portfolio | Shiki fetched `onig.wasm` from the page | `delete globalThis.WorkerGlobalScope` in `installGlobals` (Node has none) |
| portfolio | `@napi-rs/simple-git` native addon | a stand-in whose Repository refuses; Nextra goes on without edit times |
| blog | Contentlayer imports `ArtifactsDir` back through its own index mid-cycle | `export *` sources are listed on exports; a cycle back to a running module links those already loaded |
| blog | esbuild-wasm has no watch mode | the esbuild stand-in's `context().watch()` builds, then rebuilds when a file the build read changes |
| blog | `unified.call` is not a function | Sucrase calls imports as `Function.prototype.call.call(f, void 0, …)` |
| blog | generation never ran: `forEachParN(os.cpus().length)` with `[]` | `os.cpus()` lists one CPU, as `availableParallelism()` says |
| blog | `N.entries` in rehype-prism-plus | another session's Sucrase `for (var …)` scope fix |
| lab | `esbuild-wasm` missing from stages | `prepareStandins` adds the installers' three stand-ins |

The portfolio's original check (`h1` "Your Name") was wrong: native Node renders `<h1>About</h1>` too (front-matter
title). Checks now follow native output and click through: portfolio `About` → Posts; blog `Latest` → "Read
more" → the post's `h1`. The blog's "Hydration failed" page error also appears under native `next dev` in Chromium
and WebKit (`knownErrors`, reported apart).

**Desktop, final runs** (fresh stages, one run per engine and variant, sequential; cold then warm, checks ms):

| Project (runtime snapshot) | Chromium 151 | WebKit 26.5 | WebKit 26.5 `--split-fs-host` |
|---|---|---|---|
| portfolio (`e04def5a40f8`) | ✅ 7,942 / 465 | ❌ `page.goto` 180 s timeout | ✅ 8,034 / 573 |
| blog (`6c02cac8490b`) | ✅ 18,660 / 622 (2 known errors) | ❌ `page.goto` 180 s timeout | ✅ 20,301 / 725 (rerun after excluding `/_next/webpack-hmr/`) |
| shadcn (`3e415f07bbc0`) | ✅ 5,859 / 777 | ✅ 5,112 / 436 | — |

**The WebKit failure is a deadlock in how the page and NodeFS share a host.** A worker heartbeat stopped exactly
while it read `/public/fonts/Inter-roman.latin.var.woff2`: the worker reads NodeFS with synchronous XHRs to the
page's host; WebKit gives a host six connections; the site's pending requests (each waiting on the worker) held
them, so the read never got one. Static chunks come from webpack's memory, so the first `public/` file was where it
stuck. With NodeFS on `localhost` and the site on `127.0.0.1` (same server, CORS), both pass. Chromium doesn't
deadlock here. **Not fixed in the runtime**: it needs NodeFS on a second host (or async reads while requests are
pending) on the Swift side too.

**iPhone 14 Pro, iOS 26.6, Runtime Lab** (harness `7fa3e733e423`, one cold+warm run each):

| Project | Result | Next prepared | First page | Checks done (cold) | Warm |
|---|---|---|---|---|---|
| portfolio | ✅ passed | 4.6 s | load 14.5 s | 14.9 s (5 checks, incl. Posts) | 0.56 s |
| blog | all 4 checks passed; run "failed" on the known hydration error (Lab has no known-error list, so no warm phase) | 34.4 s | `GET / 200` 23.6 s, 13 documents generated | 61.7 s | — |

No deadlock in Lab, whose Swift server answers both the page and NodeFS; **RepoGo was not tested** and serves both
from one `localhost:<port>`. The first phone run (harness `8c12a6829ef3`) ran out its 600 s: Lab's in-page 30 s
wait was still running in the document the Posts click replaced (Next made it a full load), and
`callAsyncJavaScript` never answered. Lab now polls from Swift, one short script at a time.

**Chrome-only regression pass afterwards** (same tree): `bun run test` (swift, node, bundler, sdk, git, micro) all
pass; `packages/node` browser e2e `--chromium` 93/93; demo Playwright `--project=chromium` 39 passed, 2 skipped
(opt-in checks since removed), 1 failed: `owner-scratch`, whose clone of `example/personal-site` gets HTTP 401 from
GitHub through `/git-proxy` in a logged-out browser (twice; it fails before the runtime runs). Corpus in Chromium
again on fresh stages: portfolio 8,119 / 449, blog 18,392 / 622, shadcn 5,980 / 1,087 ms, all checks passed.

Limits: HMR and the browser installer are untested (no WebSocket forwarding); Google Fonts and the npm registry
fail CORS in desktop WebKit (no app outbound in the harness), and Next falls back. One run per cell; timings
are not a performance comparison. Raw: `benchmarks/2026-10-06_14-45_github-next-compat-fixes.json`,
`benchmarks/2026-10-06_15-20_chrome-regression-and-iphone-corpus.json`.

## 2026-10-06 — Contentlayer: function-scoped loop variables shadowing imports

Compatibility screening at `a63ea10+wt`: our Sucrase fix plus the concurrent `os.cpus()` change (one CPU instead
of an empty array), existing desktop harness edits, and rebuilt runtime files. Project: the pinned
`timlrx/tailwind-nextjs-starter-blog` revision `b45bef66b40c63b6f57c15ee8cd090682238df4c`, with dependencies
from the existing staged Bun install. Stage `project-d282e28d`, runtime hash
`2529a0487d3f04b970683c8012395f75eb626a97d236787fa1a7e3ef65a46443`. Upstream application source unchanged.

Sucrase inspected the token *after* `var` to decide its scope. A loop's function-local variable could therefore
be rewritten as an import outside the loop. A reduced baseline returned `"imported"` instead of `[1, 1]`.
The fix reads the declaration kind before advancing, in both package entry points. Seven cases match native ESM
in Node 22.19.0, Chromium 151.0.7922.34 and WebKit 26.5: ordinary loops, for-in/of, before-declaration reads,
let/const boundaries, destructuring and a closure. Runtime unit suite: 142 passed, 3 skipped, no failures (final run includes the concurrent CPU-reporting regression).
Incremented the persistent transform cache version to invalidate old conversions.

The real blog generated all 13 documents in both browsers. Chromium completed all four homepage/post-navigation
checks on first load (19,069.6 ms through checks) and same-runtime reload (626.7 ms). Its strict report remains
failed because of two hydration errors; native Node showed the same Headless UI portal mismatch. WebKit generated
the documents and returned homepage HTTP 200, but `page.goto` timed out at 180 s before interaction checks.
Its OPFS store failed to open with a transient UnknownError; the runtime fell back to NodeFS. HMR is not tested
by this harness, which does not forward WebSocket upgrades. Browser package installation was not tested.

One run per engine, sequential, ephemeral contexts; WebKit reused the staged disk after Chromium. A native Node
comparison ran during part of the WebKit attempt; other Chrome sessions were open. These are functional diagnostics,
not a controlled A/B or evidence of a speedup. iPhone/WKWebView was skipped; full WebKit compatibility remains open.
Raw report, engine versions and native comparison: `benchmarks/2026-10-06_14-12-03_contentlayer-import-shadow.json`. Keep the parser fix; investigate the remaining full-page
WebKit failure separately. Rebuilt shipped files; no tag or RepoGo pin update in this work.

## 2026-10-06 — Webpack's filesystem cache on the iPhone 14 Pro: **the page dies before the first page finishes**; memory stays

**What:** the reopen's compile (~4.4 s, SWC at zero since 0.1.37) is webpack building the module graph. Its filesystem
cache would skip unchanged modules on a reopen; the runtime forces `cache: { type: 'memory' }` (`worker.js`) since
0.1.2, where desktop measured the filesystem cache at +1 s on the first compile and 800 ms edits. Never measured on
the phone until now. **Commit:** `7170c90+wt` (0.1.37 with other sessions' uncommitted edits to `worker.js` (a TMPDIR)
and elsewhere). **Device:** iPhone 14 Pro, iOS 26.6, Runtime Lab, thermal state 0 where recorded. **Raw:**
`2026-10-06_11-52-57_lab-large-next-app-webpack-cache-14pro.json`.

**Conditions:** `lab.mjs stage ~/Desktop/apps/large-next-app.com/code --install --restarts 2 --edits` (the home page's
"What you will get" heading edited), the two cases staged from the same tree with only the cache type flipped; runs
alternating memory, filesystem, memory, filesystem, each a fresh browser store.

| | cold | warm | edit | restart | restart2 |
|---|---:|---:|---:|---:|---:|
| memory, run 1 | 22.8 s | 0.97 s | 1.72 s | 7.05 s | 6.92 s |
| memory, run 2 | 22.4 s | **died** (web content process terminated at the warm reload) | | | |
| memory, run 3 | 21.9 s | 0.96 s | 1.73 s | 7.01 s | 7.05 s |
| memory, run 4 | 22.4 s | 0.95 s | 1.66 s | 7.05 s | 7.13 s (thermal state 1 on the restarts) |
| filesystem, run 1 | **died** at 134 s elapsed, after `GET /` 12.8 s, before the check passed | | | | |
| filesystem, run 2 | **died** at 22 s, right after `GET /` 12.8 s | | | | |
| filesystem, run 3 | **died** right after `GET /` 12.9 s | | | | |
| filesystem, run 4 | **navigation timed out**: no first page at all | | | | |

- Three of four filesystem runs lost the web content process after the first page compiled, while webpack was writing
  its cache (the first lived two minutes more, answering chunk requests slowly, before it went); the fourth never
  answered the first page within the lab's limit. Memory pressure is the
  likely cause: serializing the module graph on top of the running compile. No memory lines are logged yet.
- Memory died once in four, at the warm reload, so the phone isn't crash-free on the baseline either (the 10-05
  desktop entries saw tab crashes too); the other three passed every phase. They give the first phone numbers for an
  edit: **1.66–1.73 s** from the write to the page reloaded and checked, with 659 transforms (one new) on the rebuild,
  and restarts of 6.9–7.1 s, matching the 0.1.37 entry.
- **Assumption (unproven): memory ended the web content process.** The deaths land at the one moment webpack holds a
  second copy of the whole module graph (serializing it for the cache: sources, outputs, source maps and the buffers),
  on top of the compile's working set and the ~180 MB store, in a WebKit process whose budget iOS sets well below the
  app's and ends without a word when crossed. A bug would usually leave an error or a stack; these left nothing. The
  fourth run, which never answered its first page, reads as the same pressure arriving earlier. The one memory-cache
  death at the warm reload may be the same line reached by chance on a full phone; it passed three other times.
- **What would confirm it:** catch the termination in Swift (`webViewWebContentProcessDidTerminate`, in the Lab and in
  RepoGo's `NodeSiteHosts`) and log `NodeMemory.summary` (the app's footprint and iOS's remaining budget) there and at
  each lifecycle phase. The web process's own memory can't be read by the app, but a budget shrinking toward zero before
  each death would settle it, and the same line is what the intermittent slow loads need.
- **Decision: the memory cache stays; the filesystem cache isn't dead.** If memory is confirmed, webpack can serialize
  far less (no source maps in the cache, or only resolved paths and timestamps rather than module outputs), to retry
  once the measurement exists.

---

## 2026-10-06 — SWC built with another toolchain or `wasm-opt`: **nothing faster than the published build**; `wasm-opt` only makes it smaller

Would a different Rust → WebAssembly build of Next's SWC (the one Wasm that does real work in a load) compile faster?
`experiments/swc-threads` on branch `experiment/swc-wasm-opt`, in a worktree, extended with `wasm-opt` copies of the
plain custom build (`./build.sh opt`, `run.mjs --variants published,single,single-O3,single-O4,single-Oz`).

- **Commit:** `fc86ae5+wt` (branch `experiment/swc-wasm-opt`: `build.sh`, `run.mjs`, `web/bench.js`,
  `web/single-worker.js`; no runtime source; those edits committed on the branch as `eec84b5` on 2026-10-13).
  `swc-worker.js` is the same as `main`'s.
- **Builds:** `published` is `@next/swc-wasm-nodejs@16.3.8` through the production `swc-worker.js`. `single` is Next
  commit `b0fad0d` built by us: rustc 1.99.0-nightly (2026-07-28), `-Z build-std`, thin LTO, `codegen-units = 1`,
  `panic = abort`, wasm-bindgen 0.2.129 (102 s with dependencies cached). `single-O3/O4/Oz` are `wasm-opt` 133
  at that level over `single`, enabling only the six features rustc emitted (bulk-memory, multivalue,
  mutable-globals, nontrapping-fptoint, reference-types, sign-ext).
- **Engines:** chromium 151.0.7922.34, webkit 26.5 (Playwright, persistent temporary profile), Apple M3 Pro.
  **iOS skipped** (desktop only, by choice); real Safari skipped.
- **Conditions:** one page per engine, all five builds in it; fresh pools of 1/2/4 workers; small, mixed and large
  (870 KB generated TSX) 32-file batches; six rounds, pools rotated and reversed; "warm" is a second batch in the
  same pool. Module compile time is one observation per build. Other sessions may have been active.
- **Behavior:** every output (17,280 per engine, source maps included) matched Next's own compiler.

Large batch, ms, median of six [range]:

| Build | Size MB | Chromium 1 worker, warm | Chromium 4, fresh pool + first batch | WebKit 1 worker, warm | WebKit 4, fresh pool + first batch |
|---|---:|---:|---:|---:|---:|
| published | 30.4 | **117.7** [117–119] | 41.5 [41–42] | **112.2** [111–113] | **40.5** [40–43] |
| ours, as built | 31.6 | 123.1 [123–124] | 41.2 [41–42] | 126.4 [125–128] | 42.5 [42–43] |
| ours, `wasm-opt -O3` | 24.4 | 122.0 [122–123] | 40.8 [40–41] | 131.7 [131–132] | 43.9 [43–44] |
| ours, `wasm-opt -O4` | 24.4 | 121.7 [121–122] | 41.1 [40–44] | 132.3 [131–133] | 44.4 [44–48] |
| ours, `wasm-opt -Oz` | 23.5 | 123.2 [122–124] | 41.0 [41–41] | 131.2 [131–133] | 43.7 [43–44] |

Mixed has the same order (WebKit 1 worker warm: published 60.2, ours 66.6, `wasm-opt` 68.8–70.1 ms; Chromium all
within 63–66). Small batches are within their spread. Module compile: Chromium 18 ms published, 14 ours, 12 each
`wasm-opt` copy; WebKit 33, 33, 29–30. Wasm memory is the same for all (7.8–7.9 MB per instance after the large batch).

**Reading:** `wasm-opt` removes 22–26% of the bytes and a few ms of compile, but doesn't make SWC faster: equal in
Chromium, 4–5% slower in WebKit, the engine closest to the phone. Vercel's published build is the fastest of the
five, ahead of our build of the same commit by ~11% at one worker in WebKit (whatever differs in their build, we
haven't matched it). Nothing here would beat what ships, so the runtime keeps `@next/swc-wasm-nodejs`. The size
saving alone isn't worth maintaining our own SWC build: the file is cached after the first load.

Raw samples, hashes and dirty paths: [2026-10-06_14-29-03_swc-wasm-opt-published-single-single-O3-single-O4-single-Oz.json](2026-10-06_14-29-03_swc-wasm-opt-published-single-single-O3-single-O4-single-Oz.json).

## 2026-10-06 — The SWC transform cache on the iPhone 14 Pro: **large-next-app restarts 8.2 → 7.0 s**, cold unchanged

**What:** the cache from the entry below ("SWC transforms kept across starts"), as released in 0.1.37, against the same
tree with `SWC_CACHE = false`, on the phone. **Commit:** `7170c90` (0.1.37), clean tree; the off case was staged with
the flag flipped and flipped back. **Device:** iPhone 14 Pro, iOS 26.6, Runtime Lab (harness `8c12a6829ef3`), phone
unlocked, Lab in front. **Raw:** `2026-10-06_09-28-45_lab-large-next-app-swc-cache-14pro.json`. Chrome and Safari for this change: the next-app entry below.

**Conditions:** `lab.mjs stage ~/Desktop/apps/large-next-app.com/code --install --restarts 2`, then `run`, alternating off,
on, off, on. Each run: a fresh browser store (`reset: true`), cold through the title check, warm (a reload), then the
runtime started twice more in new pages on the same store (`restart`, `restart2`), as a RepoGo reopen does.

| | cold | warm | restart | restart2 | `GET /` on restarts | pool on restarts |
|---|---:|---:|---:|---:|---|---|
| off, run 1 | 22.7 s | 1.27 s | 8.23 s | 8.39 s | 5.6 / 5.4 s | 658 calls, busy 3.0 / 3.0 s |
| off, run 2 | 22.0 s | 0.95 s | 8.12 s | 8.04 s | 5.6 / 5.5 s | 658 calls, busy 3.0 / 3.3 s |
| on, run 1 | 22.2 s | 1.08 s | **7.40 s** | **6.84 s** | 4.6 / 4.3 s | 658 hits in 76 / 45 ms, 0 calls |
| on, run 2 | 22.2 s | 0.85 s | **7.03 s** | **6.96 s** | 4.4 / 4.5 s | 658 hits in 65 / 46 ms, 0 calls |

- **Restart median 8.17 → 7.00 s (−1.2 s, −14%)**, every on-side restart faster than every off-side one. The first
  page's compile (`GET /`) fell 1.0–1.3 s, which is the pool's 3.0–3.3 s of busy time less what webpack still does on
  the runtime thread around the transforms.
- The cold start is the same (22.0–22.7 s both sides): the first run keeps 658 results (hashing 29 ms) and the pool's
  busy time there is 9.1–9.3 s off and on, the cold parallelism of 0.3 unchanged. One on-side cold run ran the pool
  twice (6 calls, then 658): Next asked for a transform before the pool settled; no effect on its time.
- The store grew 180.4 → 193.7 MB (of 256 MB) for large-next-app's 658 kept results, code and source maps. A bigger app
  could fill it; then the rest is asked of Swift and the `full` line says so. Worth a per-entry cap or a bigger limit
  before an app shows it.
- Restart `next-prepared` was 1.4–1.8 s both sides, so Next's own startup is now the larger of the two fixed costs
  on a reopen, with the compile at ~4.4 s of which SWC is 0.

---

## 2026-10-06 — SWC transforms kept across starts: **next-app restarts 0.9 s faster in WebKit, no change in Chrome**

**What:** webpack's cache is memory-only (0.1.2), so every reopen runs every SWC transform again: 668 for large-next-app on
the iPhone, ~3 s of worker time. `swc-pool.js` now takes a `cache` (the store's `transforms` get/set, as the loader's
rewrites use): each async transform's result is kept under `swc-transform <version> <next version> <length> <hash(options)>
<hash(source)>`, two 32-bit hashes, and the next run answers it from the store without posting to a worker. Off/on with
`SWC_CACHE` in `worker.js`. **Commit:** `05d762b+wt` (this change, plus other sessions' uncommitted edits to NodeFS,
store.js and worker.js). **Builds:** `/tmp/rt-swc-off` (`124355726831`) and `/tmp/rt-swc-on` (`b9cc2e0841fc`), from
`scripts/app-runtime.mjs`. **Raw:** `2026-10-06_01-02-22_swc-cache-ab-next-app.json`.

**Conditions:** `node experiments/fs-store/desktop.mjs --runtime <build>` on `apps/demo/examples/next-app`: each run
a fresh persistent profile, a first start (the store fills) then a restart on it; Chromium 151.0.7922.34 and WebKit
26.5 (Playwright); 5 runs per side, alternating off, on. The harness now waits 1.3 s after the first page before
stopping, so the pool's settled line lands, and reports it (`pool`). iOS not run yet.

| | Chrome first | Chrome restart | WebKit first | WebKit restart |
|---|---:|---:|---:|---:|
| off (median, range) | 6.16 s (5.16–7.55) | 2.76 s (2.44–2.99, 4 runs: one tab crash) | 6.85 s (6.00–13.0) | 4.04 s (3.26–4.79) |
| on (median, range) | 7.39 s (6.03–23.5, one outlier) | 2.95 s (2.58–3.41) | 6.52 s (6.03–9.26) | **3.15 s** (2.96–3.67) |

- On a restart every one of the 384 transforms hit (`cacheHits` 384, `calls` 0); the hits took 30–55 ms in Chrome,
  48–134 ms in WebKit, hashing 11–13 ms. The first start kept 384 results (`cacheKeeps`), asynchronously, at no
  measurable cost.
- Chrome's restart didn't gain: its pool was busy only 0.74–0.82 s off, within the run-to-run spread, and webpack's own
  work on the runtime thread is the rest of the 2.8 s. WebKit's pool was busy 1.4–1.8 s off and the restart fell 0.9 s.
- The iPhone is the target: its pool is busy ~3.3 s on a good large-next-app reopen (and 9–14 s on a slow one, where the
  cache would also skip the waiting). Next: build, deploy to RepoGo and read a reopen from the dev logs, off and on.
- Store size: the kept results are transformed code with source maps; large-next-app's packages already take ~180 MB of the
  store's 256 MB. Watch for the store's `full` line on the phone.

---

## 2026-10-06 — 0.1.35 in RepoGo on the iPhone Air: **large-next-app reopened in 6.9 s, as on 0.1.32**; the first open after deploying took 12.9 s

**What:** large-next-app opened in RepoGo after the 0.1.35 pin bump, read from the dev logs (`category = 'node'`), not a
scripted run. **Build:** RepoGo 2.0.0 (43) Debug, commits `e947819d` (the pin bump) then `9e69042b`, both on runtime
`0.1.35` (`240d957`, node runtime `6cf484012900` in the app's bundle). **Device:** iPhone Air, iOS 27.0. One run of
each; Chrome and Safari for this tree are in the 10-05 cleanup entry.

| Load (UTC) | What | Next ready | `GET /` (next.js / app code) | First page done | SWC calls |
|---|---|---:|---|---:|---:|
| 03:08:37 | First open after deploying | 2.7 s | 10.2 s (9.7 s / 0.46 s) | 12.9 s | 667 |
| 04:08:37 | Reopen | 1.4 s | 5.4 s (5.1 s / 0.36 s) | 6.9 s | 668 |

The same logs, large-next-app on earlier tags (`GET /`, Next's share in brackets): 0.1.32 5.2–6.0 s on a reopen (12.4 s once);
0.1.33 6.0 and 7.1 s (6.4 s); 0.1.34 4.9–8.6 s for Next's share, but twice 65–67 s in all, of which **60 s was
large-next-app's own code** (`application-code: 60s`), likely a request of the app's waiting out a timeout; not the runtime.

- **No regression on a reopen**: 6.9 s to the first page against 6.5–7.3 s on 0.1.32.
- The first open after a deploy compiled for 9.7 s against ~5 s on a reopen, also above 0.1.32's first open (7.6 s).
  One sample; a second deploy-then-open would say whether 0.1.35's first compile is slower or this one was unlucky.
- **Three more opens on 0.1.35** (04:09, 04:10, 04:14 UTC, each a fresh launch): first page done 28.3 s, ~14 s and
  7.4 s. The same 668 SWC transforms each time. What separates fast from slow is the SWC pool's busy time against
  its work: fast loads do ~3.1 s of work in 3.3–3.4 s busy, as on 0.1.32–0.1.34 (2.5–3.5 s work, 3.1–4.0 s busy);
  slow ones do the same ~3 s of work but stay busy 9–14 s, and Next's own start is slow too (`next-prepared` 7.2 s
  against 1.4 s). Every tag has these: 0.1.28 15:39 (2.3 / 9.4 s), 0.1.29 17:22 (2.7 / 10.6 s), 0.1.31 19:29
  (3.1 / 11.9 s), 0.1.32 20:30 (2.5 / 9.6 s, its 12.4 s load), 0.1.35 04:10 (3.1 / 14.0 s). **Not a regression**: an
  intermittent slow load, about one in four or five, on every release, where the workers wait rather than work.
  Next step: log the phone's thermal state and memory at each load's start, which the logs don't carry yet.
- 04:19 UTC, RepoGo `ddcd4c41` (still 0.1.35): Next ready 2.0 s, `GET /` 6.6 s, first page done 8.7 s; SWC 2.5 s of
  work in 3.8 s busy, a fast load.
- `bun run repogo:load --port` found only loads from before RepoGo began adding the app's memory to `Starting … for
  port …`; fixed in `scripts/repogo-load.mjs`.

## 2026-10-05 — After the repo cleanup, everything runs: **71/72 on the Mac, next-app and react-counter pass on the iPhone 14 Pro**

**What:** a check that the cleanup (bundler scripts moved, dead code removed, the demo, Swift and bundler tests
fixed) broke nothing, on every engine. **Commit:** `49566d8+wt`. The tree held other sessions' uncommitted runtime
work too (`RUST_BUFFER = true` with `buffer.wasm`, the page-API rewrite in `host.js` and `Lab.swift`), so this is
the tree as it is, not a release. Shipped builds: bundler `be4c0ae96515`, node runtime `aba8505f04fa` (not rebuilt).

**Mac** (Apple M3 Pro, Chromium 151.0.7922.34 and WebKit 26.5 through Playwright; real Safari skipped). `bun run bench
--browser all --runs 3`, every example cold then warm, against a demo another session had running for 5 h (raw:
`2026-10-05_22-17-53.json`). 71 of 72 runs ok; one WebKit next-app run gave no times within 180 s. Medians, total:

| Example | Chromium cold / warm | WebKit cold / warm |
|---|---:|---:|
| express | 0.8 / 0.3 s | 5.5 / 2.1 s |
| hono | 0.7 / 0.4 s | 1.7 / 0.8 s |
| nest | 1.7 / 0.8 s | 2.5 / 2.5 s |
| next-app | 6.4 / 4.9 s | 11.9 / 10.0 s (2/3) |
| react-counter | 2.4 / 1.5 s | 2.8 / 2.5 s |
| react-router | 5.6 / 3.8 s | 4.2 / 3.5 s |
| svelte | 3.8 / 2.6 s | 2.7 / 2.3 s |
| svelte-5 | 3.3 / 2.4 s | 3.1 / 2.8 s |
| sveltekit | 4.3 / 3.9 s | 3.7 / 3.3 s |
| tailwind | 3.7 / 2.7 s | 3.1 / 2.8 s |
| tanstack-router | 8.8 / 7.5 s | 4.7 / 4.1 s |
| vue | 5.8 / 8.9 s | 2.4 / 1.9 s |

- next-app in WebKit, 11.9 s cold, is above the 7.9 s of the `RUST_SHA256` off entry. `buffer.wasm` is new since
  then, so an A/B hid it, alternating on/off, 2 each: cold 8.7, 9.7 s on; 8.4, 9.9 s off. **Not the cause.** Alone,
  next-app took 8.4–9.9 s, so the sweep's figure is mostly the busy machine; a quiet rerun would say for sure.
- Chromium vue warm (8.9 s) above its cold (5.8 s), and WebKit express cold (5.5 s), are single outliers in 3 runs;
  not looked into.
- The demo's Playwright tests: 38/39 in Chromium and WebKit; the 39th, GitHub sign-in, failed because it didn't mock
  `/user/repos` (a 401 from GitHub signs out), and passes 3/3 with the mock.
  The bundler's e2e 22/22 and the runtime's fs e2e 93/93 in both engines.

**iPhone 14 Pro** (iOS 26.6, Runtime Lab installed from this tree; harness `8c12a682`). The first next-app run failed
with `window.repogoStart is not a function`: the phone's Lab predated the uncommitted page-API rewrite, which drops
`repogoStart` for `repogoSpawn`. With Lab rebuilt, 1 run each (raw: `2026-10-05_22-45-00_lab-14pro-cleanup-check.json`):

| Case | Cold | Warm | Notes |
|---|---:|---:|---|
| next-app | 14.7 s | 0.78 s | Next ready 7.1 s (`next-prepared`), first page compiled 5.2 s |
| react-counter (Vite) | 0.29 s | 0.10 s | |

`bench:apis --phone`: 78 cases, cold and warm, 0 errors (its own section below, raw
`2026-10-06_02-38-29_runtime-apis.json`).

## 2026-10-05 — Rust zlib in a whole app: **no freeze, nothing worse**; and the tab crashes aren't the direct store's

None of the example apps ever loaded `zlib-rs.wasm` (Next calls zlib's sync functions only for its resume-data cache
and `@vercel/og`), so `RUST_ZLIB` had no whole-app run. `/tmp/zlib-next` is a copy of `apps/demo/examples/next-app`
with `gzipSync`/`gunzipSync` of 64 KB in `next.config.mjs` (startup) and on every render of `/`, the way a project
might use zlib, and the case where `sha256.wasm` froze WebKit: a module loading in the middle of the first compile.

- **Commit:** `29aa275+wt`; the shipped folder (`RUST_ZLIB` and `RUST_BUFFER` on, `RUST_SHA256` and `DIRECT_STORE` off)
  served whole (on) and without `zlib-rs.wasm` (off: pako answers). The harness logged `zlib-rs.wasm` served on every
  on start and never on off.
- **Where:** Chromium 151.0.7922.34 and WebKit 26.5 (Playwright, persistent profiles), on the Mac. iOS skipped.
- **Conditions:** `experiments/fs-store/desktop.mjs /tmp/zlib-next --runtime <build>`: each run a fresh profile, a first
  start then a restart; on/off alternating, 4 each. Raw: `2026-10-05_18-56-00_zlib-rs-app.json`.

| ms to the first page | on (Rust) | off (pako) |
|---|---|---|
| Chrome first start | 3990 / 3715 / 4134 / 6088 | 5332 / crash / 5180 / crash |
| Chrome restart | 2535 / 2390 / 2575 / failed | 2916 / 2825 |
| WebKit first start | 4611 / 4415 / 5207 / 4781 | 4735 / 4677 / 5384 / 7461 |
| WebKit restart | 2891 / 2998 / 3679 / 3055 | 2805 / 3536 / 4760 / 3619 |

**Reading:** no freeze in either engine, and "on" is as fast or faster everywhere; the zlib work itself is
milliseconds, so most of the gap is spread. `RUST_ZLIB` stays on.

**Two failures, neither from zlib.**
- **"Target crashed":** twice on *off* (Chromium, first start, mid-compile). The tab crashes in the direct-store
  entry above were taken as a reason to keep `DIRECT_STORE` off; they happen without it too, so that reason doesn't
  hold. `DIRECT_STORE` is still off for its other results (no faster restart, slower first start).
- **A cut-short pack:** one *on* run's first start answered 500. `cached.js`'s `unpack` failed with "Unexpected end
  of JSON input" on a package bundle from `nodefs-serve`, and the restart failed the same way, so the store had kept
  the broken answer. Separate bug: the store should keep only a pack that unpacks.

## 2026-10-05 — Direct OPFS reads in the runtime (`DIRECT_STORE`): **store reads faster, apps not**

`experiments/opfs-direct` found a direct SyncAccessHandle read 6–10× faster than the file worker for 4 KB, slower for
1 MB on WebKit and the iPhone. Built behind `DIRECT_STORE` in `packages/node/app/store.js`: on, the runtime's thread
opens the store's file itself and reads it with no round trip; its writes are queued and written when the thread is
idle. The file format moved to `app/store-file.js`, shared with `store-worker.js` (the off path). 7 store tests pass,
2 of them new for the direct path.

- **Commit:** `29aa275+wt`. Both builds are the same shipped folder differing only in the flag (`/tmp/store-ab`).
  Other sessions' uncommitted work is included, including their new page API (the harness now uses `repogoSpawn`
  and `repogoStreamOpen`).
- **Where:** Chromium 151.0.7922.34 and WebKit 26.5 (Playwright, persistent profiles), on the Mac. iOS skipped.
- **Conditions:** `node experiments/fs-store/desktop.mjs <project> --runtime <build>`. Each run is a fresh profile:
  a first start, which fills the store, then a restart that reads it, as RepoGo reopening a project does. large-next-app
  2+2 alternating; next-app 2+2 then 3+3 alternating, then 6 direct and 6 bridge in a row. Raw:
  `2026-10-05_18-40-00_opfs-direct-store-apps.json`.

| Medians, ms to the first page (store read time) | Chrome off → on | WebKit off → on |
|---|---|---|
| large-next-app restart (n=2) | 4502 (63) → 4608 (40) | 5730 (76) → 5621 (44) |
| large-next-app first start (n=2) | 7639 → 8396 | 8478 → 9308 |
| next-app restart (n=11 / 10) | 2479 (43) → 2470 (20) | 2901 (42) → 3248 (32) |
| next-app first start (n=11 / 10) | 3930 → 5426 | 4449 → 6475 |

**Reading:** the store's own read time drops 10–30 ms, as the experiment predicted, but a restart's first page isn't
measurably faster. A first start, when the store fills (next-app writes 346 answers, 132 MB), is 1–2 s slower:
those writes now run on the runtime's thread instead of beside it. Twice in 15 direct runs the tab crashed
("Target crashed", engine not captured), never in 13 off; the harness now records the engine and start of a crash,
and 6 more direct runs didn't crash. The zlib entry above saw the same crash without the direct store, so it isn't
the reason the flag is off. **`DIRECT_STORE` stays false.** Worth retrying only if writes stay on a worker:
a second file per site, or the file worker handing the file over once the store has filled.

## 2026-10-05 — `RUST_SHA256` off: **next-app in WebKit back to 7.9 s**, and real Safari shows the same freeze

- **Commit:** `29aa275+wt`, `RUST_SHA256 = false` in `src/crypto.js`, shipped to the demo as runtime `572db9842456`
  (Rust zlib and Buffer still on; other sessions' uncommitted work included).
- **Where:** Chromium 151.0.7922.34 and WebKit 26.5 (Playwright) via `bun run bench --browser all --runs 3`; real Safari
  26.6.2 on the Mac via `safaridriver`. iOS skipped.
- **Raw:** `2026-10-05_18-08-06.json` (every example), `2026-10-05_18-20-00_safari-next-app-sha256.json` (Safari).

Every example, medians of 3 (cold / warm): Chrome express 1.3 / 0.3, hono 0.8 / 0.3, nest 1.8 / 0.8, next-app 6.2 / 4.7,
react-counter 3.0 / 1.4, react-router 4.3 / 2.1, svelte 2.4 / 1.4, svelte-5 2.3 / 1.4, sveltekit 3.1 / 2.0, tailwind
3.1 / 1.6, tanstack-router 4.8 / 2.6, vue 2.2 / 1.3 s. WebKit express 1.2 / 0.7, hono 1.0 / 0.3, nest 2.2 / 1.7,
**next-app 7.9 / 7.4** (19.4 / 20.6 with it on), react-counter 2.8 / 2.3, react-router 4.1 / 3.6, svelte 2.5 / 2.0,
svelte-5 2.5 / 2.1, sveltekit 3.4 / 3.0, tailwind 3.5 / 2.5 (one run timed out at 180 s; the other two 3.2–3.5 s),
tanstack-router 5.3 / 4.6, vue 2.6 / 2.3 s. Apart from next-app in WebKit, within run-to-run spread of the "on" run.

**Real Safari, next-app, on/off alternating:** first page **68.5 / 78.1 / 71.4 s on, 44.3 / 45.3 / 44.4 s off**. Every
phase is far slower under WebDriver than in Playwright's WebKit (not understood; a backgrounded automation window is
one guess), so the absolute times aren't comparable, but the freeze from loading `sha256.wasm` is there in Safari
too: +24–34 s. `RUST_SHA256` stays off.

## 2026-10-05 — Every example in Chrome and WebKit with the Rust modules on: **next-app in WebKit 3.5× slower, from `sha256.wasm`**

- **Commit:** `29aa275+wt`, runtime version `bfd5a1944361` as the demo served it (`bun run ship` from the working tree): Rust
  zlib, SHA-256 and Buffer on, plus other sessions' uncommitted runtime work (`worker.js`, `session.js`, SDK). Tree
  state: `git status --short` at the start, 60+ paths.
- **Where:** the demo on the Mac (`localhost:3000`), `apps/demo/scripts/bench.mjs --browser all --runs 3`; Chromium
  151.0.7922.34 and WebKit 26.5 (Playwright). iOS skipped.
- **Conditions:** each run is a fresh profile, cold (packages from the registry), then warm in the same profile. One
  pass of every example per engine per run. Raw: `2026-10-05_17-44-18.json`.

| Example | Chrome cold / warm | WebKit cold / warm |
|---|---|---|
| express | 1.1 / 0.3 s | 1.2 / 0.7 s |
| hono | 0.9 / 0.3 s | 0.9 / 0.4 s |
| nest | 2.2 / 1.0 s | 2.1 / 1.5 s |
| next-app | 7.0 / 5.7 s | **19.4 / 20.6 s** |
| react-counter | 2.6 / 1.4 s | 2.7 / 2.3 s |
| react-router | 4.8 / 2.1 s | 4.5 / 4.4 s |
| svelte | 2.2 / 1.5 s | 3.0 / 2.0 s |
| svelte-5 | 2.4 / 1.5 s | 2.5 / 2.1 s |
| sveltekit | 4.0 / 2.1 s | 3.5 / 2.9 s |
| tailwind | 3.1 / 1.5 s | 3.0 / 2.5 s |
| tanstack-router | 4.5 / 2.7 s | 4.5 / 4.1 s |
| vue | 2.2 / 1.3 s | 2.4 / 1.8 s |

Medians of 3, all 72 runs ok. WebKit's warm runs read no packages from the browser's cache (`packagesFromCache` 0;
Chrome 47–68), so its warm install isn't warm.

**The regression.** next-app's first page in WebKit took 15.5–16.7 s; on 2026-10-04 (`a672bd3`,
`2026-10-04_22-57-46.json`) it took 6.1 s. Chrome's is unchanged (3.0–3.6 s, 3.4 s then). Rerun with each `.wasm`
moved out of the served folder (the runtime then answers in JavaScript), next-app, WebKit, 2 runs each:

| Served | First page | Raw |
|---|---|---|
| all three | 15.5–16.7 s | `2026-10-05_17-44-18.json` |
| none | 4.4–4.5 s | `2026-10-05_17-53-07.json` |
| no `buffer.wasm` | 14.3–15.5 s | `2026-10-05_17-53-49.json` |
| no `zlib-rs.wasm` | 14.8 s (the 2nd run timed out) | `2026-10-05_17-55-12.json` |
| no `sha256.wasm` | 4.7 s (and 0.2 s) | `2026-10-05_17-59-19.json` |
| a `sha256.wasm` that doesn't compile | 8.2 s (with the probe below running) | not saved |

Watching the runtime's worker: `sha256.wasm` is fetched at ~6.6 s (Next's first `createHash('sha256')`), and the
worker is then blocked for **~12 s** in one stretch. A build that records every Rust SHA-256 call recorded none: the
Rust hash never ran, so the cost is in the module loading, not the hashing. Not reproduced outside Next in WebKit
(instantiating it beside a running zlib module, while SWC's 30 MB module compiles, or hashing right after load are all
normal); the engine-side cause is open. **Action:** `RUST_SHA256` should stay off until this is understood, and
every Rust module needs a whole-app WebKit run (this one) before it ships, not only micro-benchmarks.

## 2026-10-05 — Rust zlib and SHA-256 in the runtime, both on: **gzip 2–3×, gunzip ~3×, SHA-256 1.3–2×**

`RUST_ZLIB` (`src/zlib.js`) and `RUST_SHA256` (`src/crypto.js`) are hard-coded flags, both `true`. `src/wasm.js`
fetches and compiles `zlib-rs.wasm` (150 KB, flate2 + zlib-rs) and `sha256.wasm` (19 KB, RustCrypto sha2) in the
background on first use; until they are ready, and wherever WebAssembly or fetch is missing, the old JavaScript
(pako, noble) answers. zlib's other options (windowBits, strategy, dictionary…) still go to pako; HMAC stays on noble.

- **Commit:** before `29aa275` (its shipped `runtime.js`), after `29aa275+wt` built in a clean worktree with only these
  files: `src/wasm.js`, `src/zlib.js`, `src/crypto.js`, `scripts/app-runtime.mjs`, `scripts/wasm.mjs`, both crates
  (`zlib-rs/`, `sha256-rs/`), both `.wasm`.
- **Where:** Chromium 151.0.7922.34 and WebKit 26.5 (Playwright) on the Mac. iOS skipped (the isolated SHA-256 run on
  the iPhone 14 Pro is above: 1.15–1.6×, 189 ms first compile).
- **Conditions:** each build in a fresh module worker, through `runtime.require('crypto'/'zlib')`; order
  before/after/before/after. Input: the first 1 MB of webpack's `bundle5.js`. The first call is timed right after
  import (the wasm still loading); then 3 s, then 5 batches per case, median per call. Raw:
  `2026-10-05_21-40-00_rust-modules-in-runtime.json`.

| Per call (median, two runs) | Chromium before → after | WebKit before → after |
|---|---|---|
| sha256 1 KB | 6.0–7.1 → 3.2–3.6 µs | 6.5–6.9 → 5.5–5.7 µs |
| sha256 64 KB | 295–301 → 148–153 µs | 277–293 → 220–223 µs |
| sha256 1 MB | 4.75–4.96 → 2.33–2.42 ms | 4.42–4.68 → 3.52–3.55 ms |
| gzipSync 64 KB | 1.59–1.67 → 0.43 ms | 1.08–1.10 → 0.42–0.46 ms |
| gunzipSync 64 KB | 302–338 → 89–90 µs | 214–229 → 76–78 µs |
| gzipSync 1 MB | 35.4–36.6 → 11.9–13.0 ms | 23.8–24.1 → 11.1–11.2 ms |
| gunzipSync 1 MB | 5.85–6.39 → 1.75–1.93 ms | 4.56 → 1.60–1.63 ms |
| first sha256 (1 KB), while loading | 0.8 → 2.3–2.5 ms | 0.9–1.3 → 1.1–10.0 ms |
| first gzip round trip (64 KB), while loading | 9.7–9.9 → 9.9–10.1 ms | 10.0–11.7 → 10.7–13.3 ms |

Every digest matched Node's; every gzip was read back by the engine's `DecompressionStream`, and the engine's
`CompressionStream` output by `gunzipSync`. Both workers fetched both `.wasm`. The first call costs a little more
while it starts the fetch (one WebKit run 10 ms), then nothing. Unit tests: `test/zlib-rs.test.mjs`,
`test/sha256-rs.test.mjs` (5 each) against Node's own zlib and crypto.

## 2026-10-05 — The OPFS store at 0.1.28 in Runtime Lab on the iPhone Air, again: **still faster, on a hot phone**

**Commit** `89ad201` (runtime 0.1.28), clean tree. **A/B:** large-next-app staged twice with `--restarts 1`:
`code-a7d36bc0` (store) and `code-8078e6af` (`STORE = false` while staging, reverted after). **Where:** Runtime Lab
on the iPhone Air (iPhone18,4, iOS 27.0), harness `cae39ce2`. Chrome and Safari not rerun (the desktop check of
0.1.28 is in the RepoGo entry above). **Conditions:** the phone's storage filled during the first store run (the
lab keeps every case it ran, a full copy of the project each), so Runtime Lab was deleted and installed again, then
the four runs went baseline, store, baseline, store, back to back (17:01–17:09 UTC). **Thermal state 1–2
("serious") for nearly all of them**, after a RepoGo session and an earlier run: slower and noisier than the 15:24
runs, and not comparable with them. A baseline from before the reinstall (16:48, thermal 0) is listed too. Raw
numbers: `2026-10-05_16-48-57_lab-large-next-app-fs-store-air.json`.

| Run | Cold | Warm | **Restart** | Restart: blocking Swift calls | Thermal (restart) |
|---|---|---|---|---|---|
| baseline, before the reinstall | 21.0 s | 1.0 s | 19.9 s | 1,018 (12.5 s) | 0 |
| baseline #1 | 21.7 s | 1.1 s | **20.9 s** | 1,018 (13.1 s) | 2 |
| store #1 | 22.2 s | 1.4 s | **20.3 s** | 234 (5.5 s) | 2 |
| baseline #2 | 26.7 s | 1.5 s | **30.5 s** | 1,026 (18.8 s) | 2 |
| store #2 | 26.0 s | 1.7 s | **23.4 s** | 234 (6.0 s) | 2 |
| **median, #1 and #2** | 24.2 → 24.1 s | | **25.7 → 21.9 s** | | |

(Swift time here includes `sources`, which doesn't block, unlike the 15:24 table.)

**Findings:**
- **The store was faster in both pairs** (−0.6 s and −7.1 s), and cut the round trips to Swift the same way as
  before (~1,020 → 234). On a throttled phone the restart's time goes to compiling the first page, so the gain is
  smaller than on a cool phone (41% at 15:24, 37% in RepoGo).
- Cold is unchanged (24.2 → 24.1 s): the first run still pays nothing for saving.
- To measure the size of the gain, rerun on a cool phone (thermal state 0) and on the iPhone 14 Pro, which wasn't
  connected. Lab cases fill the phone: delete Runtime Lab between long sessions.

## 2026-10-05 — 0.1.32 in RepoGo on the iPhone Air: **large-next-app reopened in 6.5 s (16.4 s this morning)**

**Runtime** `0.1.32` (`fd00bc0`): Rounds 2 and 3 of the review (kept Sucrase rewrites, the warm batch reading the store
lazily, answers kept as objects, batched disk copies through a new NodeFS route, faster lookups) and the hand-rolled
round (assert's boxed-primitive check, MD5/SHA-1, native base64/hex, native zlib streams). **RepoGo** `codev2` with
the pin at `48c605e7` (other sessions' uncommitted work in the build, as before). **Where:** iPhone Air (iPhone18,4),
iOS 27.0, RepoGo 2.0.0 Debug; the folder on port 5173. **How:** large-next-app opened by hand, read with
`bun run repogo:load large-next-app` and the dev logs; one run each. Raw lines:
`2026-10-05_20-27-18_repogo-large-next-app-0.1.32.json`.

| Load | Server ready | `GET /` | **First page done** | Swift (blocking) | Store |
|---|---|---|---|---|---|
| First open after deploying 0.1.32 (20:27) | 2.1 s | 5.5 s | **7.6 s** | 133 (1.0 s) | 718 entries, no rewrites yet |
| Reopen (20:28) | **1.3 s** | 5.2 s | **6.5 s** | 133 (1.0 s) | 751 (33 rewrites kept) |
| Cold, after the device's cache was cleared: RepoGo reinstalled the packages first (~10 s, not counted), the store started over (20:29) | 5.8 s | 12.4 s | 18.7 s | 830 (12.8 s) | 0, refilled |
| Reopen after force-closing the app (20:31) | 1.2 s | 6.0 s | 7.3 s | 133 (1.0 s) | 751 |

**Findings:**
- A reopen is **2.2–2.5× faster** than this morning's 16.4 s (0.1.26), and 25–35% faster than 0.1.31's best (9.7 s).
- A cold open (empty store, fresh install) is 18.7 s against 23–24 s on 0.1.28 and 0.1.31: the cold path is now
  the larger cost, mostly the 830 blocking calls to Swift, and the package install before it.
- What's left in a reopen is Next and webpack compiling the page (5.2–6.0 s of 6.5–7.3 s).

## 2026-10-05 — Round 3, and every Node API against Node: **a Mac reopen 5.88 → 5.43 s**

**Commits** `077cf90`, `5bf8660` (answers keep their object), `a511b54` (batched disk copies, NodeFS + runtime), then
Buffer's hex/base64/indexOf. **Where:** Chromium 151 and WebKit 26.5 on the Mac (Playwright), Node 22.19.0; the
iPhone left alone, by request.

**The API table** (`experiments/micro/apis.mjs`, ops in `ops.js`): 51 Node API calls, each timed in Node itself and
in the runtime in both engines, µs per call. Most are at or under Node's (path, url, fs over the in-memory layers,
streams, util, querystring, timers). Far behind Node, in both engines: `assert.deepStrictEqual` (80× / 23×),
`zlib.gunzipSync` (19× / 15×), hashes (sha1/sha256/md5 8–15×, @noble/hashes in JavaScript), and before this round hex
(6–13×). A large-next-app start spends ~0–20 ms in those, so only hex was worth its fix here; the rest wait for an app that
leans on them.

| Change | Micro / API table (Chromium / WebKit) | large-next-app reopen on the Mac (2+2) |
|---|---|---|
| answers.js: cached.js and memory.js answer `{ status, value }`, bytes only if read; fs.js resolve() returns clean absolute paths as they are; one regex for the watcher's skipped folders; rewrites kept from 8 KB | stat 1.6× / 1.7×, readdir 1.7× / 1.7×, resolve 1.3× / 1.2× | 5.88 → 5.74 s |
| lifecycle no longer encodes answers to count their bytes (missed in the row above) | — | 5.75 → 5.66 s |
| Next's copies to disk queued and sent as one `persist/batch` request before each answer (NodeFS route, tested in Swift) | — | NodeFS waits 650 → 135 ms; 5.64 → 5.43 s |
| Buffer hex/base64 decode through fromHex/toHex/fromBase64; indexOf(byte) natively; hex decoded pair by pair as Node does | toString('hex') 6.0/6.7× Node → 1.3/0.8×, from(hex) 12.7/13.6× → 1.8/1.2× | — |

Correctness: fs.js resolve() and the skipped-folder regex gave the old answers on 200,000 random paths; Buffer
checked against Node's in both engines; 101 runtime tests and every Swift test pass.

## 2026-10-05 — Round 2 of the line-by-line review, on Chromium and WebKit: **a Mac reopen 6.50 → ~5.8 s**

**Commits** from `44b8c4a` (0.1.31): `972f37f` (stat, Stats, stacks), `a8590d2` (kept Sucrase rewrites), `f31853e`
(base64), then the warm batch. **Where:** Chromium 151 and WebKit 26.5 on the Mac (Playwright); the iPhone left
alone, by request. **How:** `experiments/micro/bench.mjs` (each build in its own frame, 7 runs alternating; an A/A run
of one build wobbles up to ±15%, `compile` up to ±27%), then large-next-app with `experiments/profile/desktop.mjs`, 2+2
alternating, for what reaches the whole app.

| Change | Micro (Chromium / WebKit) | large-next-app reopen on the Mac (2+2) |
|---|---|---|
| A stat passes through memory.js as it came; Stats dates made when read (as Node 22); one TextDecoder | stat 48 → 37 / 35 → 27 ms (1.3× both) | — (in the totals below) |
| WebKit stacks: head at construction, frames parsed when read | errors 1.00× / 1.42× (Chromium doesn't use stack.js) | — |
| Sucrase's import() rewrite of sources ≥ 32 KB kept in the OPFS store (`transforms`) | reopenCompile 128 → 3 / 131 → 3 ms | 6.52/6.49 → 5.97/5.98 s |
| base64 through the engine's toBase64 | 300 × 64 KB: 144 → 2.4 / 121 → 2 ms (60×) | (inside the next row's baseline) |
| The warm batch skips what the store answers | — | 6.05/6.03 → 5.93/5.65 s; store reads 256 → 184 ms |
| **Tried and reverted:** Next's copies to disk queued (fetch), flushed before each response | — | NodeFS waits 0.7–1.0 → 0.2–0.3 s, but the page wasn't answered sooner (6.08/6.75 → 6.73/6.93 s): the copies still finish before the response, and the busy thread pays for the async requests |

Correctness: stacks compared in WebKit against the previous build (message changed after, stack set by code,
subclasses, captureStackTrace with and without prepareStackTrace); base64 against Node's Buffer and, through the
native toBase64 in both engines, against a reference encoder; a kept rewrite read back by a second runtime
(`test/unit.test.mjs`). 99 unit tests pass.

## 2026-10-05 — Round 1 of the line-by-line review: **3–6× in micro-benchmarks, 7% on the Mac, nothing measurable on the iPhone**

**Commits** `40fcc50` (baseline) → `26533e4` (Round 1), then Accept-Encoding kept (this entry's commit). **What
Round 1 changed:** module.js checks a node_modules folder that isn't there once instead of eight lookups inside,
and a write forgets only what it touched (fs.js logs writes and counts edits apart); memory.js's readdir takes types
from the listing below; cached.js walks paths as a running string with an ASCII fast path and keeps used packs
last; worker.js saves the warm list 2 s after responses stop. A V8 "eager compile" wrapper (`return(function`)
measured no change in either engine and was reverted.

**Micro-benchmarks** (`experiments/micro/bench.mjs`: both builds in one page, a fake NodeFS in memory, median of
5 alternating; Chromium 151 / WebKit 26.5 on the Mac):

| Workload | Chromium | WebKit |
|---|---|---|
| Resolve 200 packages from six folders deep, a write after each, twice | 165 → 29 ms (5.7×) | 165 → 27 ms (6.1×) |
| readdir with types, 300 folders × 60, three times | 151 → 40 ms (3.8×) | 129 → 43 ms (3.0×) |
| stat 2,000 paths ten deep, six times | 71 → 51 ms (1.4×) | 53 → 38 ms (1.4×) |
| Reads across 96 MB of packs (64 MB budget) | 140 → 124 ms; packs fetched 330 → 300 | 97 → 92 ms |
| Compile Next's webpack bundle (2.6 MB) | 130 → 130 ms | 151 → 151 ms |

**Mac, large-next-app** (`experiments/profile/desktop.mjs`, Chromium, 2+2, the Mac otherwise idle): reopen
7.14/7.22 → 6.70/6.69 s (−7%), the worker's own work 6.04/6.10 → 5.61/5.64 s; cold 11.6/10.4 → 10.4/10.1 s.

**iPhone Air** (iOS 27.0, Runtime Lab, cooling wait before each run; the phone still reached thermal state 1–2
during each run). Raw numbers: `2026-10-05_18-49-53_lab-large-next-app-round1.json`.

| Run | Cold | Warm | Restart |
|---|---|---|---|
| baseline (4 runs, 18:49–19:06) | 16.5, 17.0, 17.7, 17.2 s | 0.9–1.0 s | 9.2, 9.7, 9.9, 9.8 s |
| Round 1, no Accept-Encoding (2) | 16.9, 17.9 s | **1.4, 1.3 s** | 9.1, 10.4 s |
| Round 1, Accept-Encoding kept (1; one launch failed on the device) | 17.9 s | 1.2 s | 9.8 s |

**Findings:**
- **Round 1's gains don't show on the phone.** The functions it sped up are a small part of a load there, and the
  run-to-run spread (~0.5–1 s, with the phone warming during a run) is larger than what they save. On the Mac it's
  a consistent −0.45 s of the worker's own work.
- **Keep Accept-Encoding.** Dropping it stops Next gzipping in JavaScript, but in the lab the page's chunks then
  cross the bridge to Swift as base64 four times bigger (2.8 → 12.2 MB, 0.84 → 3.76 MB), and their answers took
  0.2 s longer: the warm reload went 1.0 → 1.3–1.4 s. Compression is cheaper than the bridge. (In RepoGo, Swift
  serves `/_next/static` from disk, but pages and RSC responses still cross the bridge.)
- To see sub-second runtime gains on the phone, it needs more runs per side, or a measure finer than the whole
  load (the worker's own CPU time, as the Mac profile has).

## 2026-10-05 — Profiling the runtime: UTF-8 in JavaScript cost **~3 s on the iPhone**

**Commits** `8b8f357~1` (baseline) → `8b8f357` (change); `40fcc50` (lookup memo) came after and isn't in these
runs. **How it was found:** `experiments/profile/desktop.mjs` runs the shipped runtime's host page in Chromium on
the Mac, starts Next on large-next-app (a fresh clone in `/tmp`, with `@next/swc-wasm-nodejs` and `lightningcss-wasm`
added) over `nodefs-serve`, and records V8's CPU samples from every thread (a trace): the runtime's worker was busy
~12 s of a 12.7 s cold start. Its hottest functions of ours: the buffer port's UTF-8 (`utf8ToBytes`, `utf8Write`,
`blitBuffer`, `byteLength`, `utf8Slice`: ~1.9 s, called by webpack-sources, Next's eval-source-map plugin and
`readFileSync(…, 'utf8')`), and `nodeError` from `statSync({ throwIfNoEntry: false })`, which built an Error with its
stack for each missing path `require` probes, then caught it (~0.2 s).

**The change:** `Buffer.from`, `byteLength`, `toString` and `write` take UTF-8 through the engine's TextEncoder and
TextDecoder (`ignoreBOM: true`, so a byte order mark stays, as in Node); `test/buffer.test.mjs` checks them against
Node's Buffer, lone surrogates, invalid bytes and partial writes included. A stat asked not to throw answers
undefined from the response, without an Error.

**iPhone Air** (iOS 27.0), Runtime Lab, harness with the cooling wait: each run waited 0–83 s until thermal state 0.
Order baseline, change, baseline, change (18:18–18:30 UTC). Raw numbers: `2026-10-05_18-18-13_lab-large-next-app-utf8.json`.

| Run | Cold | Warm | Restart |
|---|---|---|---|
| baseline #1 | 20.7 s | 1.0 s | 13.4 s |
| change #1 | **17.9 s** | 1.1 s | **10.2 s** |
| baseline #2 | 20.2 s | 1.1 s | 13.0 s |
| change #2 | **17.2 s** | 1.1 s | **9.8 s** |
| **median** | **20.5 → 17.6 s (−14%)** | same | **13.2 → 10.0 s (−24%)** |

**Mac, Chromium 151** (the profiler, 2+2 alternating; first page): cold 15.8/14.5 → 12.7/12.7 s, reopen 9.3/9.0 →
7.4/7.3 s; the worker's own CPU work (busy time without its NodeFS waits) 8.5 → 6.4 s cold.

**Findings:**
- The ranges don't overlap on either device, and the phone gains more than the Mac (~3 s): JavaScriptCore runs the
  port's byte loops slower than V8 does.
- The restart (the store answering NodeFS) is now 10 s on the phone in the lab, against ~3.8 s for native Node on
  the Mac with webpack.
- Next in the profile: copies of Next's output to disk (~0.6 s of sync calls), `cached.js`'s lookups (~0.5 s; memo
  in `40fcc50`, ~0.25 s on the Mac, within noise), Next's source maps.

## 2026-10-05 — large-next-app on the Mac's own Node, for scale: **3.9 s cold with webpack, against ~22 s on the iPhone**

**What:** github.com/example/large-next-app at `e80883f` (Next 16.3.8), cloned fresh to `/tmp`, `bun install`
(382 packages, 2.4 s with bun's cache warm), then `next dev -p <port>` on the Mac's Node, timed by a script
(`/tmp/ff-time.mjs`): spawn → Next's `Ready in` → the first `GET /` answered, its `<title>` checked. **Cold**
deletes `.next` first; **reopen** keeps it. **Where:** MacBook Pro, Apple M3 Pro, Node v22.19.0; no browser, so
Chrome, Safari and iOS don't apply; the iPhone side is the RepoGo and lab entries above. **Order:** one webpack cold
run, then two rounds of webpack cold, webpack reopen, Turbopack cold, Turbopack reopen. Raw numbers:
`2026-10-05_17-50-00_mac-large-next-app-next-dev.json`.

| To the first page | Mac, webpack (as the runtime) | Mac, Turbopack (Next's default) | iPhone Air, the runtime (webpack, SWC in WebAssembly) |
|---|---|---|---|
| Cold | **3.9 / 4.0 s** (6.6 s the first run after the clone) | **1.7 / 1.9 s** | **~21–24 s** (20.6, 23.9 s in RepoGo; 20.4–22.6 s in the lab) |
| Reopen | 3.8 / 3.8 s | 1.7 / 1.7 s | **10.4–14.7 s** with the OPFS store (16.4 s before it) |
| Server ready | 0.2–0.3 s (Next 16 prepares lazily) | 0.2 s | 1.9–2.9 s reopen, ~6 s cold |
| Compiling `/` (Next's own figure) | 2.7–3.4 s | 1.1–1.2 s | 8.4–17.3 s |

**Findings:**
- **The iPhone is about 5–6× slower than the Mac on the same bundler** (webpack: ~4 s against ~22 s cold), and
  about 3× slower on a reopen with the store (3.8 s against 10.4–14.7 s). Turbopack on the Mac is ~12× faster
  than the phone cold, but the runtime can't run Turbopack (it's native Rust).
- On the Mac a reopen gains nothing with webpack (3.8 s either way): Next's dev compile here doesn't reuse `.next`
  between starts, so the compile is the same work each time. That's what a compile cache in the runtime would skip.
- The Mac compiles with native SWC and reads files from its own disk; the phone runs SWC in WebAssembly and reads
  through Swift. The compile, 8–17 s on the phone against ~3 s here, is the biggest gap left.

## 2026-10-05 — The OPFS store in RepoGo: **large-next-app reopened in 10.4 s instead of 16.4 s**

**Runtime** `0.1.26` (`5bf6a00`, baseline), `0.1.27` (`db5b508`, the store), `0.1.28` (`e492304`, the store opened at
mount). **RepoGo** `c9d635cb`+wt: other sessions' uncommitted work, and the pin bumped for each tag; each deploy log
printed `Runtime: … @ <tag>`. **Where:** iPhone Air (iPhone18,4), iOS 27.0, RepoGo 2.0.0 Debug; Chrome and Safari
skipped here (a RepoGo load; the desktop check is in the entry below, rerun on `0.1.28` with the project mounted and
read before the start, as RepoGo does: both engines pass, 608 answers from the store on the second start).
**How:** for each tag, deploy (`bun run ios-deploy`), open large-next-app (port 5174) by hand and wait for its page;
restart RepoGo (`devicectl … process launch --terminate-existing app.repogo`); open large-next-app again. One run per
tag, 15:39–15:54 UTC, nothing else loading. Read with `bun run repogo:load large-next-app` and the dev logs. Raw lines:
`2026-10-05_15-39-13_repogo-large-next-app-fs-store.json`.

| Runtime | Load | Server ready | First `GET /` | **First page done** | Blocking Swift calls | From the store |
|---|---|---|---|---|---|---|
| 0.1.26 | first open after install | 5.3 s | 15.0 s | 20.6 s | 893 (11.0 s) | — |
| 0.1.26 | **reopen (baseline)** | 5.7 s | 10.6 s | **16.4 s** | 320 (6.1 s) | — |
| 0.1.27 | first open | 6.1 s | 10.8 s | 16.9 s | 319 (6.5 s) | saved 182 (142 MB) |
| 0.1.27 | reopen | 6.9 s | 11.8 s | 18.7 s | 138 (5.2 s) | 183 read (142 MB, 114 ms) |
| 0.1.28 | first open | 6.3 s | 10.5 s | 16.8 s | 258 (6.0 s) | saved 716 (181 MB) |
| 0.1.28 | **reopen** | **1.9 s** | 8.4 s | **10.4 s** | **138 (0.7 s)** | 780 read (197 MB, 114 ms) |
| 0.1.28 | first open, another large-next-app folder (port 5173), right after RepoGo installed its packages, 17:21 | 6.6 s | 17.3 s | 23.9 s | 830 (13.2 s) | saved 718 (181 MB) |
| 0.1.28 | **reopen of that folder**, 17:23 | **2.9 s** | 11.8 s | **14.7 s** | **138 (1.4 s)** | 778 read (197 MB, 159 ms) |
| 0.1.29 (`528e633`) | reopen of that folder after deploying 0.1.29, 17:40 | **2.2 s** | 9.2 s | **11.5 s** | 138 (0.9 s) | opened with 723 entries (184 MB) |
| 0.1.31 (`44b8c4a`) | first open after deploying: RepoGo reinstalled the packages ("Packages changed"), so the store started over, 19:28 | 6.9 s | 15.7 s | ~23 s | — | saved again |
| 0.1.31 | reopen, 19:29: next/font/google's request to Google timed out after 3 s and was retried | 3.7 s | 12.2 s | 15.9 s | 134 (1.4 s) | 718 entries |
| 0.1.31 | **reopen, 19:34** (RepoGo restarted by the user) | **2.3 s** | 7.3 s | **9.7 s** | 133 (1.2 s) | 718 entries |

**Findings:**
- **Reopening a project is 37% faster** (16.4 → 10.4 s to the first page), and **the server is ready in 1.9 s
  instead of 5.7 s**. Blocking calls to Swift take 0.7 s instead of 6.1 s.
- **0.1.27 didn't help, and why:** RepoGo mounts the project and reads it before starting Next. Those reads loaded
  the tree and sent the warm batch (54.9 MB, 4.1 s) before the store opened at start, so the batch came from Swift
  and wasn't kept. The lab never reads before starting, so it couldn't show this. 0.1.28 opens the store at mount,
  and reads wait for it.
- **The first open costs nothing measurable:** 16.8–16.9 s with the store saving, against 16.4 s for the baseline
  reopen (which had no saving and the same warm batch).
- **What's left is compiling the first page:** `GET /` 8.4 s of the 10.4 s. SWC did 2.5 s of work across 668
  transforms; the compile cache is the next target.
- **A second reopen at 17:23** (another copy of large-next-app, port 5173: the store is per origin, so per port): 14.7 s.
  The store did the same work (server ready 2.9 s, Swift 1.4 s), but compiling the first page took 11.8 s instead
  of 8.4 s (SWC 3.1 s of work instead of 2.5 s). The phone read thermal state 0 at 17:20, before its first open
  installed 1,147 packages and compiled the site; it wasn't read again. The store's part holds; the compile varies.
- One run per tag. The 6 s gap is larger than the spread between the lab's two store restarts (4.8 s), but not by
  much: a second run each would firm it up.

## 2026-10-05 — The OPFS store in large-next-app on the iPhone Air: **a restart 41% faster**

**Commit** `13c64e3`+wt. Uncommitted: the store (`packages/node/app/store.js`, `store-worker.js`, wired into
`worker.js`; `host.js`'s `repogoStop` closes it first) and a lab `restart` phase (`Lab.swift`, `lab.mjs stage
--restarts 1`). **A/B:** two cases staged from the same tree, differing only in `const STORE` in `worker.js`
(`code-7192c288` store, `code-983a576b` baseline, `STORE = false`). **Where:** Runtime Lab on the iPhone Air
(iPhone18,4, iOS 27.0), harness `cae39ce2` for all four runs. Chrome and Safari: see the desktop check below.
**Conditions:** order store, baseline, store, baseline, back to back (15:24–15:30 UTC); thermal state 0, except 1
in the last baseline's restart. One check, large-next-app's `<title>`; all four passed every phase. Raw numbers:
`2026-10-05_15-24-17_lab-large-next-app-fs-store.json`.

**What the store does:** a file worker owns one OPFS file through a SyncAccessHandle and keeps NodeFS's answers for
`tree`, `list`, `pack`, `pack-folder` and `read` of paths in node_modules. The runtime's thread reads them
synchronously, waiting on a SharedArrayBuffer with `Atomics.wait`, and hands new ones over with `postMessage`, so
saving never blocks it. The file starts with a stamp (the lockfiles and node_modules as `stat` sees them); a
different stamp starts it again. **Restart** is new: after cold and warm, the runtime is stopped (`repogoStop`) and
started from nothing in a new page on the same browser store, as reopening a project does.

| Run | Cold | Warm | **Restart** | Restart: first `GET /` | Restart: blocking Swift calls |
|---|---|---|---|---|---|
| store #1 | 20.4 s | 1.0 s | **11.6 s** | 7.8 s | 288 (2.8 s, of which `sources` 1.9 s async) |
| baseline #1 | 21.1 s | 1.0 s | **22.6 s** | 15.6 s | 1,083 (14.2 s) |
| store #2 | 22.6 s | 1.2 s | **16.4 s** | 10.6 s | 297 (4.6 s, `sources` 3.2 s async) |
| baseline #2 | 25.3 s | 1.3 s | **25.0 s** | 15.2 s | 1,082 (17.1 s) |
| **median** | 23.2 → 21.5 s | same | **23.8 → 14.0 s** | 15.4 → 9.2 s | |

**Findings:**
- **A restart is 41% faster** (23.8 → 14.0 s). The ranges don't overlap: store 11.6–16.4 s, baseline 22.6–25.0 s.
- What moved: 1,376 answers (247 MB) came from OPFS in **97 ms in total**. The `tree` (369), `pack` (57) and
  node_modules `pack-folder` (~330) round trips are gone; what's left is the project's own folders, `stat`s and
  `sources`.
- **The first run pays nothing measurable:** cold is within the spread (store 20.4/22.6 s, baseline 21.1/25.3 s). It
  wrote 726 answers, 178 MB, to OPFS from the file worker. Opening the store took 12–24 ms.
- **Caveat: the lab's baseline had no warm batch.** Its restart sent the `batch` of what the last run fetched (2 ms,
  no answers), so the lab's server doesn't seem to answer `batch`. RepoGo does, so RepoGo's baseline restart is
  better than this one, and the win there will be smaller. It needs a RepoGo load to measure.
- **Cost:** 178 MB of OPFS per project for large-next-app, in the site's web view store, and kept until node_modules
  or a lockfile changes. A package edited in place (both unchanged) isn't noticed.
- Not covered: `worker_threads` threads (`thread.js`) and `node` runs (Vite) still read NodeFS directly.

**Desktop functional check** (`node experiments/fs-store/desktop.mjs`; the demo's `next-app` over `nodefs-serve`,
served cross-origin isolated; one run per engine, a persistent profile, started twice; no baseline):
Chromium 151.0.7922.34 and WebKit 26.5 (Playwright) both open the store again on the second start (349 entries,
608 reads), answer `/` with 200 both times, and log no errors. Swift calls 404 → 98 (Chromium) and 450 → 100
(WebKit). WebKit took 353 ms to open the file again, likely waiting for the last page to let go of it. Raw numbers:
`2026-10-05_15-50-00_desktop-fs-store.json`.

## 2026-10-05 — OPFS + SharedArrayBuffer/Atomics on the iPhone Air: **the same win as on the 14 Pro**

**Commit** `13c64e3`, clean tree. **Where:** Runtime Lab on an iPhone Air (iPhone18,4, iOS 27.0), lab harness
`f3be9403`, `crossOriginIsolated: true`. Chrome and Safari skipped; they were measured at `1df6e6c` (entry below).
**Harness:** `node experiments/fs-transport/bench.mjs --phone <device-id>`, unchanged since the 14 Pro
run: one read of a 4 KB and a 1 MB file, median of 300 / 60 reads. **Conditions:** two runs back to back, each a
fresh lab case (cold, then warm), both passed; nothing else running on the phone. Raw numbers:
`2026-10-05_15-14-15_iphoneair-fs-transport.json`.

| One read (median, run 1 / run 2) | 4 KB | 1 MB |
|---|---|---|
| Synchronous XHR to NodeFS (today) | **1.48 / 1.50 ms** | **2.82 / 2.40 ms** |
| SharedArrayBuffer + Atomics → file worker → OPFS | **< 0.02 / < 0.02 ms** | **0.06 / 0.06 ms** |
| OPFS handle already open in this worker | < 0.02 / < 0.02 ms | 0.12 / 0.10 ms |
| OPFS open + read + close per call (async) | 0.14 / 0.12 ms | 0.32 / 0.26 ms |
| In memory (Map) | < 0.02 ms | < 0.02 ms |

**Findings:**
- The Air's XHR is about 25% faster than the 14 Pro's (1.49 vs 2.00 ms for 4 KB), but the Atomics path is still
  below the clock for small files and 0.06 ms for 1 MB: **over 75× faster for 4 KB, about 45× for 1 MB**.
- The p90s are tight (Atomics 4 KB ≤ 0.02 ms, 1 MB 0.14 ms; XHR 1.6 / 2.9–3.4 ms), so it isn't a lucky median.
- Two phones, two iOS versions (26.6 and 27.0) agree: the next step is still the `cached.js` prototype below.

## 2026-10-05 — large-next-app in Runtime Lab, iPhone 14 Pro and iPhone Air

**Commit** `d43f93f`, clean tree (runtime hash `fb0c8c7b…` in both reports). **Where:** Runtime Lab on an iPhone 14 Pro
(iPhone15,2, iOS 26.6) and an iPhone Air (iPhone18,4, iOS 27.0). Chrome and Safari skipped. **Case:** large-next-app's
`code` folder (Next 16.3.0, App Router, a real site with hundreds of images), staged with `lab.mjs stage --install`
(`bun install --ignore-scripts`: 382 packages, plus `@next/swc-wasm-nodejs@16.3.0`); env files left out, and it
needs none to render (0 variables). Check: the page's `<title>` contains "large-next-app".

**Conditions:** one run per phone, cold (fresh Lab process, fresh project, new browser store) then warm (reload).
The two phones ran different Lab builds: the Air's was reinstalled from this tree, after deleting the app freed the
storage an earlier failed unpack had filled; the 14 Pro's is an older install (harness `86aa99fb` vs `f3be9403`),
so `lab.mjs compare` would refuse to compare them. Thermal state 0 on the 14 Pro, 1 on the Air.

| | Next ready (`next-prepared`) | First page `GET /` | Cold total | Warm |
|---|---|---|---|---|
| iPhone 14 Pro, iOS 26.6 | 8.5 s | 18.3 s (next.js 18.0 s) | **28.8 s** | 1.3 s |
| iPhone Air, iOS 27.0 | 5.6 s | 15.4 s (next.js 15.2 s) | **22.8 s** | 1.1 s |

Most of a cold load is Next compiling the first page, not starting: that's where to look first for this site.
Earlier, the Air's old Lab install failed before Next started (it sent the runtime an outdated start message and
wasn't cross-origin isolated), and a run after that ran out of storage unpacking; both are in `.runs`, not here.
Raw numbers: `2026-10-05_08-04-36_lab-large-next-app.json`.

## 2026-10-05 — RepoGo, Next load on the iPhone Air: the baseline for the next work — **first page 13.9 s**

**Commit** runtime `0.1.24` (`56af44d`), RepoGo `ea4ba460`+wt (other sessions' uncommitted work, the streaming
fix and the socket routing). **Tested on** iPhone Air (iPhone18,4), RepoGo 2.0.0 (43) Debug; Chrome and Safari
skipped, since this is a RepoGo load. **How:** the first load of `next-test-app` (Next 16.1.7, webpack,
next-ws) after RepoGo was installed, so cold; one run, read from the dev logs (run `muuw5on3-5ctkcl`). The
browser asked for `/` before the server was up. Raw lines: `2026-10-05_06-51-18_repogo-load-5184.json`.

| Stage | Since the runtime started |
|---|---|
| Runtime page loaded | 0.24 s after the host was made |
| Compiler set up (SWC pool) | 0.88 s (0.82 s) |
| Next's module loaded | 1.32 s (0.44 s) |
| Config loaded | 1.51 s (0.19 s) |
| `next-prepared` | 4.68 s (3.17 s) |
| **Server ready** | **4.7 s** |
| **First `GET /`** | **13.9 s**: waited 5.0 s for the server, then 8.8 s (compile 8.7 s, render 71 ms) |
| Next page (`/socket-test`), first visit | 0.30 s |
| `/` again | 72 ms |

- **Blocking calls to Swift: 893, 6.6 s**, of which 280 (2.8 s) before the server was ready. Biggest: `tree` 402
  calls, 3.3 s; `pack-folder` 291 calls, 2.0 s; `pack` 65, 0.5 s; `stat` 102, 0.4 s. Swift logs about 1.4 ms per
  `pack-folder` answer; the runtime waits about 7 ms, so most of each call is the trip through WebKit.
- **File probing:** 20.5k `stat` (16.4k missing), 23.6k `lstat`, 2.5k `readdir`, 545 failed `readlink`.
- **SWC:** this load's `swc-pool` line wasn't in the logs; the large-next-app load of the same day had 668 transforms,
  2.6 s of work, 135 s of summed waiting, parallelism 0.32.

---

## 2026-10-05 — sveltekit on the runtime, Chrome and WebKit

**Commit** `60e9aef`+wt (the other session's changes above). **Engines:** Chromium 151.0.7922.34, WebKit 26.5
(Playwright). iOS not yet. `bun run bench sveltekit --runs 3 --browser all`: each run cold (fresh profile) then
warm (same profile), 3 runs per engine; nothing else of ours running, other sessions unknown.

| | Cold total | Install | Dev ready | First page | Warm total | Edit → reload |
|---|---|---|---|---|---|---|
| Chrome (median of 3) | **3.1 s** (3.1–3.7) | 1.0 s | 1.3 s | 0.5 s | 2.3 s | 0.3 s |
| WebKit (median of 3) | **3.6 s** (3.5–3.7) | 0.9 s | 1.6 s | 0.7 s | 3.2 s | 0.4 s |

WebKit's warm runs took nothing from the package cache (`packagesFromCache: 0`), as in the first benchmark, so
its warm install stays at ~0.8 s against Chrome's 0.3 s. Raw numbers: `2026-10-05_02-03-24.json`.

## 2026-10-05 — Shipped in 0.1.21: the site's port is bound before the runtime's page loads — **runtime page 3.2 → 0.08 s** ✅

**Found in RepoGo's logs**, both Next loads (04:06:37 and 04:29:45): `host-page-loaded` came **3.2 s after host
creation**, before Next started at all. The page loads from `localhost:<port>`, which RepoGo's `PortForwarder` binds
only when a preview or browser view opens (`ensureListener`). `LocalSites.warm` creates the host as soon as the
project opens, so its page failed ("Could not connect to the server") and waited out retries of 1 s, then 2 s. The
early start couldn't start until the preview opened.

**Change:** `NodeSiteHosts` takes an optional `listen` hook (`029cf69`, tag `0.1.21`). Every load of the runtime's
page waits for it and logs the wait as `lifecycle port-listening`. RepoGo passes
`PortForwarder.shared.ensureListener(on:)` (`NodeServers.swift`, pin bumped to 0.1.21). Runtime requests
(`/__repogo/node/…`) already route to the phone's runtime host, set when the local environment starts.

**Expected:** `host-page-loaded` well under 1 s instead of 3.2 s. Next starts as soon as the project opens, so the
server should be ready, or close to it, by the time the preview asks.

**Result in RepoGo** (iPhone 14 Pro, Debug build from `bun run ios-deploy:14pro`, cold app start, same project;
`2026-10-05_04-48-43_repogo-iphone-next-load-0.1.21.json`). Seconds after the project was opened; the log's
timestamps are whole seconds, so the server and page rows are approximate:

| | 0.1.19 (04:06) | 0.1.20 (04:29) | 0.1.21 (04:48) |
|---|---|---|---|
| Runtime page loaded (`host-page-loaded`) | 3.23 | 3.22 | **0.08** |
| Server ready | ~7 | ~8 | **~4** |
| First page (`GET /`) done | ~15 | ~14 | **~10** |
| "Could not connect" retries | 2 | 2 | **0** |

`lifecycle port-listening port 5179: 0.002 seconds`, so the listener bound at once and the page loaded right after.
Next now starts when the project opens, as `LocalSites.warm` intended. The page was also cross-origin isolated
(`crossOriginIsolated: true`), so SharedArrayBuffer is available to the runtime in RepoGo.

---

## 2026-10-05 — Shipped in 0.1.20: `.next` misses answered in the worker — **−1.1 s cold in the lab** ✅

**Found in RepoGo's own logs** (`localhost:3939`, the Next load on port 5179 at 04:06:37,
`2026-10-05_04-06-37_repogo-iphone-next-load.json`). Server ready in 4.3 s; first `GET /` 7.0 s. The biggest
synchronous cost was **812 `stat` calls to Swift, 788 of them failing, 3.2 s**. With RepoGo's stored package
answers, `tree` was only 45 calls (0.9 s), so the whole-tree idea matters less in the app than in the lab.

**Cause:** `cached.js` sent every path under `.next` to Swift, and Next looks for hundreds of its files before
writing them. A desktop trace of the NodeFS requests showed all 396 failing stats were under `.next`, in a project
with no `.next` on disk.

**Change** (`3fb9e41`, tag `0.1.20`): what the runtime writes under `.next` is answered by `memory.js` first, so a
`.next` path that reaches `cached.js` is either on disk or nowhere. Paths in the folders copied to disk (Next's cache
and static output, which other threads also write) and paths the startup snapshot has are still asked. Anything else
fails with ENOENT in the worker. It covers 352 of the 419 misses in the trace.

**iPhone 14 Pro, Runtime Lab, alternating runs, all passed:**

| | Cold | Server ready | Failed stats to Swift | Round trips |
|---|---|---|---|---|
| baseline | 19.42 / 20.38 s | 8.30 / 9.17 s | 396 (0.8 s) | 1,149 |
| fix | **18.64 / 18.94 s** | 7.80 / 8.33 s | **67** (0.16 s) | 792 |
| median | **19.90 → 18.79 s** | 8.73 → 8.07 s | | |

In RepoGo these calls cost ~4 ms each (788 of them), against ~2 ms in the lab, so expect a larger saving there.

**Confirmed in RepoGo** (one load each, same project, cold app start; `2026-10-05_04-29-45_repogo-iphone-next-load-0.1.20.json`):

| | 0.1.19 (04:06:37) | 0.1.20 (04:29:45) |
|---|---|---|
| Failed checks sent to Swift | 788 (812 calls, 3.2 s) | **50** (74 calls, 0.35 s) |
| Synchronous round trips to Swift | 1,215 calls, 6.7 s | **445 calls, 3.9 s** |
| First page (`GET /`) | 7.0 s | **6.0 s** |
| Server ready | 4.3 s | 4.3 s |
| Errors | none | none |

The removed checks happen while the first page compiles, which is why server-ready doesn't move. In both loads the
runtime's hidden page took **3.2 s to load** before Next started: RepoGo opens it before its local server listens,
and the retries wait 1 s, then 2 s. That's the next target.

---

## 2026-10-05 — OPFS + SharedArrayBuffer/Atomics on the iPhone: **40–100× faster per read than sync XHR** ✅

**Question:** could `readFileSync` read from OPFS synchronously, and is that faster than today's synchronous XHR to
Swift? Opening an OPFS file is async, so the realistic path is a file worker that holds the open handles while the
runtime's worker blocks on `Atomics.wait` (the `atomics` case).

**Making the web view support it.** The lab couldn't run this: its web views used
`WKWebsiteDataStore.nonPersistent()`, and WebKit gives an ephemeral store no OPFS (`UnknownError: The operation
failed for an unknown transient reason`). Its pages also weren't cross-origin isolated, so no SharedArrayBuffer.
Changes in `apps/lab`:
- Each web view gets a **persistent store, new for each run** (`WKWebsiteDataStore(forIdentifier: UUID())`). Runs
  still start cold, and earlier runs' stores are deleted in the background. RepoGo's runtime host (`NodeSiteHosts`)
  already uses the default persistent store, so this brings the lab closer to the app.
- The runtime's files are served with **COOP/COEP**, as `NodeSites.swift` serves them for RepoGo.
- A **`static` case kind**: a folder with an `index.html` and no `package.json`, served cross-origin isolated, with
  NodeFS's routes over it. Browser experiments can now run on the phone.
- Fixed along the way: the first attempt hung silently, because awaiting `WKWebsiteDataStore.remove` blocked startup
  before the lab's 600 s timeout was armed. The cleanup now runs in the background, and the timeout starts first.

**Harness:** `experiments/fs-transport` (`node experiments/fs-transport/bench.mjs --phone <device>`, or without
`--phone` for Chromium and WebKit on the Mac). One read of a 4 KB and a 1 MB file, five ways, median of 300 / 60
reads. The `xhr` case uses NodeFS's real `read` route, so Swift reads the file from disk, as `readFileSync` does today.

**iPhone 14 Pro, iOS 26.6, `crossOriginIsolated: true`.** Two runs agree; this is the second (lab status: passed,
cold and warm). Raw numbers: `2026-10-05_00-10-00_iphone14pro-fs-transport.json`.

| One read | 4 KB | 1 MB |
|---|---|---|
| Synchronous XHR to NodeFS (today) | **2.00 ms** | **3.56 ms** |
| SharedArrayBuffer + Atomics → file worker → OPFS | **< 0.02 ms** | **0.08 ms** |
| OPFS handle already open in this worker | < 0.02 ms | 0.12 ms |
| OPFS open + read + close per call (async) | 0.16 ms | 0.30 ms |
| In memory (Map) | < 0.02 ms | < 0.02 ms |

Timer resolution is 20 µs, so "< 0.02 ms" means it was below what the clock can show. Mac WebKit with a persistent
profile is similar: XHR 0.64 / 1.12 ms against Atomics 0.02 / 0.06 ms.

**Findings:**
- The Atomics path to OPFS is **about 100× faster for small files and 40× for 1 MB** than today's synchronous XHR,
  and close to reading from memory. A synchronous `readFileSync` → OPFS is practical on the iPhone.
- **It needs a persistent data store and a cross-origin isolated page.** RepoGo's runtime host already has both. Any
  web view on `.nonPersistent()` gets no OPFS at all.
- **Handles must be closed explicitly.** In the first phone run, the lab's reload of the same page stalled: the
  previous page's file worker was terminated while holding its sync handles, and each handle locks its file. The
  error was a rejection inside a worker, so the page showed nothing. Once the file worker closes its handles before
  it's terminated, the reload passes. A runtime using this must close handles on dispose and reload, and report
  OPFS errors.

**What it means for the runtime:** the Next cold start spends ~11 s on 1,149 synchronous round trips to Swift,
mostly 2–9 ms each. With node_modules' packs and tree cached in OPFS, runs after the first could answer most of
them in well under 0.1 ms each. The first run still has to get the bytes from Swift once.

**Next step:** a prototype in `cached.js`. A file worker would keep installed packages' packs in OPFS, keyed by the
lockfile, and `cached.js` would read from it through Atomics before falling back to the XHR. Measure it with the
lab's Next case as a second run in the same store.

---

## 2026-10-04 — Next.js cold start on an iPhone 14 Pro

**Device:** iPhone 14 Pro (iPhone15,2), Runtime Lab installed with `apps/lab/scripts/install.sh`.
**Project:** `~/Desktop/apps/next-phone-test-app` (Next 16.3.8, create-next-app starter, 23,549 entries in
node_modules), staged with `--dependencies` and the check `h1` = "To get started".
**Phases:** `cold` = fresh app process, no `.next`, ephemeral browser storage, until the check passes. `warm` = page
reload in the same process.

### Where the cold start goes (baseline, 20.6 s)

From the run's lifecycle logs:

| Stage | Time |
|---|---|
| Runtime made, SWC pool up (`compiler-setup`) | 1.1 s |
| Next's module loaded | 0.8 s |
| `next-prepared` (Next's own startup) | 7.2 s |
| **Server ready** | **9.1 s** |
| First `GET /` (compiles the page) | 10.3 s |
| Assets, check passes | ~1 s |

- **Synchronous round trips to Swift (NodeFS): 1,149 calls, 11.4 s in total**, more than half the cold start.
  Biggest: `tree` 347 calls, 3.0 s (one per package as it's first reached); `pack-folder` 274 calls, 2.3 s; `pack`
  52 calls, 1.6 s; `stat` 396 calls (all misses), 0.8 s. Each call costs about 2–9 ms on the phone.
- `sources` (7 calls, 2.2 s) and `readdir` (4 calls, 1.0 s) are slow per call (~250–315 ms) but are sent
  asynchronously, so they don't block the runtime thread. Worth a look on the Swift side later.
- SWC pool during the first compile: 414 transforms, **2.2 s of actual work but 45.7 s of summed round trips**
  (~110 ms per transform against ~5 ms of work), parallelism 0.38 of 4 workers. Replies wait while the runtime
  thread is busy with synchronous work. A second big target.
- The lab page reports `crossOriginIsolated: false`, unlike RepoGo's runtime page, so anything that needs
  SharedArrayBuffer can't be measured in the lab yet.

### Experiment 1: the whole node_modules tree in one call — **2.0 s faster (−10%)** ✅

**Idea:** `packages/node/src/cached.js` starts with `tree-light` (node_modules listed, not walked) and then fetches
each package's metadata with its own `tree` call the first time a lookup reaches it. That's 347 synchronous round
trips for this project. The file already has a mode (`whole`) that asks for the entire tree at once, used when a
server has no `tree-light`. The change: start with `whole = true`.

**Method:** two staged cases from the same commit, differing only in that line (`cached.js` was put back after
staging; the lab snapshots the runtime). Run alternately on the phone: baseline, variant, baseline, variant. All
four passed.

| Run | Cold | Warm | Server ready | First `GET /` | `tree` calls | Swift round trips |
|---|---|---|---|---|---|---|
| baseline #1 | 20.57 s | 0.67 s | 9.15 s | 10.30 s | 347 (3.0 s) | 1,149 (11.4 s) |
| whole tree #1 | **18.31 s** | 0.68 s | 9.05 s | 8.33 s | 1 (2.0 s) | 780 (9.5 s) |
| baseline #2 | 20.10 s | 0.68 s | 9.06 s | 10.06 s | 347 (2.9 s) | 1,149 (10.8 s) |
| whole tree #2 | **18.35 s** | 0.67 s | 9.14 s | 8.27 s | 1 (2.1 s) | 780 (9.3 s) |
| **median** | **20.34 → 18.33 s** | same | same | **10.18 → 8.30 s** | | **1,149 → 780** |

**Findings:**
- Cold start is 2.0 s faster, and the runs barely overlap: baseline 20.1–20.6 s, variant 18.3–18.4 s. Warm is
  unchanged.
- Server start doesn't move: the one `tree` call costs about 2 s up front (Swift walking 23,500 entries on the
  phone), which roughly matches what Next's startup saves. The gain is in the first page compile (−1.9 s), where
  the lazy approach kept stopping for a package's `tree`.
- 369 fewer round trips in total (the 347 `tree` calls plus 21 `list` calls and some misses).

**Caveats, before shipping it:**
- `tree-light` exists so a project with a huge node_modules (a monorepo, 100k+ entries) doesn't pay to walk all
  of it before anything runs. At about 2 s per 23,500 entries on this phone, a 200,000-entry tree would cost
  ~15 s up front, plus the memory to hold it. Lazy loading is the safer default there.
- The lab serves NodeFS without RepoGo's stored package answers (`NodeStoredPacks`). In the app, each package's
  `tree` reads a stored answer instead of walking the disk, so both sides are cheaper and the gap may be smaller.
  It needs one run in RepoGo to confirm.

**Status:** not shipped; `cached.js` is unchanged. Options, in order of preference:
1. Make the whole-tree walk cheap in Swift (stored answers for node_modules, as the app already keeps per
   package), then use it whenever node_modules is under some size, with `tree-light` above it.
2. Have `tree-light` report node_modules' entry count, and let `cached.js` pick whole or lazy from it.
3. Keep lazy loading, but prefetch the tree of a package's dependencies asynchronously when the package loads.

### Experiment 2: OPFS + SharedArrayBuffer/Atomics vs synchronous XHR — **done 2026-10-05, see the entry above** ✅

**Question:** could `readFileSync` read from OPFS synchronously, and would that beat today's synchronous XHR to
Swift (2–9 ms per call on the phone)? Opening an OPFS file is async, so the realistic path is a file worker that
holds the handles while the runtime worker blocks on `Atomics.wait` (the `atomics` case).

**Harness:** `experiments/fs-transport/` (`bench.mjs`, `worker.js`, `file-worker.js`). It times one 4 KB and one
1 MB read five ways: in memory, synchronous XHR, an OPFS handle kept open, OPFS open+read+close per call, and the
Atomics file-worker round trip. Run with `node experiments/fs-transport/bench.mjs`.

**Findings so far:**
- Chromium completed every case. The numbers weren't captured before the run was stopped, so none are recorded.
- **WebKit refuses OPFS in an ephemeral profile** (`UnknownError: The operation failed for an unknown transient
  reason`). Playwright's WebKit profiles are ephemeral, and so is the lab's browser storage. Any OPFS idea needs
  a persistent `WKWebsiteDataStore`. The harness now runs each engine with a persistent and an ephemeral profile,
  and reports OPFS as refused instead of crashing.
- It can't run on the phone in the lab yet: the lab page isn't cross-origin isolated (no SharedArrayBuffer), and
  its storage is ephemeral (no OPFS).

**Why it's still worth finishing:** the cold-start trace shows 11 s of synchronous round trips. If an OPFS read
through Atomics costs a fraction of a millisecond, keeping installed packages' packs in OPFS would let runs after
the first skip most of them. It wouldn't help the very first cold run, which still has to get the bytes from
Swift once.

**Resolved 2026-10-05:** the lab now has a persistent store per run and serves COOP/COEP; the phone results are in
the entry above.

### Side findings

- **Runtime Lab staging was broken** (`Could not resolve "../../runtime/src/commands.ts"`): the runtime now imports
  the SDK's command code, and `snapshotRuntime` in `apps/lab/scripts/lab.mjs` didn't copy it. Fixed: the snapshot
  copies `packages/runtime/src` alongside the runtime, as `packages/` lays them out.

---

## 2026-10-04 — Every demo app, desktop Chromium and WebKit (`bun run bench --browser all`)

Results: `2026-10-04_22-57-46.json`. Each app is installed in the browser, its `dev` script run, the first page
loaded, then an edit made and the frame reloaded. Cold uses a fresh profile; warm uses the same profile.

| App | Chromium cold | Chromium warm | WebKit cold | WebKit warm |
|---|---|---|---|---|
| next-app | 7.1 s | 5.8 s | 10.1 s | 9.3 s |
| tanstack-router | 5.1 s | 2.8 s | 5.9 s | 7.6 s |
| react-router | 4.6 s | 2.3 s | 4.7 s | 4.1 s |
| tailwind / react-counter / vue / svelte | 2.5–3.2 s | 1.3–1.7 s | 2.7–4.0 s | 2.6–4.4 s |
| express / hono | ~1 s | 0.3 s | 0.7–1.4 s | 0.4–0.8 s |

**Findings:**
- **svelte and svelte-5 fail in WebKit:** esbuild's WebAssembly build crashes during Vite's dependency scan and
  `npm run dev` exits 1. Chromium runs both. A real runtime bug, not yet investigated.
- **WebKit warm runs get nothing from the package cache** (`packagesFromCache: 0` every time), so installs download
  everything again and some warm runs are slower than cold. Chromium's warm installs take ~0.3 s. Likely the same
  cause as the OPFS refusal above: Playwright's WebKit profiles are ephemeral. It needs checking in a persistent
  WKWebView, since on the phone it would be the biggest repeat-run win.

---

## Ideas not yet tried, ranked by what the traces show

1. **SWC round-trip latency** (45.7 s summed for 2.2 s of work in the first compile): replies wait on the busy
   runtime thread. Worth measuring whether answering through SharedArrayBuffer (in a cross-origin isolated page)
   or batching transforms cuts the first compile.
2. **Fewer synchronous pack round trips** (`pack-folder` 274 calls, 2.3 s; `pack` 52 calls, 1.6 s): larger packs,
   or prefetching a package's pack asynchronously when its tree loads.
3. **Persistent caches across sessions** (OPFS or Swift-side): only after a persistent data store is confirmed.
4. **WebKit package cache**: confirm whether it works in a persistent WKWebView.
5. From the browser-API list, not worth it yet for this runtime: JSPI (the runtime is JS, not WASM),
   WebTransport (the phone talks to Swift over loopback), WebGPU, Service Worker static routing, Web Locks.


## 2026-10-05T20:22:06.458Z — Runtime API microbenchmarks

Commit `64a816b+wt`. Build SHA-256: `f41f317befacbf6d1cfb12927575f4e37fc14500dc9f0149c55ec977cd2c4479` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. iOS skipped: real-device validation pending. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

5 samples per case, target 20 ms per batch, 78 cases; 0 errors. Filter: "". Notes: Harness validation on the current shipped runtime; other desktop activity uncontrolled. No optimization comparison.

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-22-06_runtime-apis.json](2026-10-05_20-22-06_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:24:10.937Z — Runtime API microbenchmarks

Commit `fd00bc0+wt`. Build SHA-256: `7aa05f381ce0e94f79127971e8e622683c5c6cc68a8e7a987ce8d0bf43a22bc3` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. iOS skipped: real-device validation pending. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

5 samples per case, target 20 ms per batch after at least 100 ms warm-up, 78 cases; 0 errors. Filter: "". Notes: Final harness validation with minimum 100 ms warm-up. Shipped artifact unchanged; background activity uncontrolled; not an A/B optimization experiment.

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-24-10_runtime-apis.json](2026-10-05_20-24-10_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:37:57.886Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `7aa05f381ce0e94f79127971e8e622683c5c6cc68a8e7a987ce8d0bf43a22bc3` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. iOS skipped: real-device validation pending. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 78 cases; 0 errors. Filter: "". Notes: Shipped 0.1.32 (fd00bc0) runtime; laptop otherwise idle; scan to find what's slow

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-37-57_runtime-apis.json](2026-10-05_20-37-57_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:43:03.874Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `7aa05f381ce0e94f79127971e8e622683c5c6cc68a8e7a987ce8d0bf43a22bc3` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll A/B: now32 (0.1.32 fd00bc0), run 1; laptop otherwise idle

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-43-03_runtime-apis.json](2026-10-05_20-43-03_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:43:26.303Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `a971b3c400fa99ea9b7fd89d44abe3c112fae363f6fac62f17a89986c5482b24` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll A/B: buf (fd00bc0 + buffer.js equals/copy/subarray/wrappers, uncommitted), run 1; laptop otherwise idle

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-43-26_runtime-apis.json](2026-10-05_20-43-26_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:43:47.318Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `7aa05f381ce0e94f79127971e8e622683c5c6cc68a8e7a987ce8d0bf43a22bc3` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll A/B: now32 (0.1.32 fd00bc0), run 2; laptop otherwise idle

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-43-47_runtime-apis.json](2026-10-05_20-43-47_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:44:08.124Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `a971b3c400fa99ea9b7fd89d44abe3c112fae363f6fac62f17a89986c5482b24` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll A/B: buf (fd00bc0 + buffer.js equals/copy/subarray/wrappers, uncommitted), run 2; laptop otherwise idle

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-44-08_runtime-apis.json](2026-10-05_20-44-08_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:45:27.503Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `7aa05f381ce0e94f79127971e8e622683c5c6cc68a8e7a987ce8d0bf43a22bc3` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll A/B (clean): base 0.1.32 fd00bc0, run 1; laptop otherwise idle

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-45-27_runtime-apis.json](2026-10-05_20-45-27_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:45:48.003Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `ccacc2346bb3b9eaa8c93c5322a14eefaeec2661c3fd88ea793f8915c8c67eb4` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll A/B (clean): change: e2f3594 + only buffer.js (equals/copy/subarray/wrappers), built in a clean worktree, run 1; laptop otherwise idle

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-45-48_runtime-apis.json](2026-10-05_20-45-48_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:46:08.683Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `7aa05f381ce0e94f79127971e8e622683c5c6cc68a8e7a987ce8d0bf43a22bc3` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll A/B (clean): base 0.1.32 fd00bc0, run 2; laptop otherwise idle

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-46-08_runtime-apis.json](2026-10-05_20-46-08_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:46:29.456Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `ccacc2346bb3b9eaa8c93c5322a14eefaeec2661c3fd88ea793f8915c8c67eb4` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll A/B (clean): change: e2f3594 + only buffer.js (equals/copy/subarray/wrappers), built in a clean worktree, run 2; laptop otherwise idle

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-46-29_runtime-apis.json](2026-10-05_20-46-29_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:47:05.005Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `ccacc2346bb3b9eaa8c93c5322a14eefaeec2661c3fd88ea793f8915c8c67eb4` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 1 cases; 0 errors. Filter: "readUInt32LE". Notes: fast-properties check: bufclean run 1

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-47-05_runtime-apis.json](2026-10-05_20-47-05_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:47:06.814Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `3364e4ef7dcf94083dcf97aa31fd98f5b2b800b6ddb5e66272a4e910d6480b83` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 1 cases; 0 errors. Filter: "readUInt32LE". Notes: fast-properties check: bufclean2 run 1

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-47-06_runtime-apis.json](2026-10-05_20-47-06_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:47:08.321Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `ccacc2346bb3b9eaa8c93c5322a14eefaeec2661c3fd88ea793f8915c8c67eb4` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 1 cases; 0 errors. Filter: "readUInt32LE". Notes: fast-properties check: bufclean run 2

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-47-08_runtime-apis.json](2026-10-05_20-47-08_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:47:09.884Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `3364e4ef7dcf94083dcf97aa31fd98f5b2b800b6ddb5e66272a4e910d6480b83` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 1 cases; 0 errors. Filter: "readUInt32LE". Notes: fast-properties check: bufclean2 run 2

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-47-09_runtime-apis.json](2026-10-05_20-47-09_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:47:33.497Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `7aa05f381ce0e94f79127971e8e622683c5c6cc68a8e7a987ce8d0bf43a22bc3` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll A/B (clean, one Buffer shape): base 0.1.32 fd00bc0, run 1

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-47-33_runtime-apis.json](2026-10-05_20-47-33_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:47:54.104Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `1006c56ab301d82f37fd15001cd426539fb10d63fe8dfb3abf85ca069c507c70` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll A/B (clean, one Buffer shape): change: e2f3594 + only buffer.js, clean worktree, run 1

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-47-54_runtime-apis.json](2026-10-05_20-47-54_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:48:15.063Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `7aa05f381ce0e94f79127971e8e622683c5c6cc68a8e7a987ce8d0bf43a22bc3` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll A/B (clean, one Buffer shape): base 0.1.32 fd00bc0, run 2

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-48-15_runtime-apis.json](2026-10-05_20-48-15_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:48:35.855Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `1006c56ab301d82f37fd15001cd426539fb10d63fe8dfb3abf85ca069c507c70` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll A/B (clean, one Buffer shape): change: e2f3594 + only buffer.js, clean worktree, run 2

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-48-35_runtime-apis.json](2026-10-05_20-48-35_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:47:46.606Z — Isolated Rust/Wasm compression experiment

Commit `e2f3594+wt`; chromium 151.0.7922.34, webkit 26.5; Apple M3 Pro, darwin 25.6.0. iOS skipped: Not run: desktop-only isolated experiment; no deployment or changes to the active Runtime Lab/RepoGo apps.

Runtime bundle snapshotted without rebuilding or edits. Level 6. Actual runtime zlib API baseline. Rust includes input allocation/copy, output copy, frees and runtime Buffer wrapping. 4 alternating rounds per case in one browser context; 3 samples per round. Calibration and warm-up excluded. Text is repetitive synthetic JS, random is deterministic xorshift bytes; not a real app workload. Other sessions active; background load uncontrolled.

Raw samples, sample and round-median ranges, correctness checks, compression sizes, startup observations, compiler/dependencies, artifact hashes and dirty paths: [2026-10-05_20-47-46_wasm-zlib.json](2026-10-05_20-47-46_wasm-zlib.json). No production runtime changes or release.


## 2026-10-05T20:49:37.464Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `a971b3c400fa99ea9b7fd89d44abe3c112fae363f6fac62f17a89986c5482b24` (shipped artifact, not rebuilt automatically).

ios-cold iOS 26.6, ios-warm iOS 26.6. node: Not run with --phone. chromium: Not run with --phone. webkit: Not run with --phone (desktop). iPhone, Runtime Lab: WKWebView, cross-origin isolated static page, the suite run on load (cold), then again after a reload (warm); warm calibrated batches; fs uses fake NodeFS. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 7 cases; 0 errors. Filter: "path.". Notes: Validation of the --phone path on the iPhone 14 Pro; not a measurement to keep

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-49-37_runtime-apis.json](2026-10-05_20-49-37_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:49:49.331Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `7aa05f381ce0e94f79127971e8e622683c5c6cc68a8e7a987ce8d0bf43a22bc3` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll, the committed artifact: base 0.1.32 fd00bc0

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-49-49_runtime-apis.json](2026-10-05_20-49-49_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:50:11.325Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `8909c9c62cc886be04fa88ea2e2b70119e3a65815dbaa5fbb696be45e620a017` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer hand-roll, the committed artifact: change: e2f3594 + buffer.js, built in a clean worktree with real node_modules (the file committed)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-50-11_runtime-apis.json](2026-10-05_20-50-11_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:49:50.662Z — Runtime API microbenchmarks

Commit `e2f3594+wt`. Build SHA-256: `a971b3c400fa99ea9b7fd89d44abe3c112fae363f6fac62f17a89986c5482b24` (shipped artifact, not rebuilt automatically).

ios-cold iOS 26.6, ios-warm iOS 26.6. node: Not run with --phone. chromium: Not run with --phone. webkit: Not run with --phone (desktop). iPhone, Runtime Lab: WKWebView, cross-origin isolated static page, the suite run on load (cold), then again after a reload (warm); warm calibrated batches; fs uses fake NodeFS. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 78 cases; 0 errors. Filter: "". Notes: First full run on the iPhone 14 Pro in Runtime Lab (bench:apis --phone); background load on the phone uncontrolled

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-05_20-49-50_runtime-apis.json](2026-10-05_20-49-50_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-05T20:50:10.613Z — Isolated Rust/Wasm compression experiment

Commit `e2f3594+wt`; chromium 151.0.7922.34, webkit 26.5; Apple M3 Pro, darwin 25.6.0. iOS skipped: Not run: desktop-only isolated experiment; no deployment or changes to the active Runtime Lab/RepoGo apps.

Runtime bundle snapshotted without rebuilding or edits. Level 6. Actual runtime zlib API baseline. Rust includes input allocation/copy, output copy, frees and runtime Buffer wrapping. 4 alternating rounds per case in one browser context; 3 samples per round. Calibration and warm-up excluded. Text is repetitive synthetic JS, random is deterministic xorshift bytes; runtime-js is the actual bundle prefix at each size. These are not app-level workloads. Other sessions active; background load uncontrolled.

Raw samples, sample and round-median ranges, correctness checks, compression sizes, startup observations, compiler/dependencies, artifact hashes and dirty paths: [2026-10-05_20-50-10_wasm-zlib.json](2026-10-05_20-50-10_wasm-zlib.json). No production runtime changes or release.

**Analysis of both compression scans:** The actual-JavaScript fixture changes the backend choice. With copying included, zlib-rs gzip of 1 MB JavaScript was 35.37 → 13.30 ms in Chromium and 23.84 → 12.21 ms in WebKit (2.66× / 1.95×), with compressed size 210,079 → 210,781 bytes (+0.33%). Miniz was roughly tied on that gzip case in WebKit and slightly slower on JavaScript deflate; both Rust backends regressed on some raw inflate cases. The initial repetitive-text advantage does not establish real-project performance. Both native correctness tests and all 243 cross-decodes per browser in the final run passed. Full medians, round-median ranges, payload/startup observations and limitations: [experiment results](../experiments/wasm-zlib/RESULTS.md). Recommendation: profile real synchronous zlib use, then validate zlib-rs on iPhone before any production integration.


## 2026-10-05T20:58:02.816Z — Isolated Rust/Wasm SHA-256 experiment

Commit `29aa275+wt`; chromium 151.0.7922.34, webkit 26.5; Apple M3 Pro, darwin 25.6.0. iOS skipped: Not run: desktop-only isolated experiment; no deployment or changes to the active Runtime Lab/RepoGo apps.

Runtime bundle snapshotted without rebuilding or edits. Actual runtime createHash SHA-256 baseline. Rust includes state allocation, each update allocation/copy/free, digest output copy and identical runtime Buffer/string encoding. 4 alternating rounds per case in one context, 5 samples per round; calibration and 100 ms warm-up excluded. Byte buffers, actual JavaScript, UTF-8 and incremental updates. Native Node digest oracle checked before timing. Other sessions active; background load uncontrolled.

Raw samples, sample and round-median ranges, Node-oracle correctness checks, startup observations, compiler/dependencies, artifact hashes and dirty paths: [2026-10-05_20-58-02_wasm-sha256.json](2026-10-05_20-58-02_wasm-sha256.json). No production runtime changes or release.

**SHA-256 analysis:** 64 KB byte-buffer → hex took 294.71 → 146.39 µs in Chromium and 310.78 → 225.62 µs in WebKit, including copies and allocations (2.01× / 1.38×). All 19 case medians improved; the many-small-updates case improved only 1.32× / 1.11×. Actual 1 MB JavaScript improved 2.02× / 1.42×. Wasm payload: 19,273 bytes raw, 7,221 gzip. All three native tests and 38 Node-oracle checks per browser passed. Per-case medians, round-median ranges, startup observations and limits: [SHA-256 experiment results](../experiments/wasm-sha256/RESULTS.md). No phone/app-level speedup claim or production integration.


## 2026-10-05T21:09:21.786Z — Isolated Rust/Wasm SHA-256 experiment

Commit `29aa275+wt`; chromium 151.0.7922.34, webkit 26.5; Apple M3 Pro, darwin 25.6.0. iOS skipped: Not run: desktop-only isolated experiment; no deployment or changes to the active Runtime Lab/RepoGo apps.

Runtime bundle snapshotted without rebuilding or edits. Actual runtime createHash SHA-256 baseline. Rust includes state allocation, each update allocation/copy/free, digest output copy and identical runtime Buffer/string encoding. 4 alternating rounds per case in one context, 5 samples per round; calibration and 100 ms warm-up excluded. Byte buffers, actual JavaScript, UTF-8 and incremental updates. Native Node digest oracle checked before timing. Other sessions active; background load uncontrolled.

Raw samples, sample and round-median ranges, Node-oracle correctness checks, startup observations, compiler/dependencies, artifact hashes and dirty paths: [2026-10-05_21-09-21_wasm-sha256.json](2026-10-05_21-09-21_wasm-sha256.json). No production runtime changes or release.


## 2026-10-05T21:22:04.008Z — Isolated Rust/Wasm Buffer experiment

Commit `29aa275+wt`; chromium 151.0.7922.34, webkit 26.5; Apple M3 Pro, darwin 25.6.0. iOS skipped: Not run: desktop-only isolated experiment; no deployment or changes to the active Runtime Lab/RepoGo apps.

Frozen runtime Buffer baseline; JS alternatives; Rust SIMD with full allocation/input-copy/free; and Rust with inputs preloaded outside timing, labelled resident (not drop-in performance). 80 cases: validation, equality, compare, forward/reverse byte-pattern search; sizes 64 B to 1 MB; early/late failures, hits/misses, unaligned views and repeated prefixes. 4 alternating rounds per case, 3 samples per round; 10 ms target and 50 ms warm-up. Node oracle checks all four implementations. Other sessions active; background load uncontrolled. No app integration.

Raw samples, sample and round-median ranges, Node-oracle correctness checks, startup observations, compiler/dependencies, artifact hashes and dirty paths: [2026-10-05_21-22-04_wasm-buffer.json](2026-10-05_21-22-04_wasm-buffer.json). No production runtime changes or release.

**Buffer analysis:** With full copying included, 64 KB valid multibyte UTF-8 improved 37.55 → 7.49 µs in Chromium and 72.45 → 7.16 µs in WebKit (5.02× / 10.12×). ASCII also improves strongly, but the JS candidate captures much of the gain. Equal aligned buffers gain only 1.22× / 1.14×; first-byte mismatches regress heavily. Native-first-byte JS search beats Rust in several ordinary/reverse cases; Rust memmem excels at the deliberately adversarial repeated-prefix miss. Later WebKit search timings have substantial spread: not an app-level result. All 80 cases and 320 oracle checks per browser plus three native test groups passed. Full median/range tables, resident-versus-copy distinction and recommendation: [Buffer experiment results](../experiments/wasm-buffer/RESULTS.md). No production port or phone deployment.


## 2026-10-05T21:56:56.832Z — Isolated Rust/Wasm package filesystem

Commit `29aa275+wt`; chromium 151.0.7922.34, webkit 26.5; Apple M3 Pro, darwin 25.6.0. iOS skipped: Not run: isolated desktop experiment, no deployment to RepoGo or Runtime Lab.

Worker benchmark. Same packed input and owned filesystem bytes for Rust and JS. Rust includes UTF-8 path encoding, ABI calls, output copies/decoding, allocation and module instantiation in population workloads. Wasm compilation reported separately; bytes already fetched. Actual native-Node Next server module read sequence; NOT a full next dev startup or page compile. Metadata and mixed workloads synthetic. Runtime reference is the real shipped files() + fs API, with richer semantics than the two minimal read-only experiments. Six alternating forward/reverse rounds, three samples each, 50ms warmup, 10ms target; report median/range of round medians. Other sessions active, background load uncontrolled.

Fixture: Next 16.3.8, 315 files, 1911806 content bytes, 315 reads. Actual JS-visible readFileSync sequence from require(next) and require(next/dist/server/next-server) in native Node. Excludes internal Node resolver probes, next dev preparation, compilation and serving. Other workloads are explicitly synthetic.

| Engine | Workload | JS median [min–max] ms | Rust median [min–max] ms | Runtime median [min–max] ms |
|---|---|---|---|---|
| chromium | populate-only | 0.388 [0.359–0.450] | 0.444 [0.419–0.469] | 1.338 [1.175–1.463] |
| chromium | initial-populate-and-next-read-sequence | 0.834 [0.813–0.850] | 1.047 [0.969–1.081] | 2.037 [1.975–2.750] |
| chromium | next-read-sequence-resident | 0.420 [0.419–0.425] | 0.550 [0.541–0.559] | 0.822 [0.756–0.875] |
| chromium | stat-hits-all-files | 0.059 [0.059–0.060] | 0.169 [0.167–0.172] | 0.145 [0.144–0.147] |
| chromium | stat-misses-all-files | 0.073 [0.073–0.075] | 0.154 [0.150–0.158] | 0.447 [0.438–0.456] |
| chromium | read-bytes-all-files | 0.313 [0.306–0.356] | 0.430 [0.412–0.444] | 0.377 [0.362–0.397] |
| chromium | readdir-all-directories | 0.017 [0.017–0.017] | 0.062 [0.062–0.064] | 1.463 [1.413–1.625] |
| chromium | synthetic-resolve-and-read | 0.556 [0.553–0.581] | 0.869 [0.863–0.894] | 1.438 [1.412–1.463] |

chromium: 4401 correctness checks; initial observed Wasm compile 4.400 ms (one observation; browser compilation cache uncontrolled).

| Engine | Workload | JS median [min–max] ms | Rust median [min–max] ms | Runtime median [min–max] ms |
|---|---|---|---|---|
| webkit | populate-only | 0.250 [0.250–0.313] | 1.500 [1.500–1.625] | 0.813 [0.750–0.875] |
| webkit | initial-populate-and-next-read-sequence | 1.125 [1.000–1.125] | 2.625 [2.500–2.875] | 1.875 [1.875–1.875] |
| webkit | next-read-sequence-resident | 0.688 [0.688–0.750] | 0.813 [0.813–0.875] | 1.000 [0.938–1.000] |
| webkit | stat-hits-all-files | 0.018 [0.018–0.018] | 0.102 [0.102–0.102] | 0.094 [0.094–0.102] |
| webkit | stat-misses-all-files | 0.029 [0.025–0.031] | 0.102 [0.094–0.102] | 0.281 [0.281–0.313] |
| webkit | read-bytes-all-files | 0.125 [0.125–0.133] | 0.219 [0.219–0.234] | 0.281 [0.250–0.281] |
| webkit | readdir-all-directories | 0.006 [0.006–0.008] | 0.070 [0.070–0.078] | 1.500 [1.250–1.500] |
| webkit | synthetic-resolve-and-read | 0.750 [0.750–0.813] | 1.000 [1.000–1.000] | 1.500 [1.375–1.500] |

webkit: 4401 correctness checks; initial observed Wasm compile 0.000 ms (one observation; browser compilation cache uncontrolled).


Raw samples, engine versions, fixture read sequence, artifact hashes and dirty paths: [2026-10-05_21-56-56_wasm-fs.json](2026-10-05_21-56-56_wasm-fs.json). No production integration, shipping, or release.


## 2026-10-05T21:57:55.225Z — Isolated Rust/Wasm package filesystem

Commit `29aa275+wt`; chromium 151.0.7922.34, webkit 26.5; Apple M3 Pro, darwin 25.6.0. iOS skipped: Not run: isolated desktop experiment, no deployment to RepoGo or Runtime Lab.

Worker benchmark. Same packed input and owned filesystem bytes for Rust and JS. Rust includes UTF-8 path encoding, ABI calls, output copies/decoding, allocation and module instantiation in population workloads. Wasm compilation reported separately; bytes already fetched. Actual native-Node Next server module read sequence; NOT a full next dev startup or page compile. Metadata and mixed workloads synthetic. Runtime reference is the real shipped files() + fs API, with richer semantics than the two minimal read-only experiments. Six alternating forward/reverse rounds, three samples each, 50ms warmup, 10ms target; report median/range of round medians. Other sessions active, background load uncontrolled.

Fixture: Next 16.3.8, 315 files, 1911806 content bytes, 315 reads. Actual JS-visible readFileSync sequence from require(next) and require(next/dist/server/next-server) in native Node. Excludes internal Node resolver probes, next dev preparation, compilation and serving. Other workloads are explicitly synthetic.

| Engine | Workload | JS median [min–max] ms | Rust median [min–max] ms | Runtime median [min–max] ms |
|---|---|---|---|---|
| chromium | populate-only | 0.417 [0.353–0.466] | 0.434 [0.422–0.469] | 1.294 [1.163–1.537] |
| chromium | initial-populate-and-next-read-sequence | 0.831 [0.794–0.900] | 1.044 [0.969–1.125] | 2.206 [2.025–2.450] |
| chromium | next-read-sequence-resident | 0.422 [0.419–0.441] | 0.547 [0.544–0.559] | 0.788 [0.738–0.862] |
| chromium | stat-hits-all-files | 0.059 [0.059–0.061] | 0.173 [0.172–0.175] | 0.145 [0.144–0.148] |
| chromium | stat-misses-all-files | 0.073 [0.073–0.088] | 0.152 [0.150–0.155] | 0.438 [0.431–0.438] |
| chromium | read-bytes-all-files | 0.305 [0.294–0.369] | 0.416 [0.406–0.438] | 0.366 [0.347–0.400] |
| chromium | readdir-all-directories | 0.017 [0.017–0.017] | 0.063 [0.062–0.064] | 1.419 [1.400–1.500] |
| chromium | synthetic-resolve-and-read | 0.555 [0.553–0.594] | 0.881 [0.869–0.900] | 1.450 [1.425–1.513] |

chromium: 4401 correctness checks; initial observed Wasm compile 3.900 ms (one observation; browser compilation cache uncontrolled).

Fresh-worker totals (six runs, alternating order, no workload warmup; Rust includes compile/instantiate/populate/read, JS includes populate/read; all exclude network and JS module evaluation; browser Wasm compilation cache uncontrolled):

- js: median 1.450 ms, range 1.100–1.700 ms.
- rust: median 2.250 ms, range 2.100–2.400 ms.
- runtime: median 5.000 ms, range 4.600–5.400 ms.

| Engine | Workload | JS median [min–max] ms | Rust median [min–max] ms | Runtime median [min–max] ms |
|---|---|---|---|---|
| webkit | populate-only | 0.250 [0.250–0.313] | 1.531 [1.438–1.563] | 0.781 [0.750–0.813] |
| webkit | initial-populate-and-next-read-sequence | 1.031 [1.000–1.063] | 2.500 [2.500–2.750] | 1.750 [1.750–1.875] |
| webkit | next-read-sequence-resident | 0.688 [0.688–0.750] | 0.813 [0.813–0.813] | 0.969 [0.938–1.000] |
| webkit | stat-hits-all-files | 0.018 [0.018–0.018] | 0.102 [0.102–0.102] | 0.094 [0.094–0.102] |
| webkit | stat-misses-all-files | 0.029 [0.025–0.031] | 0.102 [0.094–0.102] | 0.313 [0.281–0.313] |
| webkit | read-bytes-all-files | 0.133 [0.125–0.133] | 0.234 [0.203–0.250] | 0.281 [0.250–0.313] |
| webkit | readdir-all-directories | 0.006 [0.006–0.008] | 0.070 [0.070–0.070] | 1.250 [1.250–1.500] |
| webkit | synthetic-resolve-and-read | 0.750 [0.750–0.750] | 1.000 [1.000–1.000] | 1.438 [1.375–1.500] |

webkit: 4401 correctness checks; initial observed Wasm compile 0.000 ms (one observation; browser compilation cache uncontrolled).

Fresh-worker totals (six runs, alternating order, no workload warmup; Rust includes compile/instantiate/populate/read, JS includes populate/read; all exclude network and JS module evaluation; browser Wasm compilation cache uncontrolled):

- js: median 1.500 ms, range 1.000–2.000 ms.
- rust: median 2.000 ms, range 2.000–3.000 ms.
- runtime: median 6.000 ms, range 5.000–6.000 ms.


Raw samples, engine versions, fixture read sequence, artifact hashes and dirty paths: [2026-10-05_21-57-55_wasm-fs.json](2026-10-05_21-57-55_wasm-fs.json). No production integration, shipping, or release.

Interpretation of the filesystem experiment: [experiments/wasm-fs/RESULTS.md](../experiments/wasm-fs/RESULTS.md). Equivalent JS won every tested workload; the Rust version remains isolated. These CPU-only numbers do not measure a full Next dev initial load.


## 2026-10-05T22:07:35.849Z — Direct OPFS reads versus production worker bridge

Commit `29aa275+wt`; chromium 151.0.7922.34, webkit 26.5. Apple M3 Pro, darwin 25.6.0.

Production store.js and store-worker.js frozen without edits; injected worker factory redirects only the filename to a dedicated benchmark file. Direct implementation uses the same file format, key index and persisted payload, opened serially to respect exclusive handles. Both return fresh owned bytes; direct allocates destination and reads into it, bridge reads into SAB then copies. Six alternating A/B rounds, three samples per size per round, 20ms target, >=50ms warmup. Initialization and first reads recorded separately. Includes path-key lookup and returned status/body; no Node fs wrapper. Seeded/flushed 48 records (16 each of 4KiB,64KiB,1MiB), OS caches not cleared; repeated reads are warm, not cold disk. Background system load uncontrolled. No actual Next launch or production integration.

Skipped/separate engines: {"ios":"Run separately with --phone; see companion report if available"}.

### chromium

| Bytes/read | Bridge median [range] µs | Direct median [range] µs | Speedup |
|---|---|---|---|
| 4096 | 10.32 [10.07–10.93] | 1.57 [1.45–1.76] | 6.58× |
| 65536 | 16.53 [15.75–18.19] | 7.27 [7.08–7.54] | 2.27× |
| 1048576 | 155.20 [153.38–165.74] | 124.78 [119.06–141.99] | 1.24× |

bridge open/index initialization: median 4.54 ms, range 3.77–5.42 ms.

direct open/index initialization: median 1.69 ms, range 0.81–4.03 ms.

1164 correctness checks. Seeded/flushed before tests; OS cache not cleared. Warm measurements after verification and warmup. First reads are after handle open, not guaranteed cold-disk reads.

### webkit

| Bytes/read | Bridge median [range] µs | Direct median [range] µs | Speedup |
|---|---|---|---|
| 4096 | 10.53 [8.77–11.80] | 0.99 [0.97–1.06] | 10.59× |
| 65536 | 13.90 [13.64–14.66] | 4.94 [4.71–5.16] | 2.81× |
| 1048576 | 76.74 [74.37–87.50] | 92.85 [89.77–95.94] | 0.83× |

bridge open/index initialization: median 4.47 ms, range 4.12–7.28 ms.

direct open/index initialization: median 0.82 ms, range 0.72–2.48 ms.

1164 correctness checks. Seeded/flushed before tests; OS cache not cleared. Warm measurements after verification and warmup. First reads are after handle open, not guaranteed cold-disk reads.

Raw samples, initialization/first reads, code hashes, commit and dirty paths: [2026-10-05_22-07-35_opfs-direct.json](2026-10-05_22-07-35_opfs-direct.json). No production modifications or deployment.


## 2026-10-05T22:08:24.966Z — Direct OPFS reads versus production worker bridge

Commit `29aa275+wt`; ios-cold iOS 26.6 WKWebView, ios-warm iOS 26.6 WKWebView. Runtime Lab on device <device-id>.

Production store.js and store-worker.js frozen without edits; injected worker factory redirects only the filename to a dedicated benchmark file. Direct implementation uses the same file format, key index and persisted payload, opened serially to respect exclusive handles. Both return fresh owned bytes; direct allocates destination and reads into it, bridge reads into SAB then copies. Six alternating A/B rounds, three samples per size per round, 20ms target, >=50ms warmup. Initialization and first reads recorded separately. Includes path-key lookup and returned status/body; no Node fs wrapper. Seeded/flushed 48 records (16 each of 4KiB,64KiB,1MiB), OS caches not cleared; repeated reads are warm, not cold disk. Background system load uncontrolled. No actual Next launch or production integration.

Skipped/separate engines: {"chromium":"Desktop run separately","webkit":"Desktop run separately"}.

### ios-cold

| Bytes/read | Bridge median [range] µs | Direct median [range] µs | Speedup |
|---|---|---|---|
| 4096 | 10.27 [10.16–10.42] | 1.29 [1.26–1.31] | 7.97× |
| 65536 | 13.32 [13.03–14.04] | 7.98 [7.50–8.14] | 1.67× |
| 1048576 | 91.60 [85.78–105.78] | 135.55 [124.06–137.89] | 0.68× |

bridge open/index initialization: median 6.23 ms, range 5.88–29.50 ms.

direct open/index initialization: median 1.04 ms, range 0.88–1.88 ms.

1164 correctness checks. Seeded/flushed before tests; OS cache not cleared. Warm measurements after verification and warmup. First reads are after handle open, not guaranteed cold-disk reads.

### ios-warm

| Bytes/read | Bridge median [range] µs | Direct median [range] µs | Speedup |
|---|---|---|---|
| 4096 | 10.32 [10.17–10.47] | 1.28 [1.20–1.31] | 8.05× |
| 65536 | 13.51 [13.36–13.61] | 7.94 [7.08–8.02] | 1.70× |
| 1048576 | 87.46 [84.77–90.47] | 135.16 [117.81–136.72] | 0.65× |

bridge open/index initialization: median 6.52 ms, range 5.60–6.66 ms.

direct open/index initialization: median 1.10 ms, range 0.82–1.58 ms.

1164 correctness checks. Seeded/flushed before tests; OS cache not cleared. Warm measurements after verification and warmup. First reads are after handle open, not guaranteed cold-disk reads.

Raw samples, initialization/first reads, code hashes, commit and dirty paths: [2026-10-05_22-08-24_opfs-direct-ios.json](2026-10-05_22-08-24_opfs-direct-ios.json). No production modifications or deployment.

OPFS direct-read interpretation: [experiments/opfs-direct/RESULTS.md](../experiments/opfs-direct/RESULTS.md). The real-device runs used an iPhone 14 Pro, iOS 26.6 WKWebView in Runtime Lab; both phases thermal state 0. Small reads improve, large reads regress on the phone; no Next startup speedup is established.


## 2026-10-05T22:16:20.398Z — Worker communication round trips

Commit `29aa275+wt`; chromium 151.0.7922.34, webkit 26.5. Apple M3 Pro, darwin 25.6.0.

Binary round trip between caller worker and echo worker. Copied postMessage, transferable ArrayBuffer, SAB + Atomics.wait, and SAB + Atomics.waitAsync when supported. All preserve source and return independent outputs, including transfer input allocation/copy and shared input/output copies. One request outstanding. Six rotated/reversed rounds, three samples per round, >=50ms warmup, 20ms target. Initial worker/shared setup observed once. Background load uncontrolled. No production integration or actual Next startup.

Skipped/separate engines: {"ios":"Run separately with --phone; see companion report if available"}.

### chromium

| Bytes per direction | Mode | Median [range] µs |
|---|---|---|
| 0 | copy | 9.87 [9.67–10.22] |
| 0 | transfer | 10.94 [10.77–11.07] |
| 0 | wait | 9.24 [9.11–9.42] |
| 0 | waitAsync | 10.36 [10.30–11.10] |
| 4096 | copy | 11.73 [11.32–12.48] |
| 4096 | transfer | 11.60 [11.43–11.95] |
| 4096 | wait | 10.24 [9.97–10.28] |
| 4096 | waitAsync | 11.05 [10.73–11.47] |
| 65536 | copy | 35.21 [31.72–36.05] |
| 65536 | transfer | 18.26 [17.55–18.72] |
| 65536 | wait | 18.97 [18.43–19.48] |
| 65536 | waitAsync | 19.73 [19.35–20.24] |
| 1048576 | copy | 370.16 [353.13–411.41] |
| 1048576 | transfer | 98.27 [96.95–100.86] |
| 1048576 | wait | 141.33 [140.51–142.30] |
| 1048576 | waitAsync | 149.31 [148.03–153.40] |

80 correctness checks. Warm worker IPC after correctness and >=50ms warmup. No filesystem/network/SWC. Binary byte-array payloads; sizes are per direction. Synchronous wait blocks the caller; async modes include Promise scheduling. Skipped: {}. Worker/shared initialization: {"workerStartupMS":2.919999986886978,"sharedSetupMS":1.625} ms (single observation).

### webkit

| Bytes per direction | Mode | Median [range] µs |
|---|---|---|
| 0 | copy | 12.42 [12.27–12.66] |
| 0 | transfer | 13.82 [12.70–14.83] |
| 0 | wait | 9.17 [8.70–9.27] |
| 0 | waitAsync | 251.15 [120.78–422.11] |
| 4096 | copy | 15.09 [11.94–33.95] |
| 4096 | transfer | 14.84 [11.63–44.24] |
| 4096 | wait | 9.79 [6.81–9.88] |
| 4096 | waitAsync | 339.38 [228.75–444.06] |
| 65536 | copy | 34.00 [24.65–66.60] |
| 65536 | transfer | 20.78 [18.06–38.90] |
| 65536 | wait | 13.00 [12.75–13.21] |
| 65536 | waitAsync | 160.62 [145.94–168.59] |
| 1048576 | copy | 136.09 [132.34–143.91] |
| 1048576 | transfer | 78.32 [75.12–101.64] |
| 1048576 | wait | 46.86 [42.03–47.46] |
| 1048576 | waitAsync | 233.05 [202.66–249.84] |

80 correctness checks. Warm worker IPC after correctness and >=50ms warmup. No filesystem/network/SWC. Binary byte-array payloads; sizes are per direction. Synchronous wait blocks the caller; async modes include Promise scheduling. Skipped: {}. Worker/shared initialization: {"workerStartupMS":2.6999999999999993,"sharedSetupMS":0.14000000000000057} ms (single observation).

Raw samples, initialization/first reads, code hashes, commit and dirty paths: [2026-10-05_22-16-20_worker-ipc.json](2026-10-05_22-16-20_worker-ipc.json). No production modifications or deployment.


## 2026-10-05T22:16:51.879Z — Worker communication round trips

Commit `29aa275+wt`; ios-cold iOS 26.6 WKWebView, ios-warm iOS 26.6 WKWebView. Runtime Lab on device <device-id>.

Binary round trip between caller worker and echo worker. Copied postMessage, transferable ArrayBuffer, SAB + Atomics.wait, and SAB + Atomics.waitAsync when supported. All preserve source and return independent outputs, including transfer input allocation/copy and shared input/output copies. One request outstanding. Six rotated/reversed rounds, three samples per round, >=50ms warmup, 20ms target. Initial worker/shared setup observed once. Background load uncontrolled. No production integration or actual Next startup.

Skipped/separate engines: {"chromium":"Desktop run separately","webkit":"Desktop run separately"}.

### ios-cold

| Bytes per direction | Mode | Median [range] µs |
|---|---|---|
| 0 | copy | 11.06 [10.73–11.27] |
| 0 | transfer | 11.51 [11.32–11.76] |
| 0 | wait | 6.49 [6.42–6.57] |
| 0 | waitAsync | 381.91 [121.41–449.57] |
| 4096 | copy | 12.95 [12.84–13.13] |
| 4096 | transfer | 15.00 [14.59–15.17] |
| 4096 | wait | 7.81 [7.78–7.89] |
| 4096 | waitAsync | 513.13 [490.62–535.94] |
| 65536 | copy | 44.79 [43.87–47.03] |
| 65536 | transfer | 73.87 [70.98–75.70] |
| 65536 | wait | 19.57 [19.20–19.86] |
| 65536 | waitAsync | 560.16 [550.00–584.06] |
| 1048576 | copy | 269.69 [262.50–275.78] |
| 1048576 | transfer | 408.75 [399.06–410.94] |
| 1048576 | wait | 65.70 [62.50–70.82] |
| 1048576 | waitAsync | 655.31 [643.13–668.13] |

80 correctness checks. Warm worker IPC after correctness and >=50ms warmup. No filesystem/network/SWC. Binary byte-array payloads; sizes are per direction. Synchronous wait blocks the caller; async modes include Promise scheduling. Skipped: {}. Worker/shared initialization: {"workerStartupMS":3.740000000000001,"sharedSetupMS":0.10000000000000142} ms (single observation).

### ios-warm

| Bytes per direction | Mode | Median [range] µs |
|---|---|---|
| 0 | copy | 11.07 [10.89–11.45] |
| 0 | transfer | 11.67 [11.61–11.89] |
| 0 | wait | 6.45 [6.23–6.51] |
| 0 | waitAsync | 408.89 [118.71–546.72] |
| 4096 | copy | 12.96 [12.86–13.15] |
| 4096 | transfer | 15.06 [14.87–15.20] |
| 4096 | wait | 7.62 [7.49–7.75] |
| 4096 | waitAsync | 516.09 [502.19–533.44] |
| 65536 | copy | 44.90 [44.61–45.43] |
| 65536 | transfer | 76.45 [74.65–77.97] |
| 65536 | wait | 19.34 [18.98–19.90] |
| 65536 | waitAsync | 567.81 [560.31–583.12] |
| 1048576 | copy | 275.47 [268.59–276.41] |
| 1048576 | transfer | 406.09 [350.31–430.62] |
| 1048576 | wait | 66.27 [62.73–70.90] |
| 1048576 | waitAsync | 655.00 [645.63–658.13] |

80 correctness checks. Warm worker IPC after correctness and >=50ms warmup. No filesystem/network/SWC. Binary byte-array payloads; sizes are per direction. Synchronous wait blocks the caller; async modes include Promise scheduling. Skipped: {}. Worker/shared initialization: {"workerStartupMS":2.88,"sharedSetupMS":0.10000000000000053} ms (single observation).

Raw samples, initialization/first reads, code hashes, commit and dirty paths: [2026-10-05_22-16-51_worker-ipc-ios.json](2026-10-05_22-16-51_worker-ipc-ios.json). No production modifications or deployment.


## 2026-10-05T22:17:37.412Z — Worker communication round trips

Commit `29aa275+wt`; chromium 151.0.7922.34, webkit 26.5. Apple M3 Pro, darwin 25.6.0.

Binary round trip between caller worker and echo worker. Copied postMessage, transferable ArrayBuffer, SAB + Atomics.wait, and SAB + Atomics.waitAsync when supported. All preserve source and return independent outputs, including transfer input allocation/copy and shared input/output copies. One request outstanding. Six rotated/reversed rounds, three samples per round, >=50ms warmup, 20ms target. Initial worker/shared setup observed once. Background load uncontrolled. No production integration or actual Next startup.

Skipped/separate engines: {"ios":"Run separately with --phone; see companion report if available"}.

### chromium

| Bytes per direction | Mode | Median [range] µs |
|---|---|---|
| 0 | copy | 9.98 [8.36–12.93] |
| 0 | transfer | 11.19 [10.19–14.10] |
| 0 | wait | 9.13 [6.18–9.37] |
| 0 | waitAsync | 10.60 [7.31–11.08] |
| 4096 | copy | 12.70 [12.35–15.05] |
| 4096 | transfer | 12.29 [11.88–12.67] |
| 4096 | wait | 10.49 [10.31–11.03] |
| 4096 | waitAsync | 11.63 [11.33–11.99] |
| 65536 | copy | 40.27 [30.68–56.26] |
| 65536 | transfer | 22.96 [18.13–27.22] |
| 65536 | wait | 21.68 [18.93–24.79] |
| 65536 | waitAsync | 22.37 [20.77–32.33] |
| 1048576 | copy | 437.23 [407.73–485.23] |
| 1048576 | transfer | 124.71 [111.45–129.92] |
| 1048576 | wait | 164.53 [155.04–178.91] |
| 1048576 | waitAsync | 174.04 [168.32–199.73] |

80 correctness checks. Warm worker IPC after correctness and >=50ms warmup. No filesystem/network/SWC. Binary byte-array payloads; sizes are per direction. Synchronous wait blocks the caller; async modes include Promise scheduling. Skipped: {}. Worker/shared initialization: {"workerStartupMS":3.3400000035762787,"sharedSetupMS":1.0849999785423279} ms (single observation).

### webkit

| Bytes per direction | Mode | Median [range] µs |
|---|---|---|
| 0 | copy | 14.78 [10.29–25.66] |
| 0 | transfer | 15.05 [13.40–20.18] |
| 0 | wait | 9.47 [7.42–9.79] |
| 0 | waitAsync | 269.30 [157.58–423.71] |
| 4096 | copy | 18.49 [15.32–61.22] |
| 4096 | transfer | 14.65 [14.22–17.66] |
| 4096 | wait | 10.79 [9.79–17.09] |
| 4096 | waitAsync | 415.16 [258.13–644.38] |
| 65536 | copy | 42.81 [24.06–82.19] |
| 65536 | transfer | 22.27 [19.77–59.61] |
| 65536 | wait | 13.98 [10.82–17.27] |
| 65536 | waitAsync | 228.91 [222.34–238.28] |
| 1048576 | copy | 223.20 [137.81–275.94] |
| 1048576 | transfer | 96.02 [83.59–163.83] |
| 1048576 | wait | 48.91 [40.74–69.69] |
| 1048576 | waitAsync | 306.80 [245.00–375.16] |

80 correctness checks. Warm worker IPC after correctness and >=50ms warmup. No filesystem/network/SWC. Binary byte-array payloads; sizes are per direction. Synchronous wait blocks the caller; async modes include Promise scheduling. Skipped: {}. Worker/shared initialization: {"workerStartupMS":7.700000000000003,"sharedSetupMS":0.1999999999999993} ms (single observation).

Raw samples, initialization/first reads, code hashes, commit and dirty paths: [2026-10-05_22-17-37_worker-ipc.json](2026-10-05_22-17-37_worker-ipc.json). No production modifications or deployment.


## 2026-10-05T22:18:05.611Z — Worker communication round trips

Commit `29aa275+wt`; ios-cold iOS 26.6 WKWebView, ios-warm iOS 26.6 WKWebView. Runtime Lab on device <device-id>.

Binary round trip between caller worker and echo worker. Copied postMessage, transferable ArrayBuffer, SAB + Atomics.wait, and SAB + Atomics.waitAsync when supported. All preserve source and return independent outputs, including transfer input allocation/copy and shared input/output copies. One request outstanding. Six rotated/reversed rounds, three samples per round, >=50ms warmup, 20ms target. Initial worker/shared setup observed once. Background load uncontrolled. No production integration or actual Next startup.

Skipped/separate engines: {"chromium":"Desktop run separately","webkit":"Desktop run separately"}.

### ios-cold

| Bytes per direction | Mode | Median [range] µs |
|---|---|---|
| 0 | copy | 11.11 [10.98–11.23] |
| 0 | transfer | 11.61 [11.45–12.27] |
| 0 | wait | 6.54 [6.49–6.63] |
| 0 | waitAsync | 419.16 [120.90–486.52] |
| 4096 | copy | 13.12 [12.88–13.15] |
| 4096 | transfer | 15.17 [15.07–15.26] |
| 4096 | wait | 7.81 [7.75–7.83] |
| 4096 | waitAsync | 521.25 [503.12–534.37] |
| 65536 | copy | 46.31 [45.27–46.91] |
| 65536 | transfer | 77.15 [74.88–78.52] |
| 65536 | wait | 19.20 [18.65–19.54] |
| 65536 | waitAsync | 574.38 [560.94–587.50] |
| 1048576 | copy | 278.36 [272.34–280.16] |
| 1048576 | transfer | 418.44 [402.81–427.19] |
| 1048576 | wait | 67.60 [64.26–70.74] |
| 1048576 | waitAsync | 659.37 [655.62–670.00] |

80 correctness checks. Warm worker IPC after correctness and >=50ms warmup. No filesystem/network/SWC. Binary byte-array payloads; sizes are per direction. Synchronous wait blocks the caller; async modes include Promise scheduling. Skipped: {}. Worker/shared initialization: {"workerStartupMS":4.000000000000002,"sharedSetupMS":0.11999999999999922} ms (single observation).

### ios-warm

| Bytes per direction | Mode | Median [range] µs |
|---|---|---|
| 0 | copy | 11.22 [11.13–11.30] |
| 0 | transfer | 11.86 [11.74–12.50] |
| 0 | wait | 6.39 [6.22–6.49] |
| 0 | waitAsync | 418.98 [120.94–525.74] |
| 4096 | copy | 12.97 [12.80–13.26] |
| 4096 | transfer | 15.08 [14.97–15.14] |
| 4096 | wait | 7.76 [7.69–7.87] |
| 4096 | waitAsync | 518.59 [500.94–538.44] |
| 65536 | copy | 43.79 [43.55–44.38] |
| 65536 | transfer | 77.09 [75.74–78.44] |
| 65536 | wait | 19.52 [19.41–20.14] |
| 65536 | waitAsync | 576.25 [561.56–586.56] |
| 1048576 | copy | 275.55 [271.41–280.16] |
| 1048576 | transfer | 412.03 [405.31–423.44] |
| 1048576 | wait | 64.80 [62.93–71.05] |
| 1048576 | waitAsync | 654.37 [651.25–669.38] |

80 correctness checks. Warm worker IPC after correctness and >=50ms warmup. No filesystem/network/SWC. Binary byte-array payloads; sizes are per direction. Synchronous wait blocks the caller; async modes include Promise scheduling. Skipped: {}. Worker/shared initialization: {"workerStartupMS":2.8400000000000003,"sharedSetupMS":0.10000000000000053} ms (single observation).

Raw samples, initialization/first reads, code hashes, commit and dirty paths: [2026-10-05_22-18-05_worker-ipc-ios.json](2026-10-05_22-18-05_worker-ipc-ios.json). No production modifications or deployment.

Worker IPC interpretation: [experiments/worker-ipc/RESULTS.md](../experiments/worker-ipc/RESULTS.md). Primary balanced-order reports: [2026-10-05_22-17-37_worker-ipc.json](2026-10-05_22-17-37_worker-ipc.json) and [2026-10-05_22-18-05_worker-ipc-ios.json](2026-10-05_22-18-05_worker-ipc-ios.json). The 22:16 exploratory reports used a rotation that was not pairwise balanced; retained for transparency, superseded by balanced-order reruns. Phone: iPhone 14 Pro, iOS 26.6 WKWebView in Runtime Lab, thermal state 0 in both phases.


## 2026-10-05T22:27:21.905Z — SWC worker pool startup

Commit `29aa275+wt`; chromium 151.0.7922.34, webkit 26.5. Apple M3 Pro, darwin 25.6.0.

Next SWC Wasm 16.3.8, actual production swc-worker.js. Fresh 1/2/4-worker pools, six balanced forward/reverse rounds per workload. First transform batch and second warm batch; initialization included in startup total. One job in flight per worker, dispatch on completion; not the production pool scheduler. Node same-version WASM output oracle. 32 jobs each: small fixture repeats, mixed and large generated TSX. Source/options and result message costs included. Wasm compiled once per page and shared; network and compilation excluded from pool startup timings. Other sessions active, system load uncontrolled; no actual Next page load or production changes.

Skipped/separate engines: {"ios":"Run separately with --phone; see companion report if available"}.

### chromium

| Workload/workers | Init ms | Init + first batch ms [range] | Init + first output ms | Warm batch ms |
|---|---|---|---|---|
| small/1 | 3.67 | 11.92 [11.13–73.52] | 4.87 | 6.76 |
| small/2 | 4.00 | 9.53 [7.90–17.83] | 5.14 | 3.94 |
| small/4 | 5.52 | 9.12 [8.14–14.47] | 6.55 | 2.70 |
| mixed/1 | 3.47 | 69.08 [68.23–99.46] | 4.59 | 62.60 |
| mixed/2 | 3.80 | 38.40 [37.92–40.96] | 4.85 | 33.52 |
| mixed/4 | 5.53 | 25.23 [24.86–25.84] | 6.56 | 17.61 |
| large/1 | 3.66 | 128.77 [125.06–132.41] | 8.63 | 117.77 |
| large/2 | 3.77 | 69.10 [67.25–70.75] | 9.01 | 62.27 |
| large/4 | 5.54 | 40.50 [39.96–41.17] | 10.77 | 32.43 |

3456 compiler output checks. Shared-module compilation: 22.39 ms (one observation, cache uncontrolled).

### webkit

| Workload/workers | Init ms | Init + first batch ms [range] | Init + first output ms | Warm batch ms |
|---|---|---|---|---|
| small/1 | 3.79 | 13.72 [12.08–55.32] | 5.94 | 7.09 |
| small/2 | 3.87 | 10.31 [9.38–19.86] | 5.85 | 5.09 |
| small/4 | 4.67 | 10.40 [9.24–14.72] | 6.24 | 3.48 |
| mixed/1 | 3.75 | 64.87 [63.80–97.80] | 5.90 | 56.86 |
| mixed/2 | 3.98 | 37.36 [36.22–40.90] | 5.99 | 30.84 |
| mixed/4 | 4.76 | 23.81 [22.54–27.56] | 6.16 | 17.45 |
| large/1 | 3.81 | 118.83 [115.50–121.32] | 9.25 | 108.17 |
| large/2 | 3.93 | 62.66 [62.28–65.60] | 9.36 | 56.95 |
| large/4 | 5.05 | 39.45 [37.54–41.90] | 10.04 | 30.24 |

3456 compiler output checks. Shared-module compilation: 44.56 ms (one observation, cache uncontrolled).

Raw samples, initialization/first reads, code hashes, commit and dirty paths: [2026-10-05_22-27-21_swc-startup.json](2026-10-05_22-27-21_swc-startup.json). No production modifications or deployment.


## 2026-10-05T22:27:44.858Z — SWC worker pool startup

Commit `29aa275+wt`; ios-cold iOS 26.6 WKWebView, ios-warm iOS 26.6 WKWebView. Runtime Lab on device <device-id>.

Next SWC Wasm 16.3.8, actual production swc-worker.js. Fresh 1/2/4-worker pools, six balanced forward/reverse rounds per workload. First transform batch and second warm batch; initialization included in startup total. One job in flight per worker, dispatch on completion; not the production pool scheduler. Node same-version WASM output oracle. 32 jobs each: small fixture repeats, mixed and large generated TSX. Source/options and result message costs included. Wasm compiled once per page and shared; network and compilation excluded from pool startup timings. Other sessions active, system load uncontrolled; no actual Next page load or production changes.

Skipped/separate engines: {"chromium":"Desktop run separately","webkit":"Desktop run separately"}.

### ios-cold

| Workload/workers | Init ms | Init + first batch ms [range] | Init + first output ms | Warm batch ms |
|---|---|---|---|---|
| small/1 | 6.48 | 17.90 [14.74–84.32] | 8.34 | 9.22 |
| small/2 | 7.42 | 16.19 [13.16–30.52] | 9.22 | 8.65 |
| small/4 | 9.93 | 27.46 [20.00–35.80] | 13.00 | 11.05 |
| mixed/1 | 6.53 | 82.69 [81.34–160.76] | 8.31 | 73.51 |
| mixed/2 | 7.32 | 50.99 [48.98–71.26] | 8.91 | 39.32 |
| mixed/4 | 9.39 | 78.01 [72.72–127.58] | 11.25 | 46.91 |
| large/1 | 6.37 | 145.02 [144.18–147.10] | 12.59 | 135.47 |
| large/2 | 7.01 | 80.99 [79.52–92.56] | 13.75 | 71.85 |
| large/4 | 9.25 | 96.46 [80.76–116.72] | 16.86 | 84.63 |

3456 compiler output checks. Shared-module compilation: 94.50 ms (one observation, cache uncontrolled).

### ios-warm

| Workload/workers | Init ms | Init + first batch ms [range] | Init + first output ms | Warm batch ms |
|---|---|---|---|---|
| small/1 | 6.77 | 20.13 [15.64–86.98] | 8.70 | 10.00 |
| small/2 | 7.14 | 18.91 [13.98–47.08] | 8.98 | 7.73 |
| small/4 | 8.99 | 26.97 [21.12–33.60] | 12.39 | 14.01 |
| mixed/1 | 6.39 | 83.68 [82.38–151.68] | 8.01 | 73.10 |
| mixed/2 | 7.26 | 50.90 [48.06–153.08] | 8.98 | 50.63 |
| mixed/4 | 9.26 | 95.92 [86.92–109.12] | 12.11 | 73.23 |
| large/1 | 6.65 | 148.67 [147.58–149.00] | 12.97 | 137.59 |
| large/2 | 7.09 | 85.81 [83.46–89.24] | 13.75 | 76.51 |
| large/4 | 9.49 | 130.77 [105.98–166.68] | 17.77 | 101.49 |

3456 compiler output checks. Shared-module compilation: 82.76 ms (one observation, cache uncontrolled).

Raw samples, initialization/first reads, code hashes, commit and dirty paths: [2026-10-05_22-27-44_swc-startup-ios.json](2026-10-05_22-27-44_swc-startup-ios.json). No production modifications or deployment.

SWC startup interpretation: [experiments/swc-startup/RESULTS.md](../experiments/swc-startup/RESULTS.md). Phone: iPhone 14 Pro, iOS 26.6, Runtime Lab; both phases start at thermal state 0. Two workers win phone medians, four win larger desktop batches. No end-to-end Next load improvement established.

## 2026-10-05 — SWC as Wasm threads: slower than the worker pool (branch `experiment/wasm-threads-swc`)

The experiment and its raw reports live on the branch `experiment/wasm-threads-swc` (commit `fc86ae5`, from
`29aa275`), not on main: `experiments/swc-threads/RESULTS.md` has the tables, `README.md` the method and how to
rebuild (`git show fc86ae5:experiments/swc-threads/RESULTS.md`). It extends the SWC startup runs above.

Next 16.3.8's SWC built from source twice, plain and with atomics + shared memory + rayon threads, against Next's
published Wasm in N workers. Every output matched Next's own compiler. Chromium 151.0.7922.34, WebKit 26.5, iPhone
14 Pro (iOS 26.6, Runtime Lab, thermal state 0).

| Large batch, first batch ms | 1 | 2 | 4 |
|---|---:|---:|---:|
| Chromium, published in N workers | 122 | 63 | 35 |
| Chromium, threads (heap per thread) | 148 | 89 | 62 |
| WebKit, published in N workers | 113 | 60 | 33 |
| WebKit, threads (heap per thread) | 207 | 133 | 85 |
| iPhone, published in N workers (warm batch) | 149 | 81 | 91 |
| iPhone, threads (warm batch, pools reused) | 157 | 99 | 88 |

- Each file compiles on its own, so the workers already ran in parallel; threads had nothing to share.
- Rust's Wasm allocator is one heap behind one spin lock: with it, threads got slower as they were added (131,
  213, 348 ms on Chromium). A heap per thread fixed the scaling, not the gap.
- The atomics build is slower even on one thread: 1.02× Chromium, 1.5× WebKit.
- Threaded Wasm memory peaked at 40–60 MB vs 16 MB for two workers. A shared memory reserves its maximum up
  front: the iPhone ran out at 256 MB and 128 MB maximums as pools were made, so its run reused pools at 64 MB.
- With threaded and plain Wasm in one WebKit page, the plain Wasm ran 10–38× slower; the trigger wasn't isolated.

Kept the worker pool: two workers on the phone, as the SWC startup runs found.


## 2026-10-06T02:38:29.409Z — Runtime API microbenchmarks

Commit `49566d8+wt`. Build SHA-256: `aba8505f04fa10e5247c88f87d436826afdbedf0a3b40c696519fda56933798e` (shipped artifact, not rebuilt automatically).

ios-cold iOS 26.6, iPhone <device-id>, ios-warm iOS 26.6, iPhone <device-id>. node: Not run with --phone. chromium: Not run with --phone. webkit: Not run with --phone (desktop). iPhone, Runtime Lab: WKWebView, cross-origin isolated static page, the suite run on load (cold), then again after a reload (warm); warm calibrated batches; fs uses fake NodeFS. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 78 cases; 0 errors. Filter: "". Notes: iPhone 14 Pro after repo cleanup; Lab rebuilt from tree

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-06_02-38-29_runtime-apis.json](2026-10-06_02-38-29_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-06 — First GitHub Next.js compatibility corpus

This is compatibility screening, not a performance comparison or proof of full project support. Runtime
`a80b1ec+wt` includes the pre-existing modifications to module loading, builtins, networking, install,
worker/session/SWC and the SDK; the complete dirty file list is in raw
`2026-10-06_12-42-00_github-next-compat.json`. Source projects are isolated clones in `apps/lab/.runs/github-compat`.
No production runtime source was changed by this screening. Corpus/checks: `experiments/next-compat/projects.json`.

| Repository | Upstream revision | Installed Next | Original dev command, both engines | Explicit `next dev` diagnostic, both engines |
| --- | --- | --- | --- | --- |
| [vercel/nextjs-portfolio-starter](https://github.com/vercel/nextjs-portfolio-starter) | `90cfee0f74c25bb3688369a0587e435f8b8f114d` | 13.5.6 | Rejects bare `next`; resolver requires `next dev` | HTTP 500, Nextra loader tries to read `/.pages/index.mdx` |
| [timlrx/tailwind-nextjs-starter-blog](https://github.com/timlrx/tailwind-nextjs-starter-blog) | `b45bef66b40c63b6f57c15ee8cd090682238df4c` | 15.5.12 | Rejects `cross-env INIT_CWD=$PWD next dev` as requiring a shell | HTTP 500, `Cannot access 'branch' before initialization` in `@effect-ts/core/_mjs/Async/index.mjs` |
| [shadcn-ui/next-template](https://github.com/shadcn-ui/next-template) | `d117bd0fd897cfd3b0d14e8647d8fcd6341a511b` | 13.5.11 | Passes home heading, theme click and resulting `html.dark`, on cold navigation and reload | Not needed |

Desktop Chromium **151.0.7922.34**, Playwright WebKit **26.5**, Node baseline **22.19.0**.
Physical iOS and real Safari were skipped: this first pass screens desktop compatibility. Each original-command
and adapted failing case ran once per engine. The successful shadcn checks ran twice in Chromium and once in
WebKit after correcting the test's initial theme. Fresh ephemeral browser contexts, same staged copy per project;
no cross-run storage persistence. Other development work was active; native baselines also ran during part of
this screening. Do not use these numbers for speed comparisons. shadcn cold/warm checks in milliseconds:
Chromium **5297.60/368.41**, final harness rerun **5425.06/367.86**; WebKit **5760.09/460.03**.

The first shadcn interaction assertion assumed `theme === light`; the upstream default is `system`, whose
first click selects light. Setting `localStorage.theme=light` before each navigation makes the dark-toggle
assertion deterministic. That earlier timeout is a test assumption error, not evidence of broken hydration.
Both failing projects subsequently returned **HTTP 200** with their expected heading under native Node using
the same installed dependencies and direct Next command. This verifies basic rendering, not native hydration.

Staged runtime hashes (separate snapshots from a dirty checkout):

- portfolio, `portfolio-3ad5db57`: `5b0857118f5a655f9131d2d47a8bd61635cb5bfdd4cba516e8068abd30beb734`.
- blog, `blog-5d7cde31`: `7e864b04a038283d894dba395ee129e513799847fd29d99283d346f2839a7282`.
- shadcn, `next-template-34900f7e`: `4d59c3722362f7313244827e6146a812597f55b1f52ed1545625633183d586a9`.

### What to improve next

1. **ESM export semantics, confirmed small reproducer.** `export { branch as choose }; const branch = () => "ok";`
   succeeds in Node but throws in the runtime. `node experiments/next-compat/probe.mjs` reproduces it and exits 1
   until fixed. `module.js` converts ESM through Sucrase, which evaluates this export before the `const` is
   initialized. Preserve live export bindings; add regression coverage for later declarations and reassignment.
   Do not classify this particular failure as requiring circular imports: the minimal case has none.
2. **Command normalization.** Recognize bare `next` as its default dev command. Define bounded handling for
   environment assignments and `cross-env` wrappers, including `$PWD`; do not remove the shell rejection wholesale.
3. **Root-mounted webpack/Nextra paths.** Nextra joins webpack's `descriptionFileRoot` and `relativePath` before
   opening the MDX file. Investigate why the result is `/.pages/index.mdx`; native Node at a normal project path
   works. A nested runtime mount and a captured resolver result should distinguish upstream root-path behavior
   from a runtime filesystem bug before adding a patch.

### Reproduction and limits

Clone the pinned revision, write that corpus entry's checks to JSON, then run:

```sh
node apps/lab/scripts/lab.mjs stage <clone> --install --checks <checks.json>
node apps/lab/scripts/desktop.mjs <printed-stage-folder> chromium
node apps/lab/scripts/desktop.mjs <printed-stage-folder> webkit
# Only after retaining the original-command failure:
node apps/lab/scripts/desktop.mjs <printed-stage-folder> chromium --next-dev
node apps/lab/scripts/desktop.mjs <printed-stage-folder> webkit --next-dev
```

Copy `localStorage` from the shadcn corpus entry into its desktop case. Keep generated lockfiles in the staged
project. Bun 1.3.11 installed with scripts disabled; the blog's Yarn 3 lockfile could not migrate, so its ranges
were resolved afresh (the Next version is exact). This is not a frozen-lockfile test of that repository.
Staging supplied matching SWC WASM and Lightning CSS WASM. Browser-side installation remains untested.
The adapted launch bypasses the script and sets `INIT_CWD` to the runtime directory `/`.

The desktop harness itself needed repair: removed `repogoStart`/`repogoServe` calls were replaced with
`repogoMount`/`repogoSpawn` and the streaming API, and runtime resources now get COOP/COEP. The original
`repogoStart is not a function` result is a harness failure. WebSocket forwarding is absent, so the expected
`/_next/webpack-hmr` handshake failure is not evidence about the runtime's HMR support. Page exceptions,
bridge errors and other HTTP errors fail checks; console events remain in raw reports for review.
WebKit's ephemeral OPFS open failed and the runtime used its fallback. No server actions, auth, databases,
image optimization, HMR, browser installer or iPhone compatibility claims follow from the passing home page.
Harness validation: syntax check and all five lab tests passed; both browser engines exercised real app checks.

## 2026-10-07: Current large-next-app CPU profile

`917e2bc+wt`, using the live shipped runtime with existing uncommitted runtime/worker changes, while other sessions were active. Raw: `2026-10-07_0951_large-next-app-cpu-profile.json` (dirty-file inventory, after-run hashes and function samples). Full traces remain at `/tmp/runtime-profile-{cold,reopen}.json`. The runtime was not snapshotted, so this is exploratory evidence, not a reproducible A/B.

Updated `experiments/profile/desktop.mjs` for `repogoSpawn` and streaming response consumption, WASM MIME, aligned sample/timeDelta indexing, and inclusion of `persistBatch` in transport accounting. Chromium 151.0.7922.34, one fresh ephemeral context and then a new page in that context. The installed `/tmp/large-next-app-mac` project and its on-disk caches were not reset. CPU tracing adds overhead. WebKit skipped because this harness uses V8 profiling; iOS skipped because this was desktop diagnosis.

First start: server ready 3.340 s, full response 10.978 s, HTTP 200; transport `send` self time 4.331 s and `persistBatch` 0.379 s. Reopen: ready 4.104 s, full response 19.090 s, HTTP 200; `send` 5.117 s, `batch` 1.895 s, `persistBatch` 5.905 s. These samples include transport preparation and synchronous waiting, not just CPU execution. One pair provides no reliable spread or speedup estimate.

Next experiment: instrument cache persistence volume and call counts, then test reducing blocking writes while preserving flush-on-stop and cross-worker visibility. Do not infer that replacing the filesystem, or caching more transforms, will recover all sampled time. No runtime optimization shipped from this diagnostic.


## 2026-10-07: Isolated persistence batch-size A/B

Finding: `persistence-writes`. Copied to `main` on 2026-10-13 from branch `experiment/persistence-20261007` (`9d3c1cb`), where it was recorded; no new benchmark ran. The raw JSON and per-run outputs are local to that worktree (`../runtime-perf-20261007`); `desktop.mjs`, `run.mjs` and `metadata.json` are committed on the branch.

Worktree `../runtime-perf-20261007`, branch `experiment/persistence-20261007`. Baseline `777b7a4` snapshots `917e2bc` plus the source tree's existing uncommitted changes; per-file SHA-256 values are in `snapshot-manifest.json`. Baseline was rebuilt in this worktree (`22ee275fc597`). Experiment `a5c8e8f` changes persistence chunk/flush size from 4 MiB to 1 MiB (`31a88e9dae1d`), plus two explicit chunk-size test expectations. Main working tree was not edited for this experiment.

Chromium 151.0.7922.34 and Playwright WebKit 26.5 on this Mac. Each engine ran baseline, experiment, baseline, experiment sequentially. Each run used its own APFS-cloned large-next-app project, with `.next` removed, and its own persistent browser profile. First start and reopen used the same profile; dependencies were preinstalled. NodeFS used localhost while the runtime page used 127.0.0.1, avoiding the known WebKit same-host connection starvation. No CPU tracing. Other development sessions were active, and unit tests ran during some Chromium runs. Physical iOS and real Safari were skipped; no deployment was made.

Times below are mount to consumed first HTML response, not visible-page readiness.

| Engine | Start | Baseline samples, median (ms) | 1 MiB samples, median (ms) |
|---|---|---|---|
| Chromium | First | 7990, 8096; **8043** | 7770, 7393; **7581.5** |
| Chromium | Reopen | 4503, 4547; **4525** | 4540, 4521; **4530.5** |
| WebKit | First | 12469, 11513; **11991** | 9460, 15172; **12316** |
| WebKit | Reopen | 5747, 6206; **5976.5** | 5792, 5829; **5810.5** |

All 16 HTML responses returned 200. WebKit logged fetch retries; the project uses Google fonts, but the harness did not capture enough error context to attribute each retry. Chromium persistence requests increased from 6 to 18 per start. Baseline server-side persistence handling totaled only 74–164 ms per start; that is not the same metric as V8 sampled transport time (which includes client preparation, browser overhead and waiting). The earlier traced seconds do not establish recoverable disk time.

Unit tests: 99 passed, 1 skipped, 0 failed after adjusting the two assertions that explicitly expected 4 MiB chunks. The initial test run had those two expected-size failures (recorded in `experiments/persistence/unit.log`). Existing tests cover ordered deferred writes, explicit flush, fallback, append and atomic static rename. No new app edit/HMR checks or device shutdown checks were performed, so this is not promotion validation.

Decision: **do not promote** smaller batches. Chrome reopen did not improve; WebKit reopen spreads overlap and its first-start results vary widely. A small Chrome first-start signal needs quieter, larger follow-up before drawing conclusions. Next investigate client-side transport costs and first-start package reads, measuring them without CPU tracing before attempting a larger filesystem change.

Raw: `2026-10-07_1020_persistence-batches.json`; harness, cloned builds/projects, individual outputs and provenance are retained under `experiments/persistence/`. Run `node experiments/persistence/desktop.mjs <fresh-project-copy> --runtime experiments/persistence/runtimes/baseline --label baseline --engine chromium` for one pair (change runtime/engine for comparison). `run.mjs` records the original sequence; its per-run project destinations must be fresh if rerunning.


## 2026-10-08T02:22:55.955Z — Runtime API microbenchmarks

Commit `82eeddc`. Build SHA-256: `afbe8f9bb401ff9e6c988a79499039d6e212a2d0211f55b7ec9f27d3c78f6279` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 78 cases; 0 errors. Filter: "". Notes: Scan for optimization targets; laptop otherwise idle

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_02-22-55_runtime-apis.json](2026-10-08_02-22-55_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T02:26:12.415Z — Runtime API microbenchmarks

Commit `82eeddc+wt`. Build SHA-256: `afbe8f9bb401ff9e6c988a79499039d6e212a2d0211f55b7ec9f27d3c78f6279` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 1 cases; 0 errors. Filter: "nextTick". Notes: nextTick tick-queue A/B, side base: base = 82eeddc shipped, change = 82eeddc+wt (process-shim.cjs tick queue)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_02-26-12_runtime-apis.json](2026-10-08_02-26-12_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T02:26:14.970Z — Runtime API microbenchmarks

Commit `82eeddc+wt`. Build SHA-256: `afbe8f9bb401ff9e6c988a79499039d6e212a2d0211f55b7ec9f27d3c78f6279` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 2 cases; 0 errors. Filter: "stream". Notes: nextTick tick-queue A/B, side base: base = 82eeddc shipped, change = 82eeddc+wt (process-shim.cjs tick queue)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_02-26-14_runtime-apis.json](2026-10-08_02-26-14_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T02:26:17.563Z — Runtime API microbenchmarks

Commit `82eeddc+wt`. Build SHA-256: `2119a4cd8d8427cd890dbfdc49dea29f90f7d0446d3acae754e78758eff0eb48` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 1 cases; 0 errors. Filter: "nextTick". Notes: nextTick tick-queue A/B, side change: base = 82eeddc shipped, change = 82eeddc+wt (process-shim.cjs tick queue)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_02-26-17_runtime-apis.json](2026-10-08_02-26-17_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T02:26:19.361Z — Runtime API microbenchmarks

Commit `82eeddc+wt`. Build SHA-256: `2119a4cd8d8427cd890dbfdc49dea29f90f7d0446d3acae754e78758eff0eb48` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 2 cases; 0 errors. Filter: "stream". Notes: nextTick tick-queue A/B, side change: base = 82eeddc shipped, change = 82eeddc+wt (process-shim.cjs tick queue)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_02-26-19_runtime-apis.json](2026-10-08_02-26-19_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T02:26:21.927Z — Runtime API microbenchmarks

Commit `82eeddc+wt`. Build SHA-256: `afbe8f9bb401ff9e6c988a79499039d6e212a2d0211f55b7ec9f27d3c78f6279` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 1 cases; 0 errors. Filter: "nextTick". Notes: nextTick tick-queue A/B, side base: base = 82eeddc shipped, change = 82eeddc+wt (process-shim.cjs tick queue)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_02-26-21_runtime-apis.json](2026-10-08_02-26-21_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T02:26:23.724Z — Runtime API microbenchmarks

Commit `82eeddc+wt`. Build SHA-256: `afbe8f9bb401ff9e6c988a79499039d6e212a2d0211f55b7ec9f27d3c78f6279` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 2 cases; 0 errors. Filter: "stream". Notes: nextTick tick-queue A/B, side base: base = 82eeddc shipped, change = 82eeddc+wt (process-shim.cjs tick queue)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_02-26-23_runtime-apis.json](2026-10-08_02-26-23_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T02:26:26.388Z — Runtime API microbenchmarks

Commit `82eeddc+wt`. Build SHA-256: `2119a4cd8d8427cd890dbfdc49dea29f90f7d0446d3acae754e78758eff0eb48` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 1 cases; 0 errors. Filter: "nextTick". Notes: nextTick tick-queue A/B, side change: base = 82eeddc shipped, change = 82eeddc+wt (process-shim.cjs tick queue)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_02-26-26_runtime-apis.json](2026-10-08_02-26-26_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T02:26:28.194Z — Runtime API microbenchmarks

Commit `82eeddc+wt`. Build SHA-256: `2119a4cd8d8427cd890dbfdc49dea29f90f7d0446d3acae754e78758eff0eb48` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 2 cases; 0 errors. Filter: "stream". Notes: nextTick tick-queue A/B, side change: base = 82eeddc shipped, change = 82eeddc+wt (process-shim.cjs tick queue)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_02-26-28_runtime-apis.json](2026-10-08_02-26-28_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08 — process.nextTick as Node's tick queue

Commit `82eeddc` (base, shipped runtime `afbe8f9bb401…`) → `82eeddc+wt` (change, `2119a4cd8d84…`): `packages/node/src/process-shim.cjs`
holds one tick queue, drained by a single promise job, and `process.js`'s `nextTick` is the same function, so
readable-stream's ticks and the program's share one FIFO. Before, each tick was its own `queueMicrotask`, a Blink call in
Chromium. Found by a full `bench:apis` scan (`2026-10-08_02-22-55_runtime-apis.json`): Chromium's `process.nextTick` was
0.305 µs against WebKit's 0.063 and Node's 0.109.

Chromium 151.0.7922.34 and WebKit 26.5 (Playwright), Node v22.19.0, on an Apple M3 Pro, with the demo dev server idle. iOS skipped: not run yet.
A/B in order base, change, base, change, each a separate `bench:apis --build /tmp/bench-<side> --filter …` invocation, 7 samples:

| Case (µs, median) | Chromium base | Chromium change | WebKit base | WebKit change |
|---|---|---|---|---|
| process.nextTick | 0.309, 0.307 | 0.084, 0.084 | 0.053, 0.053 | 0.045, 0.046 |
| stream: 100 chunks through PassThrough | 9.832, 10.0 | 7.558, 7.664 | 6.965, 6.848 | 6.207, 5.493 |
| stream: Readable.from 100 → Writable | 13.283, 13.64 | 9.565, 9.841 | 10.005, 10.087 | 9.439, 9.675 |

A standalone prototype gave the same picture: a burst of 100 ticks took 21–23 µs in Chromium with `queueMicrotask`
and 1.4–1.8 µs with the queue (WebKit 5.0–5.5 → 2.5–3.5 µs).

Real apps, the demo's `bench.mjs next-app express --browser all`, runtime swapped in `Sources/WebRuntime/Runtime/node`,
base, change, base, change, 1 cold + warm run each (`2026-10-07_22-26-52.json`, `…22-27-27`, `…22-28-10`, `…22-29-01`): all 16 ok.
next-app cold total Chromium 6.7, 7.8 s (base) vs 6.6, 7.6 s (change); WebKit 8.5, 11.2 vs 12.5, 8.5 s; first page WebKit
4.4, 6.1 vs 4.6, 4.5 s. Express cold 1.0–1.6 s both sides. No app-level difference beyond the spread (the totals are
mostly registry installs); the change is a microbench win that doesn't regress loads.

Tests: `packages/node` unit (with the new `test/next-tick.test.mjs`: order, ticks queued by a tick, a throw reported and
the rest run) and `node test/e2e.mjs` (93) pass.


## 2026-10-08 — 0.1.47 vs 0.1.48 (nextTick tick queue) in RepoGo on the iPhone 14 Pro

**How:** `scripts/repogo-bench.mjs` (new): each site gets a fresh launch of RepoGo (`--terminate-existing`, so it loads
alone), one `repogo://browser` deep link, and reads of the dev logs at 15, 30 and 45 s; it moves on once the page has
answered 200, or the web process ended, or at 45 s. No re-opens. **Builds:** RepoGo 2.0.0 (46) Debug, `4b0b9bf6`+wt
(other sessions' uncommitted UI work, more of it on the second build), runtime `0.1.47` (`ee6f17d`) then `0.1.48`
(`f4464af`). **Device:** iPhone 14 Pro, iOS 26.6. Packages installed and the fs store kept on both sides. Order:
0.1.47 two rounds (03:19–03:22 UTC), deploy, 0.1.48 two rounds (03:23–03:26), then sveltekit-3 ×4 on 0.1.48 (03:26–03:29).
Raw: `2026-10-08_03-22-49_repogo-0.1.47.json`, `2026-10-08_03-26-12_repogo-0.1.48.json`, `2026-10-08_03-28-54_repogo-0.1.48-sveltekit3.json`.

| Site | 0.1.47 | 0.1.48 |
|---|---|---|
| next-app: Next ready / first page (GET / handler) | 1.47 s / 5.34 s (3.54 s); 1.45 s / 5.24 s (3.55 s) | 1.52 s / 5.35 s (3.51 s); 1.48 s / 5.31 s (3.57 s) |
| nuxt: server / first page (handler) | 1.9 s / 6.26 s (2.16 s); 2.0 s / 6.84 s (2.25 s) | 1.9 s / 6.33 s (2.13 s); 2.0 s / 6.34 s (2.12 s) |
| sveltekit-3: server / first page (handler) | 11.4 s / 26.4 s (12.3 s); – / 24.1 s (11.1 s) | ended, ended; then 10.6 s / 23.2 s (12.2 s), ended, ended, 14.6 s / 29.8 s (11.2 s) |

next-app and nuxt: no difference (the change saves microseconds per tick; a load is seconds of compile). sveltekit-3
ended its web process (iOS, memory) in 4 of 6 loads on 0.1.48; on 0.1.47 it reached its page in both loads here but
ended in 2 of 4 earlier loads today (02:43–03:04 UTC, same build). 4/6 against 2/6 is within chance; a balanced count
on both builds, alternating, is what would tell. The earlier runs today also showed RepoGo's starting page sometimes
never moving on to a Next site after its first check (a 404): not seen in these runs.


## 2026-10-08 — Probes for 2.5× on Buffer functions, and the microbench's zlib gap

**What:** `benchmarks/probes/probe.mjs <case.js>` loads the shipped runtime (`d05ba0e`, 0.1.48, wasm files served) in
a cross-origin isolated page in Chromium 151.0.7922.34 and WebKit 26.5 (Playwright, Apple M3 Pro), and times each
case's current call against a variant in the same page: 7 batches after a warm-up, the median, µs/call. One run per
engine; iOS skipped (desktop probes, no runtime change). Pairs are `current → variant`.

| Case | Chromium | WebKit | Variant |
|---|---|---|---|
| `Buffer.from(hex)` 16 B | 0.284 → 0.237 | **0.209 → 0.041 (5.1×)** | `setPrototypeOf(Uint8Array.fromHex(s))`, no second view through the port's `from` |
| `Buffer.from(base64)` 16 B | 0.342 → 0.291 | **0.227 → 0.079 (2.9×)** | the same with `fromBase64` |
| `Buffer.from(hex / base64)` 1 KB | 0.519 → 0.491 / 0.461 → 0.517 | 0.395 → 0.226 / 0.433 → 0.315 | the same |
| `buffer.subarray` | **0.063 → 0.023 (2.7×)** | 0.059 → 0.038 | `class FastBuffer extends Uint8Array` (prototype chained to Buffer's, Node's design), not `setPrototypeOf` on a view |
| `Buffer.from(ascii, 60 chars)` | **0.515 → 0.168 (3.1×)** | 0.136 → 0.196 (slower) | `encodeInto` an 8 KB pool slice + FastBuffer (Node's pool) |
| `Buffer.from(utf8, 104 chars)` | 0.464 → 0.196 (2.4×) | 0.319 → 0.250 | the same |
| `Buffer.allocUnsafe(1024)` / `(64)` | 0.465 → 0.197 / 0.060 → 0.026 | 0.186 → 0.275 / 0.038 → 0.043 (slower) | pool + FastBuffer |
| `Buffer.concat(10×100 B)` | 0.464 → 0.201 (2.3×) | 0.301 → 0.264 | pool + FastBuffer |
| `buffer.equals(distinct 1 KB)` | 0.184 → 0.192 | 0.235 → 0.149 (1.6×) | four Int32 words per step, OR'd XORs |
| `buffer.indexOf(byte)` | 0.311 → 0.288 (JS loop) | 0.063 → 6.75 (JS loop) | none: Chromium's own `indexOf` is the cost |

- **`setPrototypeOf` is the Chromium cost:** a view over an existing buffer takes 0.021 µs, 0.055 once its prototype
  is set; `new FastBuffer(...)` is 0.021, and `readUInt32LE` on one is no slower (0.0044 µs either way).
- **The pool helps Chromium only:** WebKit makes views on a shared 8 KB buffer more slowly than fresh small arrays.
- **zlib in the microbench is pako:** `apis.html`'s server serves only `runtime.js`, so `zlib-rs.wasm` never loads.
  With it: `gunzipSync` 64 KB 34.2 µs Chromium / 35.3 WebKit, `gzipSync` 65.9 / 64.8 (the bench reported 273 / 222
  and 478 / 367; Node 9 and 103). The harness should serve the build's wasm files.


## 2026-10-08T03:54:13.333Z — Runtime API microbenchmarks

Commit `502dacf+wt`. Build SHA-256: `2119a4cd8d8427cd890dbfdc49dea29f90f7d0446d3acae754e78758eff0eb48` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer A/B, side base 0.1.48 (2119a4cd8d84)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_03-54-13_runtime-apis.json](2026-10-08_03-54-13_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T03:54:34.643Z — Runtime API microbenchmarks

Commit `502dacf+wt`. Build SHA-256: `c8a6615470852e285a99588bcb160d33178266a04144209a93e76f5b6a1462ec` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer A/B, side change d05ba0e+wt FastBuffer/adopt/pool (c8a661547085)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_03-54-34_runtime-apis.json](2026-10-08_03-54-34_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T03:54:55.634Z — Runtime API microbenchmarks

Commit `502dacf+wt`. Build SHA-256: `2119a4cd8d8427cd890dbfdc49dea29f90f7d0446d3acae754e78758eff0eb48` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer A/B, side base 0.1.48 (2119a4cd8d84)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_03-54-55_runtime-apis.json](2026-10-08_03-54-55_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T03:55:16.337Z — Runtime API microbenchmarks

Commit `502dacf+wt`. Build SHA-256: `c8a6615470852e285a99588bcb160d33178266a04144209a93e76f5b6a1462ec` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 27 cases; 0 errors. Filter: "buffer". Notes: Buffer A/B, side change d05ba0e+wt FastBuffer/adopt/pool (c8a661547085)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_03-55-16_runtime-apis.json](2026-10-08_03-55-16_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T03:55:49.378Z — Runtime API microbenchmarks

Commit `502dacf+wt`. Build SHA-256: `2119a4cd8d8427cd890dbfdc49dea29f90f7d0446d3acae754e78758eff0eb48` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 3 cases; 0 errors. Filter: "from(base64)". Notes: Recheck from(base64) 64 KB, side change (change = FastBuffer c8a661547085, base = 0.1.48 2119a4cd8d84)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_03-55-49_runtime-apis.json](2026-10-08_03-55-49_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T03:55:52.759Z — Runtime API microbenchmarks

Commit `502dacf+wt`. Build SHA-256: `c8a6615470852e285a99588bcb160d33178266a04144209a93e76f5b6a1462ec` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 3 cases; 0 errors. Filter: "from(base64)". Notes: Recheck from(base64) 64 KB, side buf (change = FastBuffer c8a661547085, base = 0.1.48 2119a4cd8d84)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_03-55-52_runtime-apis.json](2026-10-08_03-55-52_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T03:55:56.079Z — Runtime API microbenchmarks

Commit `502dacf+wt`. Build SHA-256: `2119a4cd8d8427cd890dbfdc49dea29f90f7d0446d3acae754e78758eff0eb48` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 3 cases; 0 errors. Filter: "from(base64)". Notes: Recheck from(base64) 64 KB, side change (change = FastBuffer c8a661547085, base = 0.1.48 2119a4cd8d84)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_03-55-56_runtime-apis.json](2026-10-08_03-55-56_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T03:55:59.404Z — Runtime API microbenchmarks

Commit `502dacf+wt`. Build SHA-256: `c8a6615470852e285a99588bcb160d33178266a04144209a93e76f5b6a1462ec` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 3 cases; 0 errors. Filter: "from(base64)". Notes: Recheck from(base64) 64 KB, side buf (change = FastBuffer c8a661547085, base = 0.1.48 2119a4cd8d84)

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_03-55-59_runtime-apis.json](2026-10-08_03-55-59_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08 — Buffers as FastBuffers, decodes kept, Node's pool in Chromium

**Change** (`502dacf+wt`, runtime `2119a4cd8d84` (0.1.48) → `c8a661547085`): `packages/node/src/buffer.js` makes
Buffers as Node does, `class FastBuffer extends Uint8Array` with Buffer's methods moved onto its prototype and
`Buffer.prototype` set to it (`getPrototypeOf(buf) === Buffer.prototype`, as in Node), for `alloc`, `allocUnsafe(Slow)`,
`concat`, `from` (strings, Uint8Array copies, ArrayBuffers) and `subarray`/`slice`, instead of `setPrototypeOf` on a
Uint8Array. Arrays the engine decoded (`fromHex`, `fromBase64`, `TextEncoder`) are kept in WebKit (their prototype
changed) and wrapped by a FastBuffer in Chromium. In V8 only (`Intl.v8BreakIterator`, or Node for the tests), small
`allocUnsafe`, `concat`, `from(string)` and copies come from an 8 KB pool, as Node's; `worker-threads.js` copies a
pool instead of transferring it. Tests: `test/buffer.test.mjs` (+2), unit 162/162, `node test/e2e.mjs` 93/93.

**Microbench** (`bench:apis --build … --filter buffer`, base, change, base, change; 7 samples; Chromium 151.0.7922.34,
WebKit 26.5, Apple M3 Pro; iOS skipped: not released yet): `2026-10-08_03-54-13` … `03-55-16_runtime-apis.json`.

| Case (µs) | Chromium base | Chromium change | WebKit base | WebKit change |
|---|---|---|---|---|
| Buffer.from(hex), 104 B | 0.313, 0.307 | 0.288, 0.251 | 0.203, 0.200 | **0.061, 0.055** |
| Buffer.from(base64) 16 B | 0.353, 0.369 | 0.331, 0.329 | 0.259, 0.271 | **0.083, 0.083** |
| Buffer.from(base64) 1 KB | 0.574, 0.569 | 0.507, 0.500 | 0.407, 0.405 | 0.288, 0.300 |
| buffer.subarray | 0.061, 0.061 | **0.023, 0.024** | 0.056, 0.055 | 0.047, 0.047 |
| Buffer.from(utf8 string), 104 chars | 0.463, 0.501 | **0.240, 0.244** | 0.299, 0.326 | 0.325, 0.305 |
| Buffer.concat(10×100 B) | 0.402, 0.389 | 0.262, 0.264 | 0.216, 0.214 | 0.187, 0.177 |
| Buffer.alloc(1024) | 0.305, 0.308 | 0.320, 0.309 | 0.123, 0.122 | 0.115, 0.112 |

The other 20 Buffer cases are within ±10% (readUInt32LE, equals, toString, copy unchanged). WebKit `from(base64)` 64 KB
read 13.06 µs once on the change; rechecked 2+2 (`--filter "from(base64)"`): 6.59, 8.91 base vs 6.40, 6.40 change.

**Apps**, the demo's `bench.mjs next-app express --browser all`, runtime swapped in `Sources/WebRuntime/Runtime/node`,
base, change, base, change (`2026-10-07_23-56-12.json` … `23-57-57.json`): 16/16 ok. next-app cold total Chromium
6.3, 6.3 s base vs 6.1, 7.0 s change; WebKit 8.8, 8.9 vs 7.2, 8.2; express 0.9–1.4 s both. One WebKit next-app edit →
reload read 3.5 s on the change; two more runs (`2026-10-07_23-58-38.json`) 0.45 and 0.49 s, as the base's 0.5 s.


## 2026-10-08 — 0.1.50 in RepoGo on the iPhone 14 Pro: every example

RepoGo Debug deployed with `ios-deploy:14pro` (deploy log `Runtime: … @ 0.1.50`; tag `c64d947`; RepoGo `cd5baf3a`+wt:
the 0.1.50 pin and others' uncommitted UI work), then all 16 examples copied with `IOS_DEVICECTL_ID=… ios-examples`
(node_modules not copied; whatever the phone already had stays), then one `scripts/repogo-bench.mjs` run over every
example on its port from the phone's `sites.json`. iPhone 14 Pro, iOS 26.6. Raw `2026-10-08_06-00-23_repogo-0.1.50.json`,
against `2026-10-08_05-36-32_repogo-0.1.49.json`. A RepoGo build was also deployed to the iPhone Air from this Mac
~5 min before the run (by mistake); it finished before the run began.

| Site (port) | 0.1.49 | 0.1.50 |
|---|---|---|
| express (5173) | — | server 0.5 s, page 1.39 s |
| hono (5174) | — | server 0 s, page 0.34 s |
| nest (5175) | — | server 8.3 s, page 8.92 s |
| next-app (5176) | not done by 45 s (confounded, see above) | server 4.9 s, Next ready 7.2 s, page 11.53 s (`GET /` handler 4.2 s) |
| nuxt (5177) | server 1.9 s, page 6.53 s | server 1.9 s, page 4.11 s, 150 requests |
| react-router (5179) | — | server 1.8 s, page 2.96 s |
| sveltekit-3 (5182) | server 10.8 s, page 14.11 s | server 12.8 s, page 15.00 s |
| sveltekit (5183) | — | server 7.6 s, page 9.59 s |
| astro (5187) | — | **failed**: exit 1 before listening (see below) |
| websocket (5188) | — | server 0.1 s, page 0.38 s |

The six Vite-only sites (react-counter 5178, svelte-5 5180, svelte 5181, tailwind 5184, tanstack-router 5185, vue
5186) run on the bundler, not Node, so they log no `Starting …` line and the script records them as "no start
logged" (and, wrongly, outcome `page`). From RepoGo's `browser navigation` lines, each first navigation finished:
react-counter 475 ms, svelte-5 265 ms, svelte 423 ms, tailwind 242 ms, tanstack-router 414 ms, vue 336 ms.

astro (launch `9973C0F6`): the host page took 30.1 s after host creation (`runtime-created` at 24.7 s), then `astro`
threw `Cannot find native binding` (a package's native optional dependency) and the worker reported WebKit's
`Attempted to assign to readonly property` (`runtime.js:56867`); `bun run dev` exited 1, and RepoGo reloaded its page.
One run; not retried. The single-run differences for nuxt, sveltekit-3 and next-app may be chance (next-app's 0.1.49
number is confounded); Chrome and WebKit were not run.


## 2026-10-08 — 0.1.51: Astro 7 on the Mac and the iPhone 14 Pro

Builds: `0.1.50` (`c64d947`) and `0.1.51` (`940dfaa`), each built clean in a worktree (0.1.50's rebuild matched its
committed files). Project: `apps/demo/examples/astro` (astro 7.3.7, vite 8.3.3, rolldown 1.2.13) with node_modules
from 0.1.51's Swift installer (`NODE_PACKAGES_LIVE=/tmp/astro-live swift test --filter installsAProject`, the phone's
layout: Rolldown's WebAssembly build with its own `@napi-rs/wasm-runtime` and emnapi 2.0.0-alpha.5, emnapi 1.11 at the
top). `node experiments/fs-store/desktop.mjs /tmp/astro-live --runtime <build>/Sources/WebRuntime/Runtime/node`, one
run per build, a first start then a restart on the same profile, Chromium 151.0.7922.34 and WebKit 26.5 (Playwright).

| Build | Chromium first | Chromium restart | WebKit first | WebKit restart |
|---|---|---|---|---|
| 0.1.50 | exit 1 before listening | — | exit 1 before listening | — |
| 0.1.51 | 200, ready 2.6 s, page 4.4 s | 200, ready 2.0 s, page 3.2 s | 200, ready 2.9 s, page 4.7 s | 200, ready 2.8 s, page 4.6 s |

Regression check, same method, sveltekit-3 installed by 0.1.51's Swift installer: 200 in both engines (Chromium
page 4.1 / 2.4 s, WebKit 3.3 / 3.2 s, first / restart). Not compared with 0.1.50 there.

Phone: RepoGo Debug with runtime 0.1.51 (RepoGo `cd5baf3a`+wt: the pin, others' UI work), iPhone 14 Pro, iOS 26.6,
one run with checkpoints extended to 90 s for the expected reinstall. Launch `4259C48A`: install 2.4 s (7 packages
added: Astro's and Satteri's WebAssembly builds, Rolldown's nested runtime), two real threads started, `GET /` 200
(`[200] / 20ms`) at 17,726 ms, with 6.8 s queued behind startup. No errors. 0.1.50's run (above): exit 1. The 17.7 s
includes the reinstall and Rolldown's first compile; a warm reopen was not measured.

## 2026-10-08 — SvelteKit starts 4–5× slower on the iPhone 14 Pro than on the Mac over the same NodeFS path

Exploratory diagnosis, no runtime change. Finding: [sucrase-rewrite-cache](../performance/findings/sucrase-rewrite-cache.md).
**Why:** looking for the largest startup cost on the phone that the desktop doesn't show. (Written earlier the same day
in the shared checkout, where another session's rewrite of this file dropped it uncommitted; restored here.)

- **Mac:** `node experiments/fs-store/desktop.mjs /tmp/sk3-diag --runtime <folder> --label sk3-diag`. Runtime: the
  shipped files at `391be9e` from `git archive` (0.1.50, `runtime.js` `9eef65214468`); the checkout was dirty with
  other sessions' work, which isn't in that folder. Project: `apps/demo/examples/sveltekit-3` at `391be9e`,
  `bun install`, then the native `@rolldown/binding-darwin-arm64` and `@img/sharp-darwin-arm64`/`libvips` removed and
  `@rolldown/binding-wasm32-wasi@1.2.12` and `@img/sharp-wasm32@0.35.5` (with `@napi-rs/wasm-runtime`, `@emnapi/*`,
  `@tybys/wasm-util`, `tslib`) added, as the phone's install has them. Chromium 151.0.7922.34 and WebKit 26.5
  (Playwright 1.62.1), Apple M3 Pro. Two harness runs; only the second's full output was kept (not committed), and of
  the first, WebKit's reopen: ready 2349 ms, page 3329 ms.

| Run 2 | Vite ready | First page | Calls to Swift |
|---|---|---|---|
| Chromium first open (store reset) | 1920 ms | 2603 ms | 7, 9 ms |
| Chromium reopen | 2139 ms | 2786 ms | 5, 7 ms |
| WebKit first open (store reset) | 2560 ms | 3716 ms | 7, 11 ms |
| WebKit reopen | 2468 ms | 3529 ms | 5, 7 ms |

- **Phone, from the dev logs:** sveltekit-3's `VITE v8.3.3 ready in` on the iPhone 14 Pro (iOS 26.6, RepoGo Debug)
  was 10.3–11.5 s on every load since 2026-10-08 02:43 UTC and 12.7 s in the 0.1.50 run
  (`2026-10-08_06-00-23_repogo-0.1.50.json`); plain sveltekit (Vite 7.3.6, no Rolldown) 7.6–14.4 s since 2026-10-07
  22:19. Earlier loads, which the 2026-10-07 log places on the iPhone Air (iOS 27.0), took 1.3–3.5 s (Vite 7) and
  3.2–7.5 s (Vite 8); the 3.3–3.5 s Vite 8 ones were restarts in a host up for minutes. On the same 14 Pro, nuxt and
  react-router, also on Vite, start in 1.8–1.9 s.
- **The gap:** in the 0.1.50 run sveltekit-3 made its package calls to Swift from 05:57:48 to :52 UTC, then nothing and
  no log line until :59, then Vite ready at 05:58:01. Plain sveltekit read `esbuild.wasm` (14 MB) and printed
  esbuild's tsconfig warning by 05:58:20, then nothing until ready at :27.
- **`DEBUG=vite:*` on the phone (diagnostic open, not a timing run):** an `environment.json` with
  `DEBUG=vite:*,vite-plugin-svelte:*,-vite:resolve-details` copied over Wi-Fi into the 14 Pro's
  `Documents/RepoGo/sveltekit-3-example` (`devicectl device copy to`, one file); sveltekit-3 opened once from a fresh
  launch (06:12:20 UTC, 0.1.50, run `muz538ot-y22m1b`). Vite ready in 10,701 ms, of which **`vite:config config file
  loaded in 8509.94ms`**; after it the dependency hashes matched ("Skipping") and Vite was ready within ~0.6 s. Inside
  the config load, package fetches ran 06:12:25–:29 (vite, rolldown and its WASM binding, enhanced-img's sharp and
  `sharp-wasm32`, svelte, `@sveltejs/adapter-auto`), then no call to Swift until `@sveltejs/vite-plugin-svelte` at :35.
  Debug logging itself adds time. The file was then made `{"services":[]}` (devicectl can't delete one file).
- **Sucrase over the ESM alone doesn't explain it:** in Node 22.19.0 on the Mac, Sucrase over all 466 `.js` files of
  `@sveltejs/kit/src`, `svelte/src/compiler`, vite-plugin-svelte, enhanced-img, vite-imagetools and imagetools-core
  (2.4 MB) takes 189 ms cold, 79 ms warm. (The cause was TypeScript's file, below.)
- **Not usable for this:** the `filesystem:*` counters in `request-filesystem` lines. `lifecycle.js`'s `sendAsync`
  timing runs to the end of an `await`; in next-app's 0.1.50 load, `filesystem:readdir` grew by 1,008 calls and
  1,737 ms during the first page with no `loopback:readdir` at all (now in
  [benchmark-validity](../performance/findings/benchmark-validity.md)).

## 2026-10-08 — The kept rewrites reach a dev command's runtime (0.1.53): SvelteKit on the iPhone 14 Pro ready in 1.2 s and 5.2 s on reopen

Finding: [sucrase-rewrite-cache](../performance/findings/sucrase-rewrite-cache.md).

**Measuring tool, 0.1.52 (`fec961c`):** `REPOGO_MODULE_TIMING` set in a run's environment makes the loader log one
`module-timing` line a second after its outermost load: modules, read, conversion (Sucrase), compile (the engine's
Function), own run and resolving, in ms, and the slowest 15 packages and 10 files. Set on the phone through the
project's `environment.json` (`services[0].env`), copied with `devicectl device copy to` over Wi-Fi.

**What 0.1.52 showed on the 14 Pro** (iOS 26.6, RepoGo Debug `cd5baf3a`+wt, runtime 0.1.52, deployed over Wi-Fi):

| Site (one fresh launch each) | Vite ready | Module loading | of which conversion | TypeScript's rewrite | Resolving |
|---|---|---|---|---|---|
| sveltekit-3 (06:25 UTC) | 10,573 ms | 10,025 ms | 6,902 ms | 5,895 ms | 1,414 ms |
| sveltekit (06:26 UTC) | 8,811 ms | 9,340 ms | 6,943 ms | 6,096 ms | 284 ms |

`typescript/lib/typescript.js` (9 MB, CommonJS) is rewritten for its `import()` calls; on the Mac the same rewrite takes
262–449 ms. The loader keeps such rewrites in the OPFS store (`transforms`), but `runNode`, the runtime a dev command
runs in, was created without them (`transforms=false`, seen with a debug build on the Mac), so every Vite start redid
it. Also seen: sveltekit's `@sveltejs/adapter-auto/index.js` read took 989 ms once (not seen again).

**The change, 0.1.53 (`84962e3`):** `runNode` passes `transforms`, as Next's start does. Unit tests 168/171 (3
skipped), `ship:check` matches.

**Desktop**, `experiments/fs-store/desktop.mjs` with the timing env set (a temporary copy, not committed), projects
`/tmp/sk-diag` (sveltekit at `391be9e`, `esbuild-wasm@0.28.2` and `@rollup/wasm-node` added, native builds removed) and
`/tmp/sk3-diag` (above). One run per build, baseline then change, not alternated; Chromium 151.0.7922.34, WebKit 26.5.

| Vite ready, ms | 0.1.52 first | 0.1.52 reopen | 0.1.53 first | 0.1.53 reopen |
|---|---|---|---|---|
| sveltekit, Chromium | 2092 | 1630 | 1672 | 769 |
| sveltekit, WebKit | 1887 | 1534 | 1757 | 828 |
| sveltekit-3, Chromium | 2268 | 2704 | 2169 | 1453 |
| sveltekit-3, WebKit | 2830 | 2658 | 2440 | 2019 |

TypeScript's rewrite on reopen: 262–449 ms → 0–3 ms (both projects, both engines).

**Phone, 0.1.53** (RepoGo `cd5baf3a`+wt, runtime 0.1.53, deployed over Wi-Fi; pin set by `runtime-pin`, not
committed in RepoGo). Each site opened from a fresh launch by `repogo://browser` deep link, twice: the first start
fills the cache (never written before for dev commands), the second is the reopen the change is for. Not
`scripts/repogo-bench.mjs`: a timing env was set and the reopen was the case under test.

| Site | Launch | Vite ready | Module loading | Conversion | TypeScript's rewrite | Resolving | Store entries at open |
|---|---|---|---|---|---|---|---|
| sveltekit-3 | 06:30:57, first | 11,493 ms | 10,934 ms | 7,010 ms | 5,911 ms | 1,860 ms | 2 |
| sveltekit-3 | 06:31:30, reopen | **5,235 ms** | 3,896 ms | 778 ms | 1 ms | 1,387 ms | 45 |
| sveltekit | 06:32:16, first | 8,359 ms | 8,857 ms | 6,876 ms | 6,027 ms | 941 ms | 144 |
| sveltekit | 06:32:47, reopen | **1,147 ms** | 1,652 ms | 601 ms | 0 ms | 35 ms | 179 |

sveltekit-3's reopen answered its first page at 7.8 s from the runtime's start (0.1.50 run: 15.0 s). Earlier
sveltekit-3 / sveltekit starts on this phone: 10.3–12.8 s and 7.6–14.4 s (section above). One run each; the
first-start numbers carry the timing env's logging, so they are not a comparison with 0.1.52. Still on reopen:
ES module conversion 0.6–0.8 s (Vite's chunk 416–522 ms) and, for sveltekit-3, 1.4 s resolving. Both
`environment.json` files were made `{"services":[]}` afterwards.
added: Astro's and Satteri's WebAssembly builds, Rolldown's nested runtime), two real threads started, `GET /` 200
(`[200] / 20ms`) at 17,726 ms, with 6.8 s queued behind startup. No errors. 0.1.50's run (above): exit 1. The 17.7 s
includes the reinstall and Rolldown's first compile; a warm reopen was not measured.


## 2026-10-08T04:18:40.622Z — Runtime API microbenchmarks

Commit `197b146`. Build SHA-256: `c8a6615470852e285a99588bcb160d33178266a04144209a93e76f5b6a1462ec` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 78 cases; 0 errors. Filter: "". Notes: finding benchmark-validity: exploratory API scan at 197b146 (built runtime from d5fd6e8); known harness omits WASM so zlib measures pako, not enabled Rust. Do not rank zlib from this scan. Other machine activity uncontrolled; no phone run.

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_04-18-40_runtime-apis.json](2026-10-08_04-18-40_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T04:20:17.323Z — Runtime API microbenchmarks

Commit `197b146+wt`. Build SHA-256: `c8a6615470852e285a99588bcb160d33178266a04144209a93e76f5b6a1462ec` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 50 ms per batch after at least 300 ms warm-up, 2 cases; 0 errors. Filter: "readdir". Notes: finding filesystem-objects: focused follow-up to 78-case scan at 197b146. Hypothesis: typed directory entry construction adds avoidable allocation/private-field cost in WebKit; verify the outlier before changing code. No source change; load average near 2.24; iOS skipped.

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_04-20-17_runtime-apis.json](2026-10-08_04-20-17_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T04:22:05.927Z — Runtime API microbenchmarks

Commit `197b146+wt`. Build SHA-256: `c8a6615470852e285a99588bcb160d33178266a04144209a93e76f5b6a1462ec` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 78 cases; 0 errors. Filter: "". Notes: Primordials A/B, side buf: buf = d5fd6e8 shipped (c8a661547085), prim = d5fd6e8+wt one wrapper per primordial

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_04-22-05_runtime-apis.json](2026-10-08_04-22-05_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T04:23:09.540Z — Runtime API microbenchmarks

Commit `197b146+wt`. Build SHA-256: `a1686451735e06f2c0630b819175ac06420c319efac9697b4a03dbdb34eeafea` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 78 cases; 0 errors. Filter: "". Notes: Primordials A/B, side prim: buf = d5fd6e8 shipped (c8a661547085), prim = d5fd6e8+wt one wrapper per primordial

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_04-23-09_runtime-apis.json](2026-10-08_04-23-09_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T04:24:09.362Z — Runtime API microbenchmarks

Commit `197b146+wt`. Build SHA-256: `c8a6615470852e285a99588bcb160d33178266a04144209a93e76f5b6a1462ec` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 78 cases; 0 errors. Filter: "". Notes: Primordials A/B, side buf: buf = d5fd6e8 shipped (c8a661547085), prim = d5fd6e8+wt one wrapper per primordial

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_04-24-09_runtime-apis.json](2026-10-08_04-24-09_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08T04:25:09.749Z — Runtime API microbenchmarks

Commit `197b146+wt`. Build SHA-256: `a1686451735e06f2c0630b819175ac06420c319efac9697b4a03dbdb34eeafea` (shipped artifact, not rebuilt automatically).

node v22.19.0, chromium 151.0.7922.34, webkit 26.5. ios: Not run: real-device Runtime Lab measurement remains necessary. Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.

7 samples per case, target 20 ms per batch after at least 100 ms warm-up, 78 cases; 0 errors. Filter: "". Notes: Primordials A/B, side prim: buf = d5fd6e8 shipped (c8a661547085), prim = d5fd6e8+wt one wrapper per primordial

Raw samples, medians, min/max, machine, build path and dirty-tree details: [2026-10-08_04-25-09_runtime-apis.json](2026-10-08_04-25-09_runtime-apis.json). This is a harness baseline, not evidence of an optimization.


## 2026-10-08 — Primordials one function each (no gain, reverted); setImmediate in a worker

**Primordials.** `vendor/node-lib.js` (Node's own path, url, querystring and the rest) gets its primordials from
`uncurry = (fn) => (self, ...args) => fn.apply(self, args)`, one closure for every method. A probe
(`benchmarks/probes/uncurry.js`) gave a loop of three such calls 0.051 µs while only one method had gone through it,
then 0.399 µs Chromium and 0.601 µs WebKit (direct calls 0.049 / 0.055); `Function.prototype.call.bind` was worse
(0.42 / 1.2–1.4). Compiling each wrapper apart (`new Function`, in `vendor-node.mjs` and the regenerated file,
identical) and A/B on every case, 2+2: path cases unchanged (join 0.161, 0.163 → 0.168, 0.175 µs Chromium; WebKit
0.291, 0.295 → 0.281, 0.292; relative 0.226, 0.227 → 0.216, 0.230 / 0.578, 0.594 → 0.603, 0.619), and no other case
outside its spread. Reverted: the JITs already handle the real modules' calls.

**setImmediate in a worker** (the runtime runs in one; the microbench page doesn't): `benchmarks/probes/imm.mjs`.
One awaited immediate through the MessageChannel: 2.1 µs Chromium, 6 µs WebKit (the bench page's 58 µs WebKit is a
main-thread cost). 100 queued at once: 163.5 µs / 190 µs with a message each, 7.5 / 5 µs with one message running
the queue (22–38×). Not changed: Node runs microtasks between immediates, and a batch would run them after all of
them, an order React's server renderers can see (timers.js).

## 2026-10-08 — Memory directory index exploration

Finding: `memory-directory-index`. API scan: `2026-10-08_04-18-40_runtime-apis.json` (78 cases, no errors); zlib is explicitly pako because the API harness omits WASM. WebKit had large sample spreads. Its typed-readdir outlier (16.432 µs) did not reproduce in the focused `2026-10-08_04-20-17_runtime-apis.json`: plain/typed readdir 2.412/2.448 µs, spreads 5.7/2.9%. No Dirent optimization is justified by that outlier.

The separate source finding: `memory.js` scans every overlay entry for each `readdir`/internal `names` call. Hypothesis: index immediate children so a listing scales with the requested directory. Required checks: preserve overlay merging, overwrites, removals, opaque recreation and renames; measure setup/mutation costs as well as reads.

Harness: `node benchmarks/micro/memory-directories.mjs <base> <change>`, fixture in `memory-directory-ops.js`. Production `files()` and `createRuntime().fs`, 16 files per folder, 1/128/512 folders. Each engine gets four fresh pages, baseline/change/baseline/change, 7 samples, >=150 ms warmup, 30 ms target/batch. Apple M3 Pro, Chromium 151.0.7922.34 and WebKit 26.5. No OS CPU, retained-heap or energy measurement. iOS skipped: desktop investigation, no release/deploy. Other sessions were active (initial load averages 2.24/3.36/4.55); not an otherwise-idle machine.

Baseline runtime is from `197b146` (runtime code `d5fd6e8`), hash `c8a6615470852e285a99588bcb160d33178266a04144209a93e76f5b6a1462ec`. All changes below are `197b146+wt`; raw JSON records dirty paths and harness hashes. A concurrent primordials edit entered the first rebuilt candidate; the first pair is diagnostic only. The second baseline snapshot adds that identical one-line `uncurry` edit to isolate the directory index. The third pair restores the original primordials and tries an extra unlink shortcut. Snapshot bytes are immutable for each run.

### 04-22-46: initial candidate; confounded by independent primordials edit

Raw: [2026-10-08_04-22-46_memory-directories.json](2026-10-08_04-22-46_memory-directories.json). Baseline SHA-256 `c8a6615470852e285a99588bcb160d33178266a04144209a93e76f5b6a1462ec`; change `a46bb95ce04682486563f06b7bf926178c507c8eb9097c144170def1540bd530`.

Each cell contains both independent run medians (µs/operation); full within-run samples and min/max are in JSON. Setup includes seeding files and one checked directory read.

| Operation, 8192 files | Chromium baseline | Chromium change | WebKit baseline | WebKit change |
|---|---|---|---|---|
| readdir types | 171.594, 170.938 | 2.706, 2.752 | 152.941, 153.526 | 2.667, 2.670 |
| write existing | 0.216, 0.208 | 0.214, 0.209 | 0.155, 0.149 | 0.153, 0.155 |
| create + unlink | 35.339, 35.598 | 40.287, 37.322 | 91.066, 92.022 | 97.379, 98.112 |
| seed memory | 15020.000, 14418.333 | 15430.000, 15210.000 | 5980.000, 6233.333 | 6748.000, 6876.000 |

### 04-25-16: aligned primordials on both sides; directory index only

Raw: [2026-10-08_04-25-16_memory-directories.json](2026-10-08_04-25-16_memory-directories.json). Baseline SHA-256 `a1686451735e06f2c0630b819175ac06420c319efac9697b4a03dbdb34eeafea`; change `a46bb95ce04682486563f06b7bf926178c507c8eb9097c144170def1540bd530`.

Each cell contains both independent run medians (µs/operation); full within-run samples and min/max are in JSON. Setup includes seeding files and one checked directory read.

| Operation, 8192 files | Chromium baseline | Chromium change | WebKit baseline | WebKit change |
|---|---|---|---|---|
| readdir types | 172.500, 172.784 | 2.717, 2.729 | 159.037, 158.443 | 2.843, 2.699 |
| write existing | 0.215, 0.244 | 0.208, 0.209 | 0.156, 0.157 | 0.167, 0.164 |
| create + unlink | 40.212, 43.729 | 47.140, 39.620 | 95.901, 94.412 | 327.660, 103.787 |
| seed memory | 16178.333, 15708.333 | 20416.667, 15686.667 | 6333.333, 6352.000 | 7244.000, 6900.000 |

### 04-27-07: directory index plus local-file deletion shortcut; shortcut dropped

Raw: [2026-10-08_04-27-07_memory-directories.json](2026-10-08_04-27-07_memory-directories.json). Baseline SHA-256 `c8a6615470852e285a99588bcb160d33178266a04144209a93e76f5b6a1462ec`; change `c575431b64e684ccf794160dc10d31222db75087465690b2d126da0c3d4e2b0e`.

Each cell contains both independent run medians (µs/operation); full within-run samples and min/max are in JSON. Setup includes seeding files and one checked directory read.

| Operation, 8192 files | Chromium baseline | Chromium change | WebKit baseline | WebKit change |
|---|---|---|---|---|
| readdir types | 173.031, 170.670 | 2.759, 2.647 | 156.432, 153.964 | 2.835, 2.763 |
| write existing | 0.207, 0.226 | 0.208, 0.210 | 0.156, 0.150 | 0.171, 0.167 |
| create + unlink | 36.220, 34.834 | 85.400, 78.118 | 93.926, 104.847 | 111.447, 92.366 |
| seed memory | 14501.667, 14876.667 | 15825.000, 16358.333 | 6990.000, 6848.000 | 10420.000, 27090.000 |

**Interpretation:** the directory-size scaling improvement repeats, but setup and mutation costs matter. The additional local-file deletion shortcut worsened the 8192-file Chromium create/unlink case (36.220/34.834 → 85.400/78.118 µs), so it was removed. Its cause is not established. Do not infer lower total CPU or phone/application improvement from the listing ratios. The candidate for app validation contains only the child index, with the original primordials on both sides.

## 2026-10-08 — Memory directory index application checks

Finding: [memory-directory-index](../performance/findings/memory-directory-index.md). Decision: retain a patch,
not an enabled runtime change. Synthetic listings improve strongly; setup/mutation tradeoffs and application
variance do not establish a whole-app win. The experimental direct-unlink shortcut was also dropped.

Four sequential invocations, baseline/change/baseline/change, each Next.js and SvelteKit on Chromium
151.0.7922.34 then WebKit 26.5, M3 Pro/macOS Darwin 25.6.0, Node 22.19.0. Each checks cold start,
reopen and edit/reload. All 16 browser/application cases passed both loads and edits. Playwright's WebKit
reopen recorded zero packages from cache, so do not interpret it as equivalent to Chromium's cached reopen.
Other sessions modified the demo and other runtime assets during the run; other machine activity was
uncontrolled. This is exploratory compatibility/timing evidence, not an isolated causal app speedup.
No actual CPU, heap, energy or iOS measurement. iPhone skipped: no release/deploy requested for this candidate.

`apps/demo/scripts/bench.mjs` now accepts `--runtime <snapshot-node-folder>`. It intercepts only runtime.js,
retaining response headers; other assets come from the running demo. Routing affects caching/overhead on both
sides. All cases confirmed snapshot hits (Chromium 4, WebKit 2). Run from apps/demo:
`node scripts/bench.mjs next-app sveltekit --browser all --runtime <snapshot-node-folder>`.
Runtime baseline is the original shipped snapshot at `197b146` (runtime code `d5fd6e8`), hash
`c8a6615470852e285a99588bcb160d33178266a04144209a93e76f5b6a1462ec`.
Change is index-only (no direct-unlink shortcut or temporary primordials change), hash
`9ca351c5239db6c790261d814a8ef786c1df6019db905f4de64a30c25c9d34c5`.
Checkout during the app runs was `a1e5bb3+wt`, with directory prototype, harness/tests/log and concurrent
Astro/install/natives/rolldown/demo work. Checkout identity does not identify the intercepted build.
Raw reports, in run order: `2026-10-08_00-29-17.json`, `2026-10-08_00-30-07.json`,
`2026-10-08_00-30-52.json`, `2026-10-08_00-31-45.json`. These ignored files remain local.

Each cell preserves both independent observations, in ms; these are not statistical confidence intervals.

| Engine/app | Baseline cold | Index cold | Baseline reopen | Index reopen | Baseline reopen edit | Index reopen edit |
|---|---|---|---|---|---|---|
| chromium/next-app | 7045, 8308 | 6136, 7601 | 5219, 6158 | 4858, 6304 | 357, 379 | 394, 395 |
| chromium/sveltekit | 3300, 3402 | 3090, 3821 | 2090, 2302 | 2150, 2863 | 321, 312 | 334, 313 |
| webkit/next-app | 10128, 8849 | 8088, 7308 | 9618, 8790 | 7759, 7474 | 466, 443 | 560, 512 |
| webkit/sveltekit | 3861, 4712 | 4027, 4100 | 3145, 3496 | 3197, 4194 | 413, 586 | 397, 459 |

Validation: directory merge/overwrite/delete/recreate/rename tests passed on the index prototype. The full
unit suite with the now-rejected unlink variant passed 165 tests, skipped 3, failed 0 (168 total).
Compatibility success does not erase its measured mutation regression. Source was restored by reversing only
our memory.js diff; the durable patch preserves the candidate and the new tests exercise the baseline too.


## 2026-10-08 — 0.1.49 in RepoGo on the iPhone 14 Pro: the first run after the upgrade

**What:** `node scripts/repogo-bench.mjs next-app:5176 sveltekit-3:5182 nuxt:5177`, one run, right after `bun run
ios-deploy:14pro` with runtime `0.1.49` (`3c4c879`; RepoGo `cd5baf3a`+wt, others' uncommitted UI work). Raw:
`2026-10-08_05-28-39_repogo-0.1.49.json`; compared with `2026-10-08_03-32-53_repogo-0.1.48.json`. iPhone 14 Pro, iOS 26.6.

| Site | 0.1.48 | 0.1.49 (first run after deploying) | Store at start |
|---|---|---|---|
| next-app | server 1.3 s, page 5.32 s | server 5.9 s, Next ready 8.4 s; page not requested in 45 s | reset, 0 entries; 270 puts, 119 MB |
| sveltekit-3 | web process ended (server 10.5 s) | page 14.68 s | reset, 0 entries |
| nuxt | server 1.9 s, page 6.41 s | server 3.0 s, page 10.31 s | kept, 893 entries; 987 hits (117 MB), 540 new puts (0.77 MB) |

Not comparable as a speed result: two stores started empty, and the third missed every file the new pack rules
ask for by itself (a package.json alone, single files in big folders), each a round trip to Swift at the phone's
cost. next-app's page was never requested: the starting page's first check got no answer it moved on from, the
RepoGo flake seen before, not the runtime. A comparable number needs a run with the stores filled by 0.1.49.


## 2026-10-08 — 0.1.49 on the iPhone 14 Pro, second run; next-app on the desktop

**Phone** (finding `pack-selection`, `swc-glue-errors`): `scripts/repogo-bench.mjs`, one run, at the user's request,
after the first run had filled the stores with 0.1.49's entries. Runtime `0.1.49` (`3c4c879`), RepoGo `cd5baf3a`+wt,
iPhone 14 Pro, iOS 26.6. Raw `2026-10-08_05-36-32_repogo-0.1.49.json`, against `2026-10-08_03-32-53_repogo-0.1.48.json`.

| Site | 0.1.48 | 0.1.49, second run |
|---|---|---|
| next-app | server 1.3 s, page 5.32 s | not done by 45 s: Next created at 0.6 s, never prepared |
| sveltekit-3 | web process ended (server 10.5 s) | server 10.8 s, page 14.11 s |
| nuxt | server 1.9 s, page 6.41 s | server 1.9 s, page 6.53 s |

next-app (launch `CB80A8F3`): the store opened with 421 entries (167 MB), the warm batch came, then 23 package.json
reads went to Swift one at a time (1.4–3.7 ms each; `next/package.json` twice), then `next-created` at 600 ms and no
runtime line after 05:31:19 but the change checks (`fs sources`, every second until 05:35:46). The app stayed alive;
`devicectl`'s relaunch for the next site took until 05:35:45. Cause unknown; with the first run (Next prepared at
8.4 s, its page never requested), Next didn't finish on either 0.1.49 phone run, where it did on 0.1.48.

**Desktop** (same builds: `0.1.48` `2119a4cd8d84`, `0.1.49` `9eef65214468`; `experiments/fs-store/desktop.mjs
apps/demo/examples/next-app --runtime …`, warm list removed first, one run each, 0.1.48 first): all 200.
Chromium first 5.00 → 4.38 s, reopen 2.46 → 2.28 s; WebKit first 5.60 → 4.83 s, reopen 2.78 → 2.82 s. Swift calls
on a first open 421 → 539, reopen 76 → 79. The stall did not reproduce.


## 2026-10-08 — next-app opened by hand on 0.1.49, iPhone 14 Pro

next-app copied fresh (`bun run ios-examples next-app --device "14 Pro"`) and opened by the user in RepoGo (runtime
`0.1.49`, RepoGo `cd5baf3a`+wt), read from the dev logs (launch `09E2C7E0`, run `muz41sxw-yjf2mm`): store reset (0
entries), `next-prepared` at 7172 ms ("The server started in 4.9 s"), `GET / 200 in 4.3s (next.js: 4.2s)`, the
first page's requests done at 11.6 s; 378 store puts, 153 MB. One cold load, not comparable with the warm 0.1.48 run.

The second scripted run's next-app stall (05:31 UTC) overlapped another session's `ios-deploy` to the iPhone Air
from this Mac (its deploy log, 05:32 UTC, `-destination id=<device-id>`); `devicectl`'s relaunch of the
14 Pro waited until it ended. That run's next-app result is confounded, not evidence of a runtime fault.

## 2026-10-08 — WebSocket copy and memory append probes

Findings: `websocket-write-copies`, `memory-append-growth`. Exploratory source-module probes, not shipped-runtime
or app latency measurements. Hypotheses set before running: remove redundant copies from corked WebSocket
writes; determine whether full-prefix copying makes fragmented memory-file writes expensive. Keep the socket
candidate only if both engines improve while preserving one output buffer, byte order and independent ownership.
Do not adopt append batching without proving visibility and persistence semantics. Neither is enabled by this work.

Command: `bun benchmarks/probes/copy-costs.mjs`. The runner freezes packages/node/src in a temporary folder,
bundles the actual UpgradedSocket/files/Buffer modules, exports the otherwise private socket for probing,
and changes only `_writev` in the second bundle. Runtime buffer/events/string_decoder/process aliases are used;
this is not the complete runtime bundle. No WASM-sensitive operation is measured. Socket setup and input buffers
are outside timing; timed call is `_writev` plus callback and output assignment, excluding stream scheduling,
network and transport. A separate cork/write/end check covers strings, empty chunks, offset views and ownership.
Append calls use production files().send with no persistence; each operation resets and writes exactly 1 MiB,
then preflight reads/checks the final file. Append implementation is identical in both bundles: the four pages
are repeated observations, not an append optimization A/B. GC is not forced.

Order: sequential Chromium then WebKit; fresh pages baseline/change/baseline/change each. Seven samples per
case, 20 ms target and at least 100 ms warmup; full samples/spread retained in raw JSON. All 64 case preflights
and eight corked-stream checks passed. Machine activity uncontrolled; other sessions have broad uncommitted
app/runtime changes. No application profile, CPU/energy, retained/peak heap, Swift transport or iOS measurement.
iOS skipped because these isolated candidates have no release/deployment. Source and bundle hashes establish
what ran despite changes elsewhere in the working tree. Node native timing skipped: browser-copy investigation.

Checkout: `391be9e73ddd3f1217bc929a6feff6841c50ffed` +wt (existing runtime/app/SDK edits and earlier directory experiment; new probes). Host: {'cpu': 'Apple M3 Pro', 'os': '25.6.0'}. Engines: chromium 151.0.7922.34, webkit 26.5.

Raw local report: `2026-10-08_06-12-56_copy-costs.json`. Local frozen source and bundles: `/var/folders/1w/7881b0ls53j4bvsyv413jqvm0000gn/T/runtime-copy-probe-Buc6ok`.

| Identity | SHA-256 |
|---|---|
| http.js | `0f96da5d08aa1577806ed215014e8cf250323f728432d59756101e973a5194c6` |
| memory.js | `129ff4da78ef3190380e1f6b3d3b81d10497700bf94f8b8a58e2adbaeccdf1d2` |
| files.js | `402a6440661f9b58bcb226b1bb29863cd58cf2af3cd3deaa1fa5654d0a1ecaf8` |
| buffer.js | `e39b13828872282d1904e688c3b48cdcc8cc124105d65e18223f0c9e6f263d15` |
| process-shim.cjs | `50db5f892a82896d8154330a369895157e755dc6636a062981fadafe89fc5dd2` |
| base | `1b66f655cb3cd488868389efb18a9081d41212350df67afb3a4cff3a93affbe3` |
| change | `9d37617f8997ff3922ab2d37660208465a886498b67e03af4498ece972535f26` |
| harness | `d5e150839576e548391c3122b34732e3a09d6fd908b82e5e0d38648c8b845618` |

Per-case medians below are µs/operation. Preserve both independent rounds; values in parentheses are each round’s sample minimum–maximum. Append labels B/C identify pages only, not different append code.

| Engine / case | B1 | C1 | B2 | C2 |
|---|---|---|---|---|
| chromium / websocket writev: 64 byte payload | 0.306 (0.305–0.314) | 0.233 (0.230–0.238) | 0.305 (0.302–0.306) | 0.233 (0.231–0.236) |
| chromium / websocket writev: 4096 byte payload | 1.429 (1.397–1.461) | 0.582 (0.577–0.602) | 1.395 (1.346–1.514) | 0.540 (0.529–0.568) |
| chromium / websocket writev: 65536 byte payload | 8.431 (8.180–8.809) | 3.019 (2.613–3.176) | 9.048 (8.789–9.565) | 2.747 (2.622–2.885) |
| chromium / websocket writev: 1048576 byte payload | 185.088 (176.316–214.035) | 59.706 (58.529–64.412) | 200.000 (193.684–204.211) | 70.126 (61.635–74.528) |
| chromium / memory append: 1 MiB in 1 chunks | 66.954 (57.759–80.172) | 63.750 (57.812–65.625) | 62.939 (60.703–64.537) | 67.021 (64.184–69.504) |
| chromium / memory append: 1 MiB in 16 chunks | 366.667 (345.614–426.316) | 349.153 (342.373–357.627) | 337.931 (331.034–346.552) | 356.897 (341.379–370.690) |
| chromium / memory append: 1 MiB in 64 chunks | 1425.000 (1343.750–1543.750) | 1562.500 (1412.500–1618.750) | 1450.000 (1350.000–1485.714) | 1471.429 (1442.857–1592.857) |
| chromium / memory append: 1 MiB in 256 chunks | 6225.000 (6100.000–6675.000) | 6550.000 (6125.000–8025.000) | 6300.000 (5925.000–7925.000) | 6150.000 (6125.000–7250.000) |
| webkit / websocket writev: 64 byte payload | 0.142 (0.134–0.150) | 0.040 (0.038–0.043) | 0.136 (0.128–0.152) | 0.042 (0.040–0.045) |
| webkit / websocket writev: 4096 byte payload | 0.812 (0.750–0.812) | 0.241 (0.241–0.262) | 0.812 (0.750–0.938) | 0.276 (0.262–0.276) |
| webkit / websocket writev: 65536 byte payload | 4.686 (3.749–4.686) | 1.347 (1.286–1.409) | 4.375 (4.375–6.250) | 1.265 (1.265–1.455) |
| webkit / websocket writev: 1048576 byte payload | 87.500 (87.500–100.000) | 26.455 (21.164–26.455) | 71.685 (64.516–78.853) | 25.000 (21.875–25.000) |
| webkit / memory append: 1 MiB in 1 chunks | 23.750 (21.250–26.250) | 22.288 (22.288–28.232) | 22.436 (21.368–29.915) | 22.523 (21.396–23.649) |
| webkit / memory append: 1 MiB in 16 chunks | 210.526 (200.000–221.053) | 210.526 (200.000–210.526) | 210.000 (200.000–220.000) | 223.404 (202.128–234.043) |
| webkit / memory append: 1 MiB in 64 chunks | 800.000 (800.000–800.000) | 800.000 (760.000–840.000) | 851.852 (814.815–925.926) | 880.000 (800.000–920.000) |
| webkit / memory append: 1 MiB in 256 chunks | 3142.857 (3000.000–3285.714) | 3142.857 (3000.000–3285.714) | 3142.857 (3000.000–3285.714) | 3142.857 (3000.000–3142.857) |

Decision: preserve the socket candidate in the reproduction runner; no default runtime edit. Its benefit is
consistent in both engines but application write sizes/counts remain unknown. Append growth merits profiling
before introducing capacity/chunk storage. Source inspection implies 128.5 MiB of destination bytes copied
for 256 equal chunks producing 1 MiB (sum 1..256 × 4 KiB); this is an algorithmic calculation, not a measured
allocation/CPU counter. One-shot versus fragmented writes also differ in dispatch count and visibility.


## 2026-10-08 — package.json reads remembered and taken from stored packs (finding `pack-selection`)

Change (`cached.js`, on `b5fb322`): an installed package's package.json read alone is kept in memory for the run,
and when the OPFS store already has the package's pack (`transport.cheap`), the read takes the pack instead of a
trip to Swift. Why: on 0.1.49's second phone run 23 package.json reads went to Swift (1.4–3.7 ms each, next's twice)
although their packages' packs were in the store: the first run had stored them as packs (the warm list replayed
0.1.48's whole packs), never as lone reads.

Desktop, next-app over nodefs-serve, Chromium 151.0.7922.34 and WebKit 26.5, builds `9eef65214468` (0.1.49) and
`c0e8e3d0c6ac` (change; worktree build with Sucrase's patch applied by hand), each after a 0.1.48 priming run, one
first open + reopen each (`/tmp/man-*.txt`, local): all 200; first open Swift reads 155 → 146 and calls 540 → 531 in
both engines; reopen 79 calls / 6 reads on both. The phone condition didn't reproduce: these first opens didn't
replay the primed list, and the reopens found the lone reads in the store. iOS not run (not released).

## 2026-10-08 — Blob URL reads against the runtime's transports (exploratory)

Finding: [`blob-url-reads`](../performance/findings/blob-url-reads.md). Commit `5c1c3cc+wt` (the tree carried other
sessions' uncommitted work; the probe loads no runtime code, so none of it ran). Raw:
`benchmarks/2026-10-08_022502_blob-url-reads.json` (local). Command: `node benchmarks/probes/blob-url-reads.mjs`.
Chromium 151.0.7922.34 and WebKit 26.5 (Playwright, headless), Apple M3 Pro; iOS skipped. One run per engine,
cross-origin isolated page; each cell is µs per read in a worker, median of 7 batches (200 reads; 30 at 1 MB), each
read checked for length and end bytes. The "HTTP route" is this Node server with `no-store`, standing in for Swift's
loopback route; it isn't Swift. The SAB case is a holder worker copying into a SharedArrayBuffer and the reader
copying out (`slice`), store.js's shape without OPFS.

| µs per read (Chromium / WebKit) | 4 KB | 64 KB | 1 MB |
|---|---|---|---|
| sync: XHR blob URL | 148 / 42 | 205 / 31 | 659 / 86 |
| sync: XHR HTTP route | 308 / 488 | 343 / 622 | 899 / 1242 |
| sync: FileReaderSync of the Blob | 47 / 155 | 72 / 189 | 242 / 321 |
| sync: SAB + Atomics.wait | **6.7 / 5.4** | **17.9 / 9.1** | **157 / 41** |
| async: fetch blob URL | 134 / 31 | 328 / 44 | 4320 / 81 |
| async: fetch HTTP route | 260 / 551 | 328 / 681 | 1250 / 914 |
| async: blob.arrayBuffer() | 48 / 174 | 59 / 195 | 189 / 319 |
| new Blob + createObjectURL + revoke | 93 / 13 | 133 / 23 | 235 / 116 |

Measured: a blob URL read is 2× (Chromium) to 12–20× (WebKit) quicker than a fresh HTTP round trip, and
2–8× slower than the SAB copy in every engine and size. Chromium's async fetch of a 1 MB blob URL took 4.3 ms.
Not measured: CPU across processes, memory, the phone, Swift's real route. Spreads are in the raw JSON; a few
batches had outliers (Chromium 64 KB FileReaderSync max 1354 µs, 1 MB HTTP max 32 ms).

## 2026-10-08 — Bridge base64 against the engine's toBase64 / fromBase64 (probe)

Candidate from the 2026-10-08 hot-path review (item 3): the bytes crossing to Swift (worker.js `base64`, 64 KB a
`stream-read`; host.js `base64` for socket bytes) are encoded with `String.fromCharCode(...chunk)` + `btoa`, and
request bodies decoded with `Uint8Array.from(atob(text), …)`, while buffer.js already uses the engine's
`Uint8Array.prototype.toBase64` / `Uint8Array.fromBase64` where they exist (Chromium 140+, Safari 18.2+). Commit
`07f011f+wt` (the tree carried other sessions' uncommitted work; the probe loads no runtime code, so none of it
ran). Raw: `benchmarks/2026-10-08_06-47-58_bridge-base64.json` (local). Command:
`node benchmarks/probes/bridge-base64.mjs` with the demo on port 3000 (origin only). Chromium 151.0.7922.34 and
WebKit 26.5 (Playwright, headless), Apple M3 Pro, laptop otherwise idle; iOS skipped. A Blob worker (the runtime
runs in one); each cell is µs per call, median of 7 batches, each batch calibrated to ~20 ms (a first run with a
fixed count read 0 in WebKit, whose clock steps by 100 µs; discarded). Two rounds in A/B/A/B order; the rounds
agree within 5% except Chromium 1 MB native encode (52.6 / 88 µs). Native output was checked equal to the current
encoder's at each size. Both engines report `toBase64` and `fromBase64` present.

| µs per call (Chromium / WebKit) | 4 KB | 64 KB | 1 MB |
|---|---|---|---|
| encode: current `fromCharCode` + `btoa` | 63.9 / 40.5 | 1018 / 617 | 16,730 / 9,825 |
| encode: `bytes.toBase64()` | **0.27 / 0.36** | **3.2 / 3.7** | **52.6–88 / 56.3** |
| decode: current `Uint8Array.from(atob)` | 129 / 23.4 | 2039 / 359 | 33,230 / 6,075 |
| decode: `atob` + charCodeAt loop | 23.7 / 8.7 | 101 / 135 | 1,715 / 2,150 |
| decode: `Uint8Array.fromBase64(text)` | **1.0 / 0.55** | **10.4 / 6.1** | **212 / 95.8** |

Measured: the native encoder is 160–320× the current one and the native decoder 60–200× in both engines, at every
size; the current decoder's cost is the mapping callback, since a plain loop is already 3–20× quicker. In
absolute terms the current path costs about 1 ms (Chromium) or 0.6 ms (WebKit) of worker time per 64 KB chunk
sent, so a 2.8 MB page body is roughly 44 / 27 ms of pure CPU on the Mac, and the phone's JavaScriptCore is slower
than the Mac's. Not measured: the phone, Swift's `Data(base64Encoded:)` on the other side, the
`evaluateJavaScript` string crossing itself, or an app-level load. A fallback to the current code is still
needed where `toBase64` is missing (Chromium before 140, Safari before 18.2).

**Implemented in source, not released** (same day, `07f011f+wt`): worker.js and host.js use `toBase64` / `fromBase64`
when the engine has them, the loops otherwise (`fromBase64` is stricter than `atob`, so what it refuses goes the old
way); the streamed response's `response` lifecycle line now carries `encodeMS`, the chunks' base64 time, so a phone
load can report the saving directly. Verified: `node packages/node/test/bridge-base64.browser.mjs` drives host.html
on the demo's next-app origin in Chromium 151 and WebKit 26.5, a 300 KB GET read as base64 (5 chunks) decodes to
the bytes-path body, and a 70,000-byte POST sent as base64 echoes back byte for byte, both engines. The demo's
streaming, preview, websocket and demo specs: 45 passed, one WebKit back/forward test failed, then passed 4/4 with
the shipped worker alternated old/native (the desktop never calls these helpers: its bodies are bytes), so that
failure is intermittent and not this change. Whole-response time on the Mac (host.html on the demo's next-app origin, a `node` server answering a 3 MB body,
read as 48 base64 chunks through repogoStreamOpen/Read; 6 reads each, median; shipped worker alternated
old/native/old/native): **Chromium 56 / 54 → 3.8 / 3.7 ms, WebKit 41 / 37 → 4 / 5 ms**; the same body as bytes
2–4 ms either side, so base64 now costs about what bytes do. Not yet measured: `encodeMS` on the phone; that needs a
release.


## 2026-10-08 — next-app with every file in page memory, iOS Safari (exploratory)

**Question:** is next-app faster on the phone when no file comes from Swift? Not a RepoGo run: the deployed demo's
bench (`https://runtime.jhak.im/bench/runtime/next-app?isolated=1&log=https://8dvj5odlxndp.repogo.dev`, demo
`021e609`, shipped runtime `fa4625550513`) installs the example from npm into the session's in-memory files (Cache
API warm: 47 packages from cache) and runs `next dev`; every read is answered in the worker. It sent its steps and
lifecycle lines to RepoGo's log server through the Mac's demo (`/bench/log`, category `safari-bench`). One run,
opened by the user in Safari, 07:25:48 UTC. iPhone Air (the user's word), UA `iPhone OS 18_7 … Version/27.0`.

| Step | ms |
|---|---|
| session created | 693 |
| `npm install` (cache) | 889 |
| `next dev` ready (`next-prepared` at 1,986 ms of the runtime's clock) | 1,094 |
| first page loaded in the frame | 3,799 |
| total, page start to first page | 6,476 |
| edit to reload | 349 |

Startup filesystem (`startup-filesystem`): 843 reads, 77 MB, 8 ms summed; 5,989 stats 13 ms; 1,565 realpaths;
37 readdirs 36 ms. All in memory, so file access cost tens of ms in total.

**Against RepoGo (earlier rows, iPhone 14 Pro, iOS 26.6):** 0.1.48 warm: server 1.3 s, page 5.32 s; 0.1.49 cold by
hand: `next-prepared` 7.17 s, page requests done 11.6 s; 0.1.50 scripted: page 11.53 s. Not a like-for-like A/B: the
Air against the 14 Pro, Safari against RepoGo's WKWebView, a page-start clock against RepoGo's
launch/host clocks, an npm-installed tree against RepoGo's Swift-installed one, and a single run. What it does show:
with no Swift round trips, Next prepares in about 2 s and the filesystem is not the cost; the first page's ~3.8 s is
Next's compile. Next: the same bench on the 14 Pro, or RepoGo's next-app on the Air, for a same-device comparison.


## 2026-10-08 — next-app on 0.1.54 in RepoGo on the iPhone Air, against Safari on the same phone (exploratory)

Follows the Safari section above (the earlier Safari run was on the Air). Runtime `0.1.54` (`4dfb0cd`, tagged for
this), RepoGo pinned to it and `ios-deploy`ed to the Air (iPhone18,4) with others' uncommitted UI work in its tree.

**Safari, all in page memory** (`/bench/runtime/next-app`, 4 runs, 07:25–07:29 UTC): `next-prepared` 1,676–1,986 ms
of the runtime's clock; first page in the frame 3.60–3.87 s; page start to first page 6.25–6.89 s. Startup
filesystem 843 reads 8 ms, 5,989 stats 13 ms.

**RepoGo, first open by hand** (07:29:54, port 5179, run `muz7uypq-bh6q46`): store empty (0 hits; 464 puts, 153 MB).
`next-prepared` 5,631 ms, `GET / 200 in 5.0s`. Swift calls before `next-prepared` (summed per op, overlapping):
`pack-folder` 170 / 1,950 ms, `tree` 18 / 932 ms, `read` 112 / 870 ms, `pack` 6 / 168 ms, `stat` 22 / 108 ms,
`list` 4 / 23 ms. The project wasn't named in the logs; served `/api/todos` and `/api/og` and its filesystem counts
equal the Safari bench's (5,989 stats, 1,565 realpaths), so next-app.

**RepoGo, scripted** (`repogo-bench.mjs next-app:5179 --device <Air>`, 12:03:44, launch `6E45350E`, after
`ios-examples next-app` copied the project over): the store opened warm (498 entries, 156 MB, not reset) and the warm
batch came in 38 ms; Next reached `next-created` at 876 ms, then at 12:03:56 a synchronous Swift request
(`syncRequest` in `loopback.js`, from `mkdirSync` in Next's `writeRouteTypesManifest`, through the store) threw
`19: A network error occurred` after its one retry. RepoGo reloaded the host page; Next did not start again.
"Not done by 45 s." Not retried. Cause unknown: the request's path isn't logged, and the app logged main-thread
stalls around it. A warm RepoGo number on the Air is still missing.

## 2026-10-08 — next-app, sveltekit-3 and nuxt on 0.1.54 and 0.1.55 in RepoGo on the iPhone 14 Pro

RepoGo Debug on the 14 Pro (iPhone15,2), `ios-deploy:14pro` with others' uncommitted UI work in RepoGo's tree.
The examples were copied fresh (`IOS_DEVICECTL_ID=<14 Pro> bun run ios-examples`, all 16); the phone had no saved
ports, so they took 5173–5188 in alphabetical order (next-app 5177, nuxt 5178, sveltekit-3 5183; `AGENTS.md`'s
5176/5177/5182 no longer hold). `repogo-bench.mjs` now reads them from `LocalHost/sites.json` on the phone.

**Invalid runs, kept:** `2026-10-08_12-08-02_repogo-0.1.54.json` ran before the examples were copied (no site
started); `2026-10-08_12-10-30_repogo-0.1.54.json` used the old ports, so its labels are wrong (its "nuxt" on 5177 was
next-app: `GET / 200 in 5.5s`).

**0.1.54, first open after the copy** (`2026-10-08_12-15-53`; next-app had installed in the mislabelled run):
next-app server 1.3 s, page 5.33 s; sveltekit-3 server 18.4 s, then the web process ended (by 30 s), no page;
nuxt page 19.2 s, 149 requests. next-app again (`12-24-29`, warm): server 1.6 s, page 5.94 s.

**0.1.55** (`9b4e122`: a failed sync loopback request's error now names its method, path, body size and each try's
time; `2026-10-08_12-27-11_repogo-0.1.55.json`), all three warm: next-app server 1.3 s, page 5.41 s; sveltekit-3
server 4.8 s, page 8.47 s, 80 requests; nuxt server 1.5 s, page 3.73 s. No `failed:` or network error logged, so the
Air's `mkdirSync` failure did not recur here; its cause is still unknown.

Cold against warm, one run each: the sveltekit-3 and nuxt differences are the package store, not 0.1.55's change,
which only touches the error path. The sveltekit-3 web process ending on the 14 Pro has happened before.

## 2026-10-08 — next-app in Runtime Lab on the iPhone 14 Pro, against RepoGo on the same phone

Runtime at `bfecaf5` (0.1.55's runtime plus docs), Lab installed from this tree (`apps/lab/scripts/install.sh`), iPhone
14 Pro, iOS 26.6. `lab.mjs stage apps/demo/examples/next-app --dependencies` (check: `title` = "Next.js in the
browser"), run `next-app-e2c952df-12796422`; raw report `benchmarks/2026-10-08_15-17-00_lab-next-app.json`
(gitignored). One run; Chrome and Safari skipped.

**Cold (store empty), passed:** `next-prepared` 6,812 ms (stage 5,048 ms); `GET / 200 in 4.2s (next.js: 4.1s)`; check
passed at 12.89 s. Swift round trips by 11.1 s (summed per op, overlapping, not wall time): `pack-folder` 235 / 1,646 ms
(47.7 MB), `tree` 49 / 1,152 ms, `sources` 3 / 1,170 ms, `read` 145 / 543 ms (54.3 MB), `pack` 28 / 420 ms, `stat` 52 /
116 ms (all 52 missing). In the runtime: 6,729 stats (3,901 failed) 3.3 s, 1,046 readdirs 3.5 s, 1,630 reads 4.0 s,
12,034 lstats summed 110 s (summed across overlapping calls; not a latency, but far above RepoGo's counts: worth a
look).

**Warm reload, failed:** the page loaded (DOM complete 471 ms, check text found at 570 ms), but two `TypeError: Load
failed` browser errors failed the phase. Which requests failed isn't in the report. Not retried.

**Against RepoGo on the 14 Pro** (sections above): not like for like. RepoGo's 0.1.55 run was warm (store full;
`next-prepared` 1.46 s, first page 5.41 s); Lab's was cold. The nearest cold RepoGo 14 Pro number is 0.1.49's
(`next-prepared` 7.17 s, `GET / 200 in 4.3s`), close to Lab's 6.81 s / 4.2 s. A cold RepoGo run on 0.1.55 or a warm Lab
open would make the comparison.

## 2026-10-08 — next-app in Runtime Lab on the 14 Pro again: the reload failure was the page being left

**Why the earlier reload failed (observed, then confirmed):** in run `next-app-e2c952df-12796422`, both `TypeError:
Load failed` errors came 128 ms after Lab started the reload, before the new page's `GET /`; the cold page's two
`/api/todos` fetches (its check passes on the title before the client fetch is done) were still in flight, and their
responses arrived after the navigation cancelled them. Lab counted every error in the web view against the phase.
Lab now reports an error from a page marked `__labLeaving` (set by `load` before navigating) as `left-page-error`,
kept in the events and not failing the phase (`apps/lab/Sources/Lab.swift`, README).

**Clean starts:** already so. Each run has a new persistent `WKWebsiteDataStore` per web view (earlier ones removed),
a freshly staged project without `.next`, and the example's `node_modules` has no `.cache`; the cold run's store had 0
hits. OS and engine caches aren't guaranteed cold (README).

**Run** `next-app-05cc5c26-5b5c8685` (`c6bcfc4`+wt: the Lab change; runtime hash `cc04a5f29a6e`, harness
`17cc6f8f282f`; raw `benchmarks/2026-10-08_15-23-52_lab-next-app.json`), one each, iPhone 14 Pro iOS 26.6:

| Phase | `next-prepared` | `GET /` | Check passed | Store hits |
|---|---|---|---|---|
| cold | 6,899 ms | 4.1 s | 12.60 s | 0 |
| warm (reload) | — | 47 ms | 0.57 s (two `left-page-error`) | — |
| restart (same store) | 1,323 ms | 2.2 s | 4.89 s | 358 |

Lab's restart is the nearest to RepoGo's warm open (14 Pro, 0.1.55: `next-prepared` 1.46 s, first page 5.41 s), but not
the same: Lab doesn't answer NodeFS's `batch`, has no HMR socket, and its first page time is the check, not
`response` `elapsedMS`. The cold number matches the earlier Lab run (6.81 s) and RepoGo 0.1.49's cold 7.17 s.

**Failed-stats idea (plan item 2), reviewed in source, no benchmark:** a missing path under a loaded folder is
already answered from its parent's listing with no Swift trip (`cached.js` `walk`, memoized in `resolved`); the
loader uses `throwIfNoEntry: false`. The `filesystem:*` counters time only the lookup chain (not the ENOENT Error), and
sum overlapping async calls, so the 1.8–3.3 s summed isn't wall time. No flag built: the remaining cost, if any, is
Error construction for Next's/webpack's own resolver catching failed stats, which needs a profile first.

## 2026-10-08 — First start with the file list in one batch (B) against one request per file (A), Runtime Lab, 14 Pro (exploratory)

Plan `plans/cold-start-files.md` item 1. Lab changes (`d427b52`+wt): Lab's server answers NodeFS `batch` (`NodeFS.batch`, as
RepoGo's `NodeSites` does), and `stage --warm <fetched.json>` puts an earlier run's warm list at
`node_modules/.cache/repogo/fetched.json`, so the runtime's existing `warmUp` (`cached.js`) asks for it in one batch on
the cold start; without `--warm`, staging removes any list. The list is the phone's own, saved by A's first run
(`next-app-0b99d029-60a6c94a`): 327 requests, 49 `tree`, 8 `list`, 32 `pack`, 238 `pack-folder`, ~67 MB; `warmUp` keeps
packs to 48 MB (0.75 × the 64 MB budget).

iPhone 14 Pro, iOS 26.6, runtime 0.1.55 (`cc04a5f2`-era shipped files), harness `c24ea9fc`, one Lab install for all
six. Each run a fresh stage and browser store. Order A A A A B B: two of the A runs were meant to be B but zsh passed
`--warm <path>` as one word, so staging ignored it (their reports say `warm: false`); kept as A. Not alternated.
Raw: `benchmarks/2026-10-08_lab-next-app-<case>.json` (gitignored).

| Run | Way | Cold check | `next-prepared` | Cold `GET /` | Reload | Restart check / prepared |
|---|---|---|---|---|---|---|
| `0b99d029` | A | 13.63 s | 7,781 ms | 4.3 s | 0.55 s | 4.77 s / 1,134 ms |
| `c3a20228` | A | 12.59 s | 6,643 ms | 4.5 s | 0.57 s | 4.66 s / 1,172 ms |
| `01bcd69b` | A | 12.62 s | 6,691 ms | 4.3 s | 0.60 s | 4.67 s / 1,114 ms |
| `43d9c218` | A | 12.46 s | 6,651 ms | 4.3 s | 0.67 s | 4.86 s / 1,214 ms |
| `694203fe` | B | 11.85 s | 6,581 ms | 3.7 s | 0.61 s | 4.78 s / 1,148 ms |
| `8c5b68ef` | B | 11.93 s | 6,576 ms | 3.7 s | 0.59 s | 5.03 s / 1,449 ms |

**Swift round trips by `next-prepared`** (summed per op, overlapping): A ~466 (`pack-folder` 235 / 1.6–2.6 s, `tree` 49 /
1.2 s, `read` 145 / 0.5 s, `sources` 3 / 0.7–1.2 s, `pack` 28 / 0.4 s, `stat` 52); B ~131: one `batch` (2.5 s, 51.9
MB), then `read` 51, `pack-folder` 16, `pack` 7, `stat` 52, `sources` 3 (0.12 s).

**Observed:** B's cold check is ~0.7 s faster than A's three later runs (11.9 against 12.5–12.6 s), and its first
page compiles faster (3.7 against 4.3 s); `next-prepared` barely moves (6.58 against 6.64–6.69 s). Reload and restart
don't change, as both have the files in the store by then. **Inferred, not shown:** the batch is one synchronous 2.5 s
request before Next starts, so Next's own startup waits for it; the first page gains because its files are already
local. **Limitations:** two B runs, order not alternated, the first A run (just after install) is slowest, and Lab
doesn't time Swift's side. A real first open has no earlier list on the phone: B needs a list shipped per package
version, not this phone's own.

## 2026-10-08 — large-next-app: first start with the file list in one batch (B) against one request per file (A), Runtime Lab, 14 Pro (exploratory)

Same method as the next-app A/B above (plan `cold-start-files` item 1). Runtime `d9c98f7` (0.1.55's shipped files), Lab
harness `c24ea9fc`, iPhone 14 Pro, iOS 26.6. large-next-app `~/Desktop/apps/large-next-app.com/code` at `e80883f` with 7
uncommitted files, staged `--install --restarts 1` (check: `title` contains "large-next-app"), a fresh stage and store
each run, order A B A B. B's list is the phone's own, saved by the first A run before its web process ended: 707
requests (369 `tree`, 282 `pack-folder`, 33 `pack`, 23 `list`), 80 MB. Raw:
`benchmarks/2026-10-08_lab-large-next-app-code-<case>.json` (gitignored).

| Run | Way | Cold check | `next-prepared` | Cold `GET /` | Then |
|---|---|---|---|---|---|
| `184085a3` | A | 19.38 s | 7,600 ms | 10.5 s | web process ended in the reload |
| `b7ee9ceb` | B | 18.52 s | 9,805 ms | 7.5 s | web process ended in the reload |
| `37d3fb3d` | A | 19.83 s | 7,420 ms | 11.2 s | reload 0.67 s; web process ended in the restart |
| `5e9a4afe` | B | 18.30 s | 9,903 ms | 7.2 s | reload 0.61 s; web process ended in the restart |

**Swift round trips by `next-prepared`** (summed per op, overlapping): A ~1,000 (`tree` 369 / 3.9 s, `pack-folder` 283
/ 2.5 s, `sources` 6–7 / 2.2–3.8 s, `pack` 32 / 1.2 s, `read` 186 / 0.8 s); B ~245: one `batch` of 5.5–5.6 s (54.8 MB),
then `pack-folder` 54, `read` 77, `pack` 5, `sources` 5 (1.0–1.5 s).

**Observed:** B's cold check is ~1.2 s faster (18.3–18.5 against 19.4–19.8 s); its first page compiles ~3.5 s faster
(7.2–7.5 against 10.5–11.2 s), but `next-prepared` comes ~2.3 s later (9.8–9.9 against 7.4–7.6 s): the one synchronous
5.5 s batch is waited for before Next starts. **Inferred:** splitting the batch (what Next needs to start first, the rest
after) could keep the compile gain without delaying Next. **The crashes:** every run's web process ended after the cold
phase, A and B alike, so not caused by the batch; cause unknown (memory is a likely suspect, not shown; Lab doesn't log
memory). Not retried. The earlier 0.1.28-era large-next-app Lab runs above completed restarts; what changed since is unknown.

