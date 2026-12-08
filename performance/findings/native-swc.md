# Native SWC through Swift

- ID: `native-swc`
- Tags: swc, native, swift, transport
- Status: **investigating**
- Evidence scope: macOS microbench and binary-size probe; iPad Lab application A/B (two 2+2s, next-app cold) and per-call stage trace
- Last checked: 2026-10-09 at `fa3a674`+wt (NativeTools package; iPad Lab 2+2)
- Implementation or relevant code: [NativeTools/](../../NativeTools) (`NativeTools.register`, `NativeTools.environment`); [experiments/next-swc](../../experiments/next-swc/README.md) (the Rust library); [packages/node/app/swc-pool.js](../../packages/node/app/swc-pool.js) (`native`); Runtime Lab's `--native-swc`
- Related: [swc-wasm-opt](swc-wasm-opt.md), [swc-worker-count](swc-worker-count.md)

## Current conclusion

Native SWC runs Next on a device: in Runtime Lab on the iPad it compiles next-app's 390 transforms in about a third to
a half of WASM's time. On 0.1.64 the cold first open was about 0.5 s faster (11.5 against 12.0 s, 2+2) and the first
page 0.7–0.8 s sooner; on 0.1.62 the open showed no gain. Little is left to win on the SWC side: each crossing of the
bridge is under a millisecond, and a reply mostly waits for the busy runtime thread. It stays a Lab-only switch
(`--native-swc`). Its build is now tuned (full LTO, one codegen unit, mimalloc): compiles ~17–20% faster and it adds
26.33 MiB instead of 37.31 MiB, without changing the iPad's open. RepoGo doesn't take it (2026-10-09): a native build
matches one Next version, so every Next release would need a new build and a RepoGo release; RepoGo's uncommitted
Debug link and its flag were removed, and Next there compiles in the runtime's WASM SWC.

## Hypothesis

Native compiler code may accelerate transforms if bridge and deployment costs remain acceptable.

## Evidence

98ae650, Next 16.3.8, macOS 30 warm transforms/fixture: WASM/native ratio 0.63–1.34×; large TSX 6.310 vs 5.315 ms. All 11 cases matched. Linked iOS ARM64 probe added 37.31 MiB. No iPhone performance measurement.

- [TIMELINE.md: next-swc](../../TIMELINE.md#next-swc)

2026-10-09, iPad Pro 11" (2018), iPadOS 26.7.1, Runtime Lab, next-app cold first open, native/WASM alternated 2+2:
compile summed 1.54 / 1.52 s native against 4.47 / 2.97 s WASM; first `GET /` 5.3 / 5.4 against 6.3 / 6.0 s; cold
load 18.67 / 17.90 against 18.58 / 17.71 s; `next-prepared` 10.22 / 9.80 against 9.42 / 9.28 s (cause unknown).
Native parallelism 0.46 against 0.83–1.12, with summed round trips 32–34 s against 14–19 s: the calls wait on the
bridge and on what feeds them, not on compiling (inferred).

2026-10-09, per-call stamps at each hop (two native runs on 0.1.64): worker → page 0.4–0.6 ms, page → Swift 0.3 ms,
compile 1.5 ms, Swift → page 0.3–0.4 ms (medians), but page → worker, until the busy runtime thread reads the reply,
17–31 ms median (p90 73–113 ms): ~90% of the summed round trips. Then 2+2 alternated on the same build: cold 11.21 /
11.85 s native against 12.07 / 11.97 s WASM; first `GET /` 5.2 / 5.3 against 6.0 / 6.0 s; `next-prepared` equal
(3.64–3.67 s). Native replies cost the runtime thread ~80 ms (parse 25 ms + cache 53–59 ms), WASM's cache keep 79–87 ms.

2026-10-09, the Rust build tuned: mimalloc made compiles ~16% faster on the Mac (305-file corpus, 111–114 → 94 ms),
full LTO with one codegen unit shrank it (iOS size added 37.31 → 26.33 MiB) without changing speed; on the iPad each
compile went 1.5 → 1.2 ms (median) and the summed compile ~15% lower, with the cold open unchanged (2+2).

2026-10-09, through the `NativeTools` package (tuned library, version-gated), iPad, next-app cold, 2+2: 11.61 / 11.23 s
native against 12.53 / 12.14 s WASM (medians 11.42 against 12.33 s); first `GET /` 5.3 / 5.2 against 6.0 / 6.0 s.

- [benchmarks/LOG.md: 2026-10-09 — Native SWC through the NativeTools package on the iPad](../../benchmarks/LOG.md#2026-10-09--native-swc-through-the-nativetools-package-on-the-ipad-next-app-first-open-09-s-faster)
- [benchmarks/LOG.md: 2026-10-09 — Tuning NextSWC's Rust build](../../benchmarks/LOG.md#2026-10-09--tuning-nextswcs-rust-build-17-faster-compiles-29-smaller-the-ipads-open-unchanged)
- [benchmarks/LOG.md: 2026-10-09 — Where a native SWC call's time goes](../../benchmarks/LOG.md#2026-10-09--where-a-native-swc-calls-time-goes-the-reply-waits-on-the-runtime-thread-native-05-s-faster-on-0164)
- [benchmarks/LOG.md: 2026-10-09 — Native SWC in Runtime Lab on the iPad](../../benchmarks/LOG.md#2026-10-09--native-swc-in-runtime-lab-on-the-ipad-compiles-in-a-third-of-the-time-first-open-unchanged)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Keep standalone, behind Lab's `--native-swc`. 2026-10-09: less compile work on the iPad; no faster first open on 0.1.62,
about 0.5 s on 0.1.64. A loopback transport was not built: the stage trace shows the bridge isn't where calls wait.

## Revisit when

A real compiler-heavy phone workload and viable bridge offer enough expected benefit.

## Next experiment

If RepoGo is to take it: the same 2+2 on the 14 Pro and the Air, and a bigger Next project, to see whether ~0.5 s holds
and scales; then the cost of linking NextSWC into RepoGo (download size, launch memory). Otherwise, the open waits on the
runtime thread, which belongs to other findings, not to SWC.
