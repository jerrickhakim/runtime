# A smaller maximum for shared WebAssembly memories

- ID: `wasm-shared-memory-maximum`
- Tags: wasm, memory, rolldown, workers, ios
- Status: **investigating**
- Evidence scope: isolated probe on the 14 Pro (iOS 26.6, Lab) and desktop Chromium/WebKit, one run each; no application measurement
- Last checked: 2026-10-08 at `1e5d7bb`+wt (probe run)
- Implementation or relevant code: [experiments/webview-probes](../../experiments/webview-probes) (`memory`); [packages/node/src/natives.js](../../packages/node/src/natives.js) (`WASM_BUILDS`); [packages/node/src/module.js](../../packages/node/src/module.js) (`ROLLDOWN_MEMORY`, `ROLLDOWN_INITIAL_PAGES`); [packages/node/test/unit.test.mjs](../../packages/node/test/unit.test.mjs) (the Rolldown memory test); [packages/node/src/worker-threads.js](../../packages/node/src/worker-threads.js)
- Related: [rolldown-memory](rolldown-memory.md), [idle-site-memory](idle-site-memory.md), [memory-entitlements](memory-entitlements.md), [swc-threads](swc-threads.md), [outside-ideas](outside-ideas.md)

## Current conclusion

On the iPhone 14 Pro (iOS 26.6), a page's workers can hold only **3** shared memories with a 4 GiB maximum, which
is Rolldown's shape as 0.1.46 makes it. They hold 6 at 1 GiB and 18 at 256 MiB. Past that, the constructor throws
`RangeError: Out of memory`; the declared maximum sets the limit, not `initial`. Unshared memories aren't limited.
[rolldown-memory](rolldown-memory.md) lowered only Rolldown's `initial`.

What isn't established:
- whether real loads hold more than one or two such memories (up to six napi-rs packages can load);
- whether these reservations count toward the termination limit (the probe throws; it didn't end the process);
- whether past phone failures were this `RangeError`.

Lowering the maximum is cheap and now has a measured mechanism, but no measured app benefit.

## Hypothesis

A shared `WebAssembly.Memory` can't move when it grows. Each worker that imports it therefore needs the address range up
to its declared maximum. If iOS WebKit reserves that range eagerly, or counts it against the WebContent process, then a
4 GiB maximum adds up across the Rolldown memory, its worker realms and any other shared memory in the page. That
would push the process toward a failed allocation or termination, even though the bytes in use are far smaller.
Capping the maximum to what the workload actually reaches, and never lowering `initial`, would remove that pressure.
This mechanism is inferred, not measured. We don't know whether iOS charges reservations against jetsam limits.

Another WebView runtime also observed that WebKit "may keep shared-memory reservations until every importing realm is collected". So
a worker that imported a shared memory and stays alive, or isn't collected yet, keeps the reservation. Closing such
workers when their work ends is a second, independently testable part. Measure it separately if the cap alone isn't
decisive.

- **Metric:** web-process terminations and completed first pages, on the AGENTS.md RepoGo procedure (next-app,
  sveltekit-3, nuxt) and large-next-app in Lab. Also watch for a `RangeError` or out-of-memory error during
  `memory.grow`.
- **Keep:** fewer terminations with no new growth failures, and no slower first page beyond the recorded spread.
- **Drop:** no change in terminations, or any build or page that needs more than the cap.

## Evidence

**Probe, 2026-10-08** ([LOG](../../benchmarks/LOG.md#2026-10-08--three-webview-ideas-probed-in-lab-on-the-iphone-14-pro-shared-memory-maximum-limits-a-page-to-3-rolldown-memories-a-reply-handler-beats-sync-xhr-45-none-doesnt-keep-a-detached-page-at-speed)). This is one run on the phone, cold and warm. Each case
runs in a fresh worker, holding memories until one throws.

| Shape (pages initial / maximum) | 14 Pro iOS 26.6 | WebKit 26.5 (Mac) | Chromium 151 |
|---|---|---|---|
| shared 16 / 65536 (4 GiB) | **3** | 15 | 123 |
| shared 2048 / 65536 (Rolldown, 0.1.46) | **3** | 15 | 64 (limit) |
| shared 16 / 16384 (1 GiB) | 6 | 38 | 123 |
| shared 16 / 4096 (256 MiB) | 18 | 128 (limit) | 123 |
| shared 2048 / 4096 | 18 | 64 (limit) | 64 (limit) |
| unshared 16 / 65536 | 128 (limit) | 128 | 123 |

- **Measured:**
  - Every held memory could still grow.
  - A terminated worker's memories were given back: the repeat case and the warm phase matched the cold one.
  - The process didn't end; the constructor threw.
- **Inferred:** shared memories reserve their declared maximum against a limited address-space budget. The totals
  aren't a constant sum.

**External observation, not ours.** Another WebView runtime's iOS backend says: "WebKit on iOS rejected the second command's
{initial: 133, maximum: 32767, shared: true} allocation." It now wraps `WebAssembly.Memory` in a Proxy that caps
every `shared: true` maximum at 3072 pages (192 MiB) and leaves `initial` alone. It runs one worker per
WASIX thread and closes it when the thread finishes, so WebKit can reclaim the memory. Its note gives no device or OS
version.

**Ours.**
- Rolldown's rewritten block in the unit test is `initial: 2048, maximum: 65536, shared: true`, so only
  `initial` changed in 0.1.46.
- Process deaths still happen on the 14 Pro:
  - SvelteKit 3 (see [rolldown-memory](rolldown-memory.md));
  - large-next-app in Lab after the cold phase (`1e5d7bb`).
- Their cause is not established.

### Reproduction

`node experiments/webview-probes/run.mjs memory --phone <device ID>` (Lab installed from `apps/lab/scripts/install.sh`);
`node experiments/webview-probes/run.mjs memory` for desktop Chromium and WebKit. Raw: `benchmarks/2026-10-08_1951_lab-webview-memory.json`,
`benchmarks/2026-10-08_1950_desktop-webview-memory.json` (local only).

## Decision

Open: investigating. There's no runtime change yet.

## Revisit when

A phone run records terminations with and without the cap. Revisit sooner if Rolldown or napi-rs change the
declared maximum, or WebKit documents how shared-memory maxima are reserved.

## Next experiment

1. **Count the real loads' memories.** Log each `WebAssembly.Memory` the runtime creates (shared, initial,
   maximum, package) during a SvelteKit 3 and a large-next-app start on desktop. Check the declared maxima of the other
   `WASM_BUILDS` packages. If no load holds more than three, the cap would only add headroom.
2. **Find each memory's real peak pages** on the desktop, then set Rolldown's maximum (and any other's) to that peak
   with a margin in the loader rewrite. The unit test must keep instantiation working.
3. **Run the AGENTS.md RepoGo procedure once** on the new tag. Watch for `RangeError: Out of memory` and web-process
   endings.
