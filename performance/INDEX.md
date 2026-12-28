# Runtime performance findings

Start here before proposing a performance change. This index covers the documented optimization work and architectural alternatives; each finding links to its evidence and states what would justify another attempt. It does not replace the compatibility and release history in [TIMELINE.md](../TIMELINE.md).

Reviewed 2026-10-08 against `ebcf51d` and the recorded history. No benchmarks were run for this migration. FastBuffer work landed during the review and is included. Original evidence dates, including UTC-dated 2026-10-08 entries, are retained. “Last checked” dates identify a source review, not a fresh performance validation.

## Reading and updating

1. Search this index by subsystem, mechanism or API; read related findings before proposing a variant.
2. Check the current source, flags, shipped artifacts and relevant commits. A later implementation can supersede this index; reconcile it explicitly.
3. Use [TEMPLATE.md](TEMPLATE.md) for one stable finding per idea. Append new measurements to [benchmarks/LOG.md](../benchmarks/LOG.md), then update the finding's conclusion/status and this index. Decisions and releases go in [TIMELINE.md](../TIMELINE.md).
4. Record the changed assumption before retrying disabled/rejected work. Keep the earlier evidence linked.

Status describes adoption, not confidence:

- **proposed**: no implementation trial established.
- **investigating**: diagnosis/prototype or unresolved results; any existing implementation is explained in the finding.
- **implemented**: code and built artifacts exist, but release/deployment is not established.
- **shipped**: a release is documented; it does not imply a measured benefit on every platform or a current RepoGo pin.
- **disabled**: implementation exists with its active path turned off.
- **rejected**: the tested approach or proposal was not adopted; the revisit condition limits the rejection.
- **superseded**: replaced by another finding; link its successor and keep its evidence.

Evidence scope is independent: design assessment, exploratory trace, microbench, application A/B, phone observation, or correctness only. “Unknown” is preferable to an invented speedup or explanation.

## Where to investigate next

This is a starting order based on existing evidence, not a promise of gains:

1. [Benchmark validity](findings/benchmark-validity.md): establish which implementation is measured, especially WASM versus fallback.
2. [Persistence writes](findings/persistence-writes.md): quantify bytes, repeated work and blocked time before replacing transport.
3. [Idle CPU](findings/idle-cpu.md): establish the missing fixed-window baseline for the lower-CPU objective.
4. [Shared files](findings/shared-files.md): reduce holder round trips while preserving visibility and worker behavior.
5. [Nuxt WebKit variance](findings/nuxt-webkit-variance.md): classify the fast/slow first-page modes before attributing a regression.

## Findings

The ID is the filename and remains stable across retries. The detailed finding owns its current conclusion; this table is only a navigation summary.

