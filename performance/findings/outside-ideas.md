# Ideas from outside designs

- ID: `outside-ideas`
- Tags: compatibility, design review
- Status: **investigating**
- Evidence scope: design reviews of other open-source runtimes; nothing of theirs run here
- Last checked: 2026-10-10 at `7253437`+wt (Node's own tests across 31 categories, and a startup measurement; see benchmarks/LOG.md)
- Related: [benchmark-validity](benchmark-validity.md)

## Current conclusion

Reading how other open-source runtimes are built gives ideas to try here. Each idea gets its own finding and is
measured on this runtime alone.

## Hypothesis

Outside designs and test strategies point at architectural opportunities for this runtime.

## Evidence

**An iOS WebView runtime (design review 2026-10-08; not run here).**

- **Architecture:** WASIX in a hidden WKWebView loaded from a Swift loopback server with COOP/COEP, SAB/Atomics
  filesystem RPC, OPFS or native storage, and guest HTTP on localhost.
- **A compatibility gap it showed us:** outbound DNS and TCP through Swift. TLS stays in the guest; buffers are
  bounded at 1 MiB receive / 256 KiB send with 64 KiB chunks; DNS and connect time out after 30 s. Our `net.Socket`
  reaches only servers inside the runtime, and DNS answers only localhost. This is a compatibility choice, not a
  performance one.
- **Ideas taken from it:** [wasm-shared-memory-maximum](wasm-shared-memory-maximum.md),
  [message-handler-transport](message-handler-transport.md) and
  [webview-inactive-scheduling](webview-inactive-scheduling.md).

**A Node runtime built on N-API and WASIX (design review 2026-10-09; nothing built or run).**

- **Design:** Node's own `lib/` unchanged, over Node's C++ bindings rewritten against N-API. Bulk bytes are copied
  between WASM memory and JS through leases; its notes record a quadratic copy in sync gunzip. Our zlib copies once
  each way (`src/zlib.js` `rustTransform`), so that bug has no counterpart here.
- **Compatibility evidence:** it runs Node's own `test/parallel` by category, which led to our suite below.
- **Ideas, unmeasured proposals:**
  - Run Node's own `test/parallel` against the runtime by category with a skip list, starting with path, events,
    url, string_decoder, buffer and stream, for a regression baseline larger than node-browser's. **Built
    2026-10-09** (`packages/node/test/node-suite.mjs`): 178 of 295 in Chromium, 176 in WebKit, for 9 categories;
    [benchmarks/LOG.md](../../benchmarks/LOG.md#2026-10-09--nodes-own-tests-in-the-runtime-path-querystring-url-events-string-decoder-assert-util-buffer-stream-178-of-295-in-chromium-176-in-webkit).
    After running Node's own assert, util and url and fixing what the suite found (unreleased): **256 in Chromium, 250
    in WebKit**, with Buffer's checks costing WebKit 4–10 ns on small calls;
    [benchmarks/LOG.md](../../benchmarks/LOG.md#2026-10-09--nodes-own-tests-second-round-256-of-295-in-chromium-250-in-webkit-buffers-checks-cost-46-ns-on-small-webkit-calls).
    Not measured: a site's load, and the phone, with `runtime.js` 2.09 → 2.37 MB. Widened 2026-10-10 to 31
    categories (601 of 1,857 in Chromium) with a plan and its decisions: [plans/node-compatibility.md](../../plans/node-compatibility.md).
  - Give Rolldown's threads the parent's compiled module, as `app/swc-pool.js` does for SWC; each thread now compiles
    its own 11 MB module (`app/worker.js` `ROLLDOWN_POOL`). Measure each thread's compile time and memory on WebKit
    and the 14 Pro first.
  - Time a child runtime's start (`new Worker` → ready) with a lifecycle line; nothing records it. A builtins
    bytecode cache can't be built in a page, but loading rarely used built-ins on first require could be tried once
    the number exists.
  - For [wasm-shared-memory-maximum](wasm-shared-memory-maximum.md): reuse the most recently idle worker, since
    rotating workers delays reclamation of shared memory reservations. Count memories still alive after Rolldown's
    threads exit.
  - For [benchmark-validity](benchmark-validity.md): print a fixed checksum per microbenchmark case and run A/Bs as
    interleaved pairs; a per-case output checksum and `implementation: wasm|fallback` field would show what ran.
  - Engine code caching: serving pre-wrapped modules as scripts, already listed as unproven in `TIMELINE.md`.

See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Keep as a source of ideas; each idea gets its own finding and measurement.

## Revisit when

An open-source runtime publishes a design worth reviewing.

## Next experiment

Take the next unmeasured proposal above into its own finding.
