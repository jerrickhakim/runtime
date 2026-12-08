# Synchronous Swift calls through a script message handler

- ID: `message-handler-transport`
- Tags: filesystem, transport, swift, sab, ios
- Status: **shipped** (on by default from 0.1.57; `REPOGO_FS_RELAY=0` in a site's environment turns it off; 0.1.56 was opt-in)
- Evidence scope: isolated probe, Lab next-app A/B on the 14 Pro (iOS 26.6) in three builds that disagree, and one RepoGo run with it on
- Last checked: 2026-10-08 at `ed709de`+wt (Lab A/B)
- Implementation or relevant code: [packages/node/src/loopback.js](../../packages/node/src/loopback.js) (`nativeRequest`, `NATIVE_LIMIT`, `BULK`); [packages/node/app/host.js](../../packages/node/app/host.js) (`relayNodeFS`); [packages/node/app/worker.js](../../packages/node/app/worker.js) (`REPOGO_FS_RELAY`); [Sources/WebRuntime/NodeFSMessages.swift](../../Sources/WebRuntime/NodeFSMessages.swift); [Sources/WebRuntime/NodeSiteHosts.swift](../../Sources/WebRuntime/NodeSiteHosts.swift); [apps/lab](../../apps/lab) (`--fs-relay`); [experiments/webview-probes](../../experiments/webview-probes) (`transport`)
- Related: [worker-ipc](worker-ipc.md), [opfs-package-cache](opfs-package-cache.md), [warm-package-batch](warm-package-batch.md), [base64-hex](base64-hex.md), [jspi](jspi.md)

## Current conclusion

Built and released in 0.1.56, **off by default**. A site opts in with `REPOGO_FS_RELAY=1` in its environment
(environment.json); Lab uses `--fs-relay`.

**Lab next-app on the 14 Pro:**
- The small calls are reliably faster: 205 calls, 669–720 → 451–486 ms, in every build.
- **The shipped build:** cold check ~0.25 s faster (12.55/12.61 → 12.22–12.40 s), `next-prepared` ~0.1 s
  faster. That's 3 relay runs and 2 XHR runs.
- **Two earlier builds:** the relay runs were ~0.8–1 s *slower* cold, because XHRs it never touched
  (`pack-folder`) slowed from 1.6 to 2.7 s. That's 4 relay runs and 4 XHR runs, cause not found.

**RepoGo on the 14 Pro** (one run, opt-in on for next-app, sveltekit-3 and nuxt):
- All three loaded.
- A reopen with filled stores relays few calls: 105 for next-app, 2–4 for the Vite sites.
- Page times against 0.1.55 were within single-run spread.

On 2026-10-08 the user chose to turn it on by default in 0.1.57, with the earlier builds' slowdown still unexplained. Watch cold starts for it.

## Hypothesis

A sync XHR from a worker goes through WebKit's networking process, the loopback HTTP server and HTTP parsing. A
script message goes from the page to the app's process. If the relay
(worker → `Atomics.wait`, page → `postMessage` handler with a reply → Swift → page → `Atomics.notify`) is clearly
cheaper than the 2.00 ms recorded for a 4 KB sync XHR on the 14 Pro, then every `loopback:*` call left after batching
and the OPFS store gets cheaper.

The estimated gain is calls × savings. Count the calls from the `request-filesystem` lifecycle line, which shows
`loopback:*` operations; savings is unknown. The gain only matters if those calls are on the critical path.

- **Costs and risks:**
  - The page's main thread must be free to relay calls, and it already relays sockets and streams.
  - Bytes cross the message boundary as base64.
  - A call in flight when the page goes away needs an answer.
  - The handler runs on Swift's main actor unless it is moved off.
- **Keep:** the relay's round trip is clearly below sync XHR at 4 KB and 64 KB on the 14 Pro (medians and spread),
  and a load's `loopback:*` count × savings is a visible share of its first page.
- **Drop:** no clear round-trip win, or the remaining calls are too few to matter.

## Evidence

**Probe, 2026-10-08** ([LOG](../../benchmarks/LOG.md#2026-10-08--three-webview-ideas-probed-in-lab-on-the-iphone-14-pro-shared-memory-maximum-limits-a-page-to-3-rolldown-memories-a-reply-handler-beats-sync-xhr-45-none-doesnt-keep-a-detached-page-at-speed)). One run of 10 rounds, rotating the method order, in both the
cold and warm phases. Every read was checked. Medians, cold / warm:

| Size | sync XHR (today) | Atomics + reply handler (Swift, base64) | Atomics + page answer (hop only) |
|---|---|---|---|
| 1 B | 2.00 / 1.98 ms | **0.38 / 0.38 ms** | 0.06 / 0.08 ms |
| 4 KiB | 1.96 / 1.96 ms | **0.42 / 0.52 ms** | 0.08 / 0.10 ms |
| 64 KiB | 2.08 / 2.08 ms | **0.60 / 0.58 ms** | 0.08 / 0.08 ms |
| 1 MiB | 3.52 / 3.80 ms | **1.56 / 1.44 ms** | 0.22 / 0.10 ms |

- **Where the time goes:** the worker ↔ page hop is ~0.06–0.10 ms. The handler adds ~0.3 ms for the round trip
  to Swift, plus its file read and base64.
- **Lab's conditions:** its main actor was idle, and the file read ran in a detached task, as Lab's NodeFS route
  does.
- **Not measured:** main-actor contention, many concurrent callers, and the calls the runtime actually makes.

**External design, not ours.** Another WebView runtime's iOS backend works this way:
- Worker filesystem RPC uses "SharedArrayBuffer/Atomics, 64 KiB chunks, a 512 KiB response limit, and a 30-second
  deadline".
- The page relays it through `window.webkit.messageHandlers.<name>.postMessage`, answered by a
  `WKScriptMessageHandlerWithReply`.
- It sends file bytes as base64 (`Uint8Array.prototype.toBase64` when present) "avoiding
  per-byte JSON numbers".

**Ours.** The 14 Pro transport numbers in [opfs-package-cache](opfs-package-cache.md) are 4 KB sync XHR 2.00 ms and
1 MB 3.56 ms, against <0.02 / 0.08 ms for Atomics/OPFS. [worker-ipc](worker-ipc.md) measured worker↔worker SAB
only, not page↔Swift.

**Lab A/B, 2026-10-08** ([LOG](../../benchmarks/LOG.md#2026-10-08--the-nodefs-relay-atomics--script-message-handler-in-lab-on-the-14-pro-small-calls-30-faster-cold-start-025-s-faster-in-the-shipped-build-but-1-s-slower-in-two-earlier-builds-cause-unknown)). next-app, `--dependencies --restarts 1`, on the 14 Pro,
alternated, in three builds:

| Build | Cold check, relay | Cold check, XHR | `pack-folder` XHRs, relay / XHR |
|---|---|---|---|
| relay on, 4 MiB limit | 13.58, 13.01 s | 12.52, 12.24 s | 2.66, 2.64 / 1.65, 1.61 s |
| relay on, 64 KiB limit | 13.35, 13.31 s | 12.48, 12.64 s | 2.68, 2.73 / 1.63, 1.71 s |
| opt-in (shipped) | **12.40, 12.22, 12.31 s** | 12.61, 12.55 s | normal |

**Ruled out:**
- **Payload size:** the 64 KiB build was still slow.
- **A cost on the XHR right after a relayed call:** the probe measured 1.96–2.16 ms either way.

**Unknown:** the cause of the slowdown. The remaining difference is that the shipped build registers the handler
and posts the port in both modes, while the earlier baselines registered neither.

### Reproduction

- **Probe:** `node experiments/webview-probes/run.mjs transport --phone <device ID>`, with Lab installed from this
  tree (harness `2c396048`; interleaved rerun `13a23676`).
- **App:** `node apps/lab/scripts/lab.mjs stage apps/demo/examples/next-app --dependencies --restarts 1 --checks
  <title check>`, then `run <case> --device <id>`, alternating with and without `--fs-relay`.
- **Raw (local only):** `benchmarks/2026-10-08_1952_lab-webview-transport.json` and
  `benchmarks/2026-10-08_2030_lab-relay-next-app.json`.

## Decision

- **0.1.56:** released as an opt-in. The probe passed its keep criterion. The app result met it in the shipped
  build, but failed it in two earlier builds whose slowdown is unexplained.
- **0.1.57, the user's call:** on by default. A site turns it off with `REPOGO_FS_RELAY=0`; Lab's switch is
  `run --fs-xhr`. Deployed to the iPhone Air.
- **On the Air, 0.1.57:** every demo example was opened once. 9 of 10 Node sites loaded, with 5–559 relayed calls
  each at ~1.2–1.6 ms and none giving up. astro wasn't done by 45 s; its cause is unknown, and it's not attributed
  to the relay. There's no earlier Air run to compare.

## Revisit when

Revisit when any of these happens:
- RepoGo measures sites with the opt-in.
- Someone finds the earlier builds' bulk-XHR slowdown.
- Batching removes almost all remaining `loopback:*` calls from a cold start.

## Next experiment

1. **Done, 2026-10-08:** RepoGo on 0.1.56 with the opt-in, one run; see the LOG entry.
2. **To find the slowdown:** rerun the earlier build's configuration (handler registered only in relay runs)
   against the shipped one. Also log Swift's `pack-folder` time in Lab, to split server time from transport.
3. **Before turning it on by default:** a large-next-app A/B, and a Vite or Rolldown site (sveltekit-3), whose
   holder and threads use ports of their own.