| Finding | Tags | Status | Evidence scope |
|---|---|---|---|
| [Reuse verified SWC files during browser install](findings/swc-install-reuse.md) | install, next, chromium | implemented | Chromium isolated cached install 537 → 492 ms (5+5), mixed page results in Chromium and WebKit, no phone measurement |
| [Memory filesystem directory listings](findings/memory-directory-index.md) | filesystem, readdir, allocation | implemented (filtered scan, full index deferred) | Next.js Chromium 3+3, warm server ready to page 2351 → 2011 ms. WebKit mixed. No phone run. |
| [Fewer copies for corked WebSocket writes](findings/websocket-write-copies.md) | websocket, buffers, allocation | investigating | isolated desktop method A/B; no app or phone measurement |
| [Memory file append growth](findings/memory-append-growth.md) | filesystem, append, allocation | investigating | desktop probe and isolated growth A/B (both engines, synthetic): 34–48× at 256 appends, WebKit single-append regression; no app count |
| [Rust WASM file store as a shared-memory service](findings/wasm-file-service.md) | filesystem, wasm, workers, transport, sab | rejected | desktop isolated microbench both engines; JS same algorithm as fast or faster; service ~6–8 µs/call |
| [UTF8 through browser primitives](findings/utf8-browser-primitives.md) | buffer, encoding, cpu, startup | shipped | desktop application and iPhone application A/B |
| [Filesystem resolution and package caches](findings/filesystem-resolution.md) | filesystem, loader, cache, cpu | shipped | desktop microbench and app A/B; phone inconclusive |
| [Filesystem objects and lazy metadata](findings/filesystem-objects.md) | filesystem, allocation, errors, cpu | shipped | desktop microbench and app A/B |
| [Fetching ahead what the loader will read](findings/read-ahead.md) | filesystem, transport, loader, opfs, first-open | shipped (0.1.62) | desktop app A/B both engines (3+3): first opens 1.16–1.53×, reopens unchanged; 14 Pro Lab: next-app ~4% alone, ~1.1× with the day's other changes |
| [Sucrase's parse before its import( rewrite](findings/dynamic-import-precheck.md) | loader, sucrase, cpu, first-open | shipped (0.1.62) | corpus agreement (171 files) and Node timing; app A/B only with read-ahead |
| [Async reads through the transport's async path](findings/async-reads.md) | filesystem, transport, webpack, first-open | shipped (0.1.62) | desktop app A/B: next-app first open 1.13× Chromium (3+3), 1.04× WebKit (6+6); phone pending |
| [Walking a tree by folder descriptors in NodeFS](findings/nodefs-tree-walk.md) | filesystem, swift, nodefs, ios | shipped (0.1.62) | macOS microbench (next's tree 88 → 48 ms), output equivalence; 14 Pro Lab: trees 1.16 → 0.48 s |
| [Moving Next's unchanged static chunks aside](findings/same-static-copies.md) | filesystem, persistence, reopen, next | shipped (0.1.62) | desktop app A/B (3+3): Chromium reopen 2.39 → 2.13 s, WebKit within spread; uploads 12.9 → 0.43 MB |
| [An app-wide cache of SWC's results for Next's own files](findings/shared-swc-cache.md) | swc, cache, first-open, security | proposed | desktop prototype: no change; phone ceiling ≤ ~1.7 s of a later project's first open; not built |
| [Next's tsc --showConfig run ahead](findings/tsc-showconfig-ahead.md) | next, typescript, child-process, workers, ios | shipped (0.1.64) | 14 Pro Lab 2+2 with import-verdicts: first open 11.3 → 7.7 s, Next ready 6.0 → 2.1 s, restart unchanged; desktop 1.03–1.16× |
| [Known verdicts for withDynamicImports](findings/import-verdicts.md) | loader, sucrase, cpu, ios | shipped (0.1.64) | 84 big package files' verdicts by hash; phone effect measured with tsc-showconfig-ahead |
| [Persisted module rewrites](findings/sucrase-rewrite-cache.md) | loader, sucrase, cache, reopen | shipped | desktop microbench and application A/B; 14 Pro RepoGo reopen for dev commands (0.1.53, one run) |
| [Native base64 and hex conversions](findings/base64-hex.md) | buffer, encoding, transport | shipped | desktop microbench and later FastBuffer app checks; newer phone result pending |
| [Buffer comparisons copies and views](findings/buffer-copy-views.md) | buffer, allocation, cpu | shipped | desktop microbench and compatibility tests |
| [Buffer pooling and FastBuffer views](findings/buffer-pooling.md) | buffer, allocation, chromium, webkit | implemented | desktop microbench A/B and application checks; phone pending |
| [Avoiding exceptions in equality checks](findings/assert-boxed-checks.md) | assert, util, errors, cpu | shipped | desktop API microbench |
| [Handwritten JavaScript hashes](findings/javascript-hashes.md) | crypto, cpu | shipped | desktop API microbench; SHA256 rejected |
| [Compression through browser streams](findings/native-zlib-streams.md) | compression, streams, cpu | shipped | desktop microbench |
| [Replacing pako with fflate](findings/fflate.md) | compression, webkit | rejected | desktop microbench |
| [Rust WASM zlib](findings/wasm-zlib.md) | compression, wasm, cpu | shipped | desktop microbench and dedicated application validation |
| [Rust WASM SHA256](findings/wasm-sha256.md) | crypto, wasm, startup, webkit | disabled | desktop and phone microbench; whole-app WebKit regression |
| [Rust WASM Buffer validation](findings/wasm-buffer.md) | buffer, wasm, simd | shipped | desktop microbench; limited app evidence |
| [Rust WASM package filesystem](findings/wasm-filesystem.md) | filesystem, wasm, transport | rejected | desktop replay and microbench |
| [OPFS package cache](findings/opfs-package-cache.md) | filesystem, opfs, transport, reopen | shipped | desktop and real iPhone transport/app measurements |
| [Package cache invalidation stamp](findings/opfs-invalidation.md) | filesystem, opfs, cache, reopen | shipped | phone diagnosis and post-fix observation |
| [Direct OPFS reads](findings/opfs-direct-reads.md) | filesystem, opfs, transport | disabled | desktop and phone microbench; desktop app regression |
| [Reading the OPFS store through File snapshots](findings/opfs-file-reads.md) | filesystem, opfs, transport, blob | rejected | desktop and phone microbench; correctness probe |
| [Batching previously fetched packages](findings/warm-package-batch.md) | filesystem, transport, cache | shipped | historical rollout and desktop app A/B |
| [Fetching all package metadata upfront](findings/whole-package-tree.md) | filesystem, transport, startup | rejected | 14 Pro Lab application A/B; scaling risk estimated |
| [Answering missing Next paths locally](findings/next-missing-paths.md) | filesystem, next, transport | shipped | 14 Pro Lab A/B and RepoGo observations |
| [Reducing blocking persistence writes](findings/persistence-writes.md) | filesystem, transport, cpu, startup | investigating | shipped batching; newer desktop profile is diagnostic; 1 MiB batches not promoted (desktop A/B, branch only) |
| [Shared filesystem holder](findings/shared-files.md) | filesystem, workers, transport | shipped | desktop app A/B; opt-in performance cost |
| [Persisting SWC transform results](findings/swc-transform-cache.md) | swc, compilation, cache, reopen | shipped | desktop and iPhone application A/B |
| [Webpack filesystem cache](findings/webpack-filesystem-cache.md) | webpack, compilation, memory, reopen | rejected | desktop app tests and iPhone Lab failures |
| [Lighter development source maps](findings/source-maps.md) | webpack, source-maps, encoding, startup | proposed | historical profile observations; no isolated validation |
| [SWC worker pool size](findings/swc-worker-count.md) | swc, workers, cpu, memory | investigating | desktop and phone isolated batches; older desktop app tests |
| [SWC compiled with WASM threads](findings/swc-threads.md) | swc, wasm, workers, memory | rejected | desktop and phone isolated batch comparisons |
| [Custom SWC toolchain and wasm opt](findings/swc-wasm-opt.md) | swc, wasm, compiler | rejected | desktop microbench and output equivalence; phone skipped |
| [Native SWC through Swift](findings/native-swc.md) | swc, native, swift, transport | investigating | macOS microbench; iPad Lab A/Bs (2+2): 0.1.62 no gain, 0.1.64 cold 11.5 vs 12.0 s; stage trace: replies wait on the runtime thread, bridge < 1 ms; build tuned (LTO, mimalloc): compiles ~17–20% faster, 26 MiB instead of 37; `NativeTools` package, iPad cold 11.4 vs 12.3 s; opt-in (Lab `--native-swc`) |
| [Turbopack as native code instead of webpack](findings/native-turbopack.md) | turbopack, webpack, native, compilation, first-open | proposed | native Node on the Mac: Turbopack cold first page 1.43 vs 3.82 s for webpack (3+3); no iOS build or phone measurement |
| [Worker transport and blocking SAB waits](findings/worker-ipc.md) | workers, transport, sab | investigating | desktop and phone isolated transport tests |
| [Reading files through blob URLs](findings/blob-url-reads.md) | filesystem, transport, blob | rejected | desktop microbench, one run; no phone |
| [One queue for process nextTick](findings/nexttick-queue.md) | scheduling, streams, cpu | shipped | desktop microbench win; app and phone timings unchanged |
| [Packing only what an app reads](findings/pack-selection.md) | filesystem, transport, cache, startup | shipped | desktop app A/B both engines (4+4); phone: next-app loads on 0.1.49, scripted runs confounded |
| [SWC's glue errors without a stack](findings/swc-glue-errors.md) | swc, wasm, errors, cpu | shipped | desktop profile A/B and probe; app A/B noisy; phone: see pack-selection |
| [One message per batch of setImmediate callbacks](findings/setimmediate-batching.md) | scheduling, timers, workers, cpu | proposed | desktop worker probe; no runtime change |
| [One compiled wrapper per primordial](findings/primordial-wrappers.md) | vendor, path, cpu | rejected | desktop probe and API microbench A/B |
| [Rolldown initial memory and worker count](findings/rolldown-memory.md) | rolldown, wasm, memory, ios | shipped | desktop and phone observations; intermittent failures remain |
| [Stopping idle sites on memory pressure](findings/idle-site-memory.md) | lifecycle, memory, ios | shipped | phone behavior observations; CPU benefit unmeasured |
| [A smaller maximum for shared WebAssembly memories](findings/wasm-shared-memory-maximum.md) | wasm, memory, rolldown, workers, ios | investigating | 14 Pro probe: 3 shared memories at a 4 GiB maximum, 18 at 256 MiB; no app measurement |
| [Synchronous Swift calls through a script message handler](findings/message-handler-transport.md) | filesystem, transport, swift, sab, ios | shipped | on by default from 0.1.57 (`REPOGO_FS_RELAY=0` turns it off; 0.1.56 opt-in); 14 Pro Lab next-app: small calls ~30% faster; cold −0.25 s in the shipped build, +0.8–1 s in two earlier builds (unexplained); RepoGo with it on: all sites load, few calls relayed on a reopen |
| [Running the hidden runtime page outside a window](findings/webview-inactive-scheduling.md) | lifecycle, webkit, swift, ios, scheduling | rejected | 14 Pro probe (iOS 26.6): `.none` page throttled to ~15% of an attached one; iOS 27 untested |
| [Idle and background CPU baseline](findings/idle-cpu.md) | cpu, energy, timers, polling, lifecycle | proposed | no dedicated baseline established by this migration |
| [Benchmark build and implementation validity](findings/benchmark-validity.md) | measurement, wasm, fallback, cpu | investigating | confirmed harness limitation; async filesystem counters overstate; repair not part of migration |
| [Listening before the runtime page loads](findings/early-port-listening.md) | startup, swift, transport | shipped | desktop and real-phone lifecycle evidence |
| [A child process's idle quiet](findings/child-idle-quiet.md) | lifecycle, child_process, timers, wasm, esbuild | implemented | Mac: node unit suite 36.1 → 11.2 s (3+3); Node's child/worker/process/timers tests no pass lost, Chromium and WebKit; every demo example runs in both (1+1); phone not run |
| [Binary response bodies across browser layers](findings/binary-response-transport.md) | http, transport, encoding | shipped | historical desktop observation; Swift bridge differs |
| [Eager V8 compilation wrapper](findings/eager-compilation.md) | loader, compilation, chromium | rejected | desktop microbench and review experiment |
| [Dropping response compression](findings/http-compression.md) | http, compression, cpu | rejected | phone measurements with thermal/run-count limits |
| [FlatBuffers for runtime messages](findings/flatbuffers.md) | serialization, transport | rejected | historical design assessment; no comparative benchmark |
| [SQLite for project files](findings/sqlite-files.md) | filesystem, swift, transport | rejected | historical design assessment; incomplete local benchmark provenance |
| [JSPI for synchronous runtime calls](findings/jspi.md) | wasm, scheduling, transport | rejected | historical architectural assessment; no performance trial |
| [Replacing WKWebView or emulating Linux](findings/alternative-js-engines.md) | architecture, wasm, javascript, ios | rejected | historical feasibility assessment; no runtime A/B |
| [Service workers in RepoGo](findings/repogo-service-workers.md) | architecture, webkit, routing | rejected | historical platform assessment; no speed benchmark |
| [App memory entitlements](findings/memory-entitlements.md) | memory, ios, architecture | rejected | historical design assessment; no controlled runtime measurement |
| [Rewriting the runtime in TypeScript](findings/typescript-rewrite.md) | architecture, javascript | rejected | historical summary only; detailed rationale not established |
| [Ideas from outside designs](findings/outside-ideas.md) | compatibility, design review | investigating | design reviews; nothing of theirs run here |
| [Nuxt first-page variance in WebKit](findings/nuxt-webkit-variance.md) | nuxt, webkit, latency | investigating | desktop application comparison; cause unknown |

## Reproducing historical work

Use [benchmarks/micro/README.md](../benchmarks/micro/README.md) for API methods and [AGENTS.md](../AGENTS.md) for benchmark records and device policy. New RepoGo timings use one run of the new deployed version and saved comparisons; historical repeated phone trials do not authorize repeating that procedure today.

- Existing tracked harnesses include [API benchmarks](../benchmarks/micro/apis.mjs), [API probes](../benchmarks/probes/probe.mjs), [whole-app benchmarks](../apps/demo/scripts/bench.mjs), [filesystem app checks](../experiments/fs-store/desktop.mjs), [Chromium profiling](../experiments/profile/desktop.mjs), [native SWC](../experiments/next-swc/README.md), and [RepoGo timing](../scripts/repogo-bench.mjs). Read their usage/fixtures before running them. The probe harness currently embeds this Mac's path; adjust it before use elsewhere.
- Many old `experiments/` folders, raw `benchmarks/*.json` and plans predate this repository's public history (2026-12-08) or are gitignored, and exist only on the original Mac. A path in a historical entry is not proof that a fresh checkout can reproduce it. Some experiment code lives on a named branch instead. If unavailable, say so and reconstruct a new test with new provenance; do not invent old samples.
- Commit the minimal reproduction source and fixture identity for new experiments. Respect the legacy ignore rules: include only deliberately selected source/fixtures, never blanket-add ignored experiment outputs. Keep decisive numbers and limitations in the committed log even when raw traces stay local.
- Retain original failures and benchmark limitations. A changed harness requires fresh measurements of both comparison builds under the applicable device policy. The WASM-serving issue is tracked in [benchmark-validity](findings/benchmark-validity.md).

## Migration boundaries

These findings summarize existing evidence; they are not new measurements. Original chronological entries and experiment write-ups remain historical snapshots. The old “Where things stand” table is explicitly archived so its obsolete “not shipped” claims do not compete with this index. General feature delivery, API compatibility fixes and SDK plans remain in the timeline; future performance evidence from them belongs here under a specific hypothesis.

Known evidence gaps are preserved: the TypeScript rejection has only a summary; some architecture alternatives have design rationale rather than measurements; the recent persistence profile is confounded; idle CPU lacks a dedicated baseline; FastBuffer has desktop evidence but no phone validation at this review.
