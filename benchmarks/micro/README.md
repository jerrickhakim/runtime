# Runtime performance workbench

Read the [performance index](../../performance/INDEX.md) and related findings before choosing an experiment.
Record new conclusions with the [finding template](../../performance/TEMPLATE.md); this document owns measurement
methodology, while findings own the current conclusions. Check
[benchmark-validity](../../performance/findings/benchmark-validity.md) for known harness limitations,
especially WASM asset serving and verification of the active implementation.

Start with an API scan, profile a real application, then optimize the functions accounting for the most elapsed time. A function's ratio to native Node alone is not a priority: estimate **calls × time saved per call**, and confirm the improvement in startup, first response, reopen or HMR. Native Node has different implementations and storage; some runtime APIs implement fewer semantics (for example `util.inspect`), so lower timings do not establish equivalent behavior.

## Run

```sh
bun run bench:apis                         # shipped runtime; Node + Chromium + WebKit
bun run bench:apis --list                  # available cases, no measurements
bun run bench:apis --filter buffer         # case-insensitive substring
bun run bench:apis --filter crypto --loops 9 --sample-ms 50 --warmup-ms 300
bun run bench:apis --build /tmp/baseline/node --notes 'Baseline; laptop idle'
bun run bench:apis --phone <device-id>   # the iPhone (14 Pro here), in Runtime Lab: cold, then a reload
bun run bench:apis:compare benchmarks/BASE.json benchmarks/CHANGE.json
node --test benchmarks/micro/timing.test.mjs
```

Requires the demo's installed Playwright dependency and its Chromium/WebKit browsers. The default build is `Sources/WebRuntime/Runtime/node/runtime.js`. **It is not rebuilt automatically.** For source changes, use `bun run ship` and `bun run ship:check`, then snapshot the built `node` folder. An explicit build path can belong to a different commit: record that commit/tag in `--notes`; the report always records the exact artifact SHA-256 separately from the current checkout's commit. The previous positional build-folder argument is supported too.

Each invocation writes raw JSON beside `benchmarks/LOG.md` and adds a log entry. It records checkout commit, dirty paths, runtime and harness hashes, CPU/OS, browser versions, user agents, settings, conditions and iOS skip reason. Browser failures and operation errors remain visible and produce a nonzero exit. Do not use the working-tree commit alone to identify an external build.

## What is measured

78 explicitly defined cases, across path, URL, events, Buffer, util, crypto, zlib, string decoder, querystring, assert, timers, streams, fs, cached require, IP parsing, and errors. `--list` is the executable inventory. Buffer conversions/copy and SHA-256 include 16 B, 1 KB and 64 KB inputs. Cases deliberately distinguish identity/equal buffers, missing stat with/without exceptions, and directory entries with/without types.

Each case performs a preflight, adaptive batch calibration, at least 100 ms warm-up, then seven batches by default. The report includes iteration count, acquired samples in µs/call, median, min/max, spread and whether an explicit correctness predicate ran. Results are warm steady-state measurements; calibration and preflight populate caches. Async cases include sequential await/scheduling latency. Stream cases measure one complete 100-chunk workload, not one chunk. Copy cases include destination allocation.

The timed loop retains its final return value, includes dispatch/thenable-check overhead and does not force GC. The identity case shows an approximate timing floor; do not subtract it or interpret tiny differences near it. Inputs are fixed small fixtures, not a representative distribution of every app's data. Engines may specialize these loops; variation across cases and real workload validation matter. Repeated samples reveal GC/JIT/scheduler noise; increase warm-up and batch duration for unstable cases. A correctness predicate is a smoke check, not Node conformance testing.

Browser fs uses the existing fake NodeFS with runtime caches and memory layers; Node fs uses a unique temporary disk directory removed afterward. Their storage timings are **not equivalent**. These cases exclude Swift, sync XHR, OPFS, real network latency and device thermal effects. Browser cases run in isolated pages with runtime globals installed, not the production runtime worker.

## Optimize in this order

