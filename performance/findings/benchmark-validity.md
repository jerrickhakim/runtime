# Benchmark build and implementation validity

- ID: `benchmark-validity`
- Tags: measurement, wasm, fallback, cpu
- Status: **investigating**
- Evidence scope: confirmed harness limitation; repair not part of migration
- Last checked: 2026-10-08 at `84962e3` (async counter limitation added from phone logs; no new benchmark for it)
- Implementation or relevant code: [benchmarks/micro/apis.mjs](../../benchmarks/micro/apis.mjs); [benchmarks/micro/README.md](../../benchmarks/micro/README.md); [benchmarks/probes/probe.mjs](../../benchmarks/probes/probe.mjs)
- Related: [wasm-zlib](wasm-zlib.md), [wasm-sha256](wasm-sha256.md), [wasm-buffer](wasm-buffer.md), [buffer-pooling](buffer-pooling.md)

## Current conclusion

The current API harness serves runtime.js without its WASM companions, so zlib figures can describe pako instead of the enabled Rust path.

The runtime's own `filesystem:*` counters (`startup-filesystem` / `request-filesystem` lifecycle lines) overstate async
calls: `lifecycle.js` times `sendAsync` to the end of its `await`, so each async call's `summedMS` includes whatever ran
before its continuation. During a compile they can read as seconds of file work that isn't there. The synchronous
`loopback:*` rows (calls to Swift) are not affected. For module loading, use `REPOGO_MODULE_TIMING` (0.1.52+).

## Hypothesis

Validate build identity and the active implementation before ranking optimization opportunities.

## Evidence

At d05ba0e, probe with WASM: 64 KB gunzipSync 34.2 / 35.3 µs Chromium/WebKit versus API harness 273 / 222; gzipSync 65.9 / 64.8 versus 478 / 367. The harness source confirms only runtime.js in browser build routing and phone staging at migration. Existing fake NodeFS cases exclude actual Swift/OPFS transport.

- [benchmarks/LOG.md: 2026-10-08 — Probes for 2.5× on Buffer functions, and the microbench's zlib gap](../../benchmarks/LOG.md#2026-10-08--probes-for-25-on-buffer-functions-and-the-microbenchs-zlib-gap)
- Async counters: in next-app's 0.1.50 load on the iPhone 14 Pro, `filesystem:readdir` grew by 1,008 calls and 1,737 ms
  during the first page with no `loopback:readdir` at all ([SvelteKit on the 14 Pro against the Mac](../../benchmarks/LOG.md#2026-10-08--sveltekit-starts-45-slower-on-the-iphone-14-pro-than-on-the-mac-over-the-same-nodefs-path)).

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Treat affected historical numbers as JS-fallback measurements, not shipped-WASM measurements. Do not erase those raw results.

## Revisit when

Before any WASM-sensitive comparison, and after any harness/build change.

## Next experiment

Time `sendAsync` without its continuation (or report the wait apart) so the async counters measure file work.
Serve/stage the complete runtime assets with correct MIME, verify activation (not merely fetch), record their hashes, then rerun both sides with the same harness. Separate startup/fallback from ready-state measurements.
