# Rust WASM file store as a shared-memory service

- ID: `wasm-file-service`
- Tags: filesystem, wasm, workers, transport, sab, append
- Status: **rejected**
- Evidence scope: desktop isolated microbench, Chromium and WebKit, synthetic workloads; correctness tests; no app or phone
- Last checked: 2026-10-08 at `9794aae` (fresh measurement at `816fc1b+wt`; hypothesis committed before measuring)
- Implementation or relevant code: [experiment](../../experiments/wasm-file-service/README.md) (test-only; production defaults unchanged); [memory write](../../packages/node/src/memory.js)
- Related: [memory-append-growth](memory-append-growth.md) (owns the storage-algorithm hypothesis), [wasm-filesystem](wasm-filesystem.md), [worker-ipc](worker-ipc.md), [shared-files](shared-files.md), [benchmark-validity](benchmark-validity.md)

## Current conclusion

Stop. On the synthetic workloads, the same storage algorithm in plain JS (`js-growth`) is as fast as Rust/WASM called
directly in WebKit and 1–33× faster in Chromium. A service worker over shared memory adds about 6–8 µs per call,
so per-call costs dominate every workload with many small calls. All of the append speedup comes from the algorithm,
which is owned by [memory-append-growth](memory-append-growth.md) and needs no WASM. This rejects Rust and the
service for an in-memory file store with this call pattern (one synchronous caller, small calls). It does not reject
WASM where the data already lives in WASM memory.

## Hypothesis

Three independently testable claims, measured as complete caller-visible latency (encoding, copies, waits included):

1. **Algorithm** (owned by [memory-append-growth](memory-append-growth.md)): geometric capacity in memory.js removes
   the whole-prefix copy on append. Variant 1 (memory.js) against 2 (memory.js with capacity growth).
2. **Rust execution:** the same algorithm in Rust/WASM, called directly in the caller's worker, is faster than in JS.
   Variant 2b (a minimal JS store with exactly the Rust store's algorithm, the control for memory.js's layering)
   against 3 (Rust direct).
3. **Worker transport:** a dedicated service worker over a shared `WebAssembly.Memory` with `Atomics.wait`/`notify`
   costs little enough beside the store's work to be worth its isolation. Variant 3 against 4.

Keep/drop criteria, set before measuring:

- **Algorithm:** keep (as a memory.js candidate) if 1 MiB in ≥256 appends is ≥2× faster in both engines, no
  single-write, small-file, mixed or many-files case regresses >10%, and retained capacity stays ≤2× the logical size.
- **Rust:** keep only if 3 beats 2b by ≥1.5× in the median of the workloads in both engines, with no workload
  >10% slower and cold initialization ≤10 ms. Otherwise stop: the language gives nothing the algorithm doesn't.
- **Service:** keep only if 4 is within 10% of 3 on the mixed and small-file workloads (transport small beside work),
  or is the only variant offering cross-worker sharing at a cost below the existing holder. Otherwise drop the service.
- **App gate:** an isolated Next.js/SvelteKit integration only if Rust or the service passes above *and* a real app
  load shows ≥1,000 appends or ≥10 ms of append time. Otherwise the result stays a microbench.

## Evidence

[Full method, identities and tables](../../benchmarks/LOG.md#2026-10-08--rustwasm-file-store-direct-and-as-a-shared-memory-service-against-memoryjs-and-its-capacity-growth-rust-and-the-service-stopped-growth-revise). Measured at `816fc1b+wt`, store.wasm `d4072b5c4ed9`; Chromium
151.0.7922.34 and WebKit 26.5 (Playwright, M3 Pro); 4 fresh-page rounds per engine, variant order rotating/reversing;
median of round medians. All correctness tests passed in both engines before timing.

Measured (µs per operation, Chromium / WebKit):

- **Rust vs the same algorithm in JS (2b → 3):** 1 MiB in 256 appends 114 → 438 / 70.4 → 74.8; mixed log 448 → 1367 /
  236 → 261; many files 718 → 2318 / 282 → 714; overwrite 14.8 → 469 / 15.3 → 68.6. WASM was ahead only in WebKit's
  16 and 64 appends (1.21×, 1.43×).
- **Transport (3 → 4):** small file 1.94 → 24.1 / 0.41 → 24.5; many files (3,000 calls) 2318 → 20690 / 714 → 18500.
  Large single writes were close (Chromium 773 → 803).
- **Cold init (ms):** wasm-direct 1.47 / 2.78, wasm-service 4.10 / 6.95, js-growth 0.05 / 0.10, memory.js bundle
  2.36 / 1.54.
- **OS CPU** of the browser process tree: CPU/wall 1.12–1.42 for the service, no higher than direct (no polling
  observed). CPU per operation is higher in proportion to its wall time. The harness alone reads 20–90 ms per reading.
- **Memory** (8 × 1 MiB retained): RSS delta 16.2–16.7 MiB Chromium, 15.2–15.3 WebKit for WASM, against 21.0–21.9 /
  18.0–21.5 for the JS growth stores. The WASM store accounts 9.0 MiB of heap in 14.0 MiB of linear memory.
- **Shared-memory copies** (probe): in Chromium, 1 MiB `set` into shared memory takes 35 µs against 12.7 into
  private memory, and `slice` out takes 86 against 64. WebKit shows no difference.

Inferred, not isolated: the rest of Chromium's wasm-direct gap (~195 µs on a 1 MiB append) is inside the WASM call,
plausibly `memory.copy` on a shared memory. The many-call gap in JS's favour is the JS↔WASM boundary plus
encoding paths into the request area (and Chromium's refusal of `encodeInto` on shared views).

Unknown or unmeasured: per-thread CPU, idle wakeups, GC/allocations, `measureUserAgentSpecificMemory` (unavailable),
iOS. Two combined Chromium+WebKit runs stalled in WebKit's cold pass at 0% CPU (cause unknown; not reproduced with
WebKit alone). The workloads are synthetic: no real app's file traffic was replayed.

### Reproduction

`node experiments/wasm-file-service/build.mjs` (nightly-2026-07-29 from `rust-toolchain.toml`, core rebuilt with
atomics), then `bun experiments/wasm-file-service/run.mjs --engines chromium` and `--engines webkit`, then
`node experiments/wasm-file-service/summarize.mjs benchmarks/<report>.json`. `copy-probe.mjs` for the shared-copy
probe. Raw reports (gitignored, local): `benchmarks/2026-10-08_08-12-23_wasm-file-service.json` (WebKit),
`benchmarks/2026-10-08_08-15-33_wasm-file-service.json` (Chromium). Fixtures are generated in `scenarios.js`.

## Decision

Rejected against the pre-registered criteria. Rust failed the ≥1.5× gate: it was slower than js-growth in most
workloads in both engines. The service failed the 10% gate on mixed and small workloads by 3–50×. Cross-worker sharing
was not built: the service serves one caller. The app gate was not met, so no Next.js/SvelteKit integration ran.
Nothing was released, deployed or run on a phone, and production defaults are unchanged.

## Revisit when

File bytes would already live in WASM memory for another reason, such as a WASM compiler reading them in place.
Or a shared holder for several workers needs a transport: then compare a shared-memory protocol against
[shared-files](shared-files.md)' existing holder, using batched calls. Per-call costs of 6–8 µs rule out unbatched
calls.

## Next experiment

None for Rust or the service. The algorithm continues in [memory-append-growth](memory-append-growth.md).
