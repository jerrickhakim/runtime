# Rust/WASM file store as a shared-memory service (test-only)

Finding: [wasm-file-service](../../performance/findings/wasm-file-service.md), with the storage algorithm owned by
[memory-append-growth](../../performance/findings/memory-append-growth.md). Nothing here is loaded by the runtime;
production defaults are unchanged.

## Variants (all called from one dedicated caller worker)

| Variant | What | Separates |
|---|---|---|
| `memory-js` | The runtime's `files()` over `memory.js`, bundled from `packages/node/src` as it is | baseline |
| `memory-js-growth` | Same bundle with `growth-patch.mjs` applied to `memory.js`'s write: geometric capacity on append | 1 → 2: algorithm, in the real layer |
| `js-growth` | `js-store.js`: a minimal JS store with exactly the Rust store's algorithm | control: memory.js's layering vs the algorithm |
| `wasm-direct` | `src/lib.rs` → `dist/store.wasm`, instantiated in the caller on a shared memory, `handle()` called directly | 2b → 3: Rust execution |
| `wasm-service` | The same module in a dedicated worker (`service.js`) on the caller's shared memory, Atomics.wait/notify | 3 → 4: worker transport |

## Protocol, ownership and failure

See `protocol.js`'s header. One caller, one outstanding request. The caller copies path and data into the request
area (4 KiB path + 4 MiB data; bigger writes go as a write then appends), the store copies them into the file's
power-of-two block. A read answers a pointer; the client copies the bytes out before returning (`slice`), so results
never alias the store. Errors come back as `-errno` and throw an Error with Node's `code` (ENOENT, ENOSPC,
ENAMETOOLONG, ENFILE, E2BIG, EINVAL). Memory is bounded by the `WebAssembly.Memory`'s maximum (default 4096 pages,
256 MiB); `memory.grow` failing gives ENOSPC and leaves the store usable. Up to 16,384 files (ENFILE).

The service sleeps in `Atomics.wait` between requests (no polling). A trap in the store marks it dead and answers
EIO; a call with no answer in `timeoutMS` (default 5 s) fails ETIMEDOUT; both make every later call fail at once,
since the service's state is then unknown. `close()` refuses further calls before terminating the worker.

Engine differences found by the tests: Chromium refuses `TextEncoder.encodeInto()` into a shared view, so strings
and paths are encoded into a private buffer and copied in there. Chromium let a service blocked in `Atomics.wait`
answer one call 200 ms after `terminate()` (ETIMEDOUT by 2 s); WebKit timed out at 200 ms.

Known limits: blocks are never coalesced, so freed small blocks don't serve bigger ones (with a 10 MiB memory,
appending 256 KiB chunks ran out at 2 MiB of content). No folders, rename, unlink or persistence: it's a store
for measuring, not a filesystem.

## Build and run

```sh
node experiments/wasm-file-service/build.mjs            # nightly-2026-07-29 (rust-toolchain.toml), core rebuilt with atomics
bun experiments/wasm-file-service/run.mjs --tests-only  # correctness, Chromium and WebKit
bun experiments/wasm-file-service/run.mjs               # tests, then cold init, timing, CPU and memory (~10 min)
```

`run.mjs` freezes everything a page loads into one temp folder (store.wasm, the two memory.js bundles, harness) and
records each file's sha256, the commit, `git status --short`, browser versions and the raw results in
`benchmarks/<date>_<time>_wasm-file-service.json` (gitignored; decisive numbers go in `benchmarks/LOG.md`).
Workloads are in `scenarios.js` (synthetic: exploratory until a real app's traffic is counted); tests in `tests.js`.