1. Establish cold start, first response, warm response, reopen and HMR baselines for Next and Vite using `bun run bench`, Runtime Lab and `bun run repogo:load`. Profile those loads separately from microbench timing. Record call counts, input sizes, inclusive/self time, cache misses and transport waits. Do not wrap every function while measuring timings: instrumentation would distort small calls.
2. Pick the largest contributors. Use the API scan for built-ins and `bench.mjs` for resolution, readdir, deep stat, package cache churn, compilation, errors and source-map base64. Add a targeted fixture for a newly discovered hotspot, with realistic hit/miss rates and input sizes. Internal functions are best exercised via their caller or an explicitly maintained test entry point.
3. Before a hand-written implementation, try eliminating repeated work, avoiding conversions/copies, batching bridge calls and using existing native web primitives where their semantics fit. Preserve synchronous APIs where callers require them. Add correctness tests covering malformed input, Unicode, offsets, aliasing, exceptions and the relevant Node behavior.
4. Run baseline/change/baseline/change (at least two independent runs of each) on the same machine and engine, alternating order. Keep all raw reports and log both commits. The comparator requires matching harness, machine, engine version and sampling settings; it reports median deltas and sample-range overlap, **not statistical significance or automatic pass/fail thresholds**. Review every operation error and missing case. Separate invocations cannot remove time drift.
5. Recheck real Next/Vite loads in Chrome, WebKit and a real iPhone. Desktop WebKit is useful evidence, not a phone result. Reject changes that win the microbench but regress app latency, allocation pressure, compatibility or another supported engine.

## Coverage still to add

This is a growing suite, not an assertion that every exported or internal function is benchmarked. Auto-calling arbitrary exports cannot supply valid inputs, lifecycle state or correctness expectations.

| Layer | Current coverage | Next useful coverage |
| --- | --- | --- |
| Built-ins | 78 cases in `ops.js` | Profile-driven cases, varied entropy/Unicode, hash/HMAC algorithms, malformed input and large payloads |
| Loader/cache | Existing `bench.js` macro workloads | Cold/warm module graphs, ESM/CJS interop, misses, cache invalidation |
| Filesystem | Warm fake-NodeFS APIs; existing transport experiments | Real NodeFS/Swift and OPFS, cold cache, package counts, deep paths |
| HTTP/streams | In-process stream workloads | Request dispatch, headers/body sizes, backpressure, cancellation, WebSocket upgrades |
| Workers/process | Scheduling microcases | Worker startup, message/transfer/SAB latency, child runtime startup, teardown |
| End-to-end | Existing demo bench and Lab | Repeatable application-weighted priorities and memory/GC profiles |

To add a case, return `{ name, n, run(i), verify? }` from `makeOps`. `n` seeds calibration (it is not the measured call count). Keep fixture construction outside `run` unless it is intentionally part of the workload; bounded mutations must not grow memory across samples. `verify` receives a preflight result and must return true. Changing cases or the timing harness changes its hash, so rerun both baseline and change with the new harness.

## Memory directory scaling experiment

`node benchmarks/micro/memory-directories.mjs <baseline-node-folder> <change-node-folder>` compares production
`files()` and runtime fs with 16 children per directory and 16/2,048/8,192 total files. It measures typed listings,
existing writes, bounded create/unlink and explicit filesystem construction. Chromium and WebKit run sequentially,
with fresh pages in baseline/change/baseline/change order. Raw JSON preserves samples, errors and build hashes;
record a summary in LOG.md manually. No WASM, Swift or actual CPU/heap measurement is included.
See [the finding](../../performance/findings/memory-directory-index.md) for the deferred candidate patch,
reproduction and tradeoffs. The demo benchmark also supports `--runtime <node-folder>` to intercept runtime.js
from a snapshot; its other assets remain live, and it records the hash and per-case interception count.

## Copy-cost source probes

`bun benchmarks/probes/copy-costs.mjs` freezes current source modules and runs Chromium/WebKit source probes
for corked WebSocket output copies and fragmented memory-file writes. The socket candidate is embedded in the
runner; the default runtime is unchanged. This is not a full-runtime or application benchmark. It saves hashes,
raw samples and correctness failures; add a lasting summary to LOG.md manually. See
[WebSocket copies](../../performance/findings/websocket-write-copies.md) and
[append growth](../../performance/findings/memory-append-growth.md) for limits and next experiments.
