# Plan: Node compatibility, measured by Node's own tests

Status: in progress (2026-10-09 to 2026-10-10; first part `7d48cfc`, second part after it, unreleased). Research with Codex (two read-only reviews
of this repo and Node 22.19's source); decisions below. Measurements: `benchmarks/LOG.md`, the 2026-10-09 and
2026-10-10 "Node's own tests" sections. Compatibility, not speed; where a change costs speed it says so.

## The measure

`packages/node/test/node-suite.mjs` runs Node 22.19.0's `test/parallel` (from `.repos/node`, the version the runtime
reports) by category in the runtime, through `@repogo/runtime`'s `exec`, after this Mac's Node as a baseline. It
counts a test as Node's tools do: exit 0 passes; a test that skips itself (`1..0 # Skipped`) is a skip, never a pass;
one that fails on real Node is left out. Five self-checks must behave (a pass, an uncalled `mustCall`, a late throw,
`exitCode`, a failed assert) or the run stops.

`cd packages/node && bun run node-suite <categories> [--browser webkit] [--concurrency 10]`

## Where it stands (2026-10-10, second part)

638 of 1,840 counted tests pass in Chromium (34.7%), 637 of 1,840 in WebKit (34.6%), across the 31 app-relevant
categories, from 611 and 592 at `7d48cfc`. Strong: path 16/16, stream 143/165, stream2 23/25, buffer 49/56, url, util,
assert, querystring, string_decoder, events 20/25 + 4/5. Weak, with the reason: http 82/364 and net 39/135 (raw
sockets as HTTP bytes, our http's long tail), fs 57/162 (our semantics: symlinks, descriptors, permissions), child
12/94 (sync children now run, but most tests want real stdio pipes and signals), crypto (key generation, ciphers),
worker 33/124, zlib, process 16/77. Real projects: 17 GitHub repos run the same on `7253437` and `7d48cfc` (7 work, 5
break, 5 time out), so the first part's gains are in Node's tests, not yet in projects that start. Full tables in
`benchmarks/LOG.md`.

## The constraints

- Node's JavaScript runs on the page's engine, in Web Workers: V8 in Chromium, JavaScriptCore in WKWebView on iOS 26.
- Synchronous calls to the host (fs) are sync XHR or a SharedArrayBuffer relay; no raw TCP or UDP leaves the page.
- The phone pays for every byte of `runtime.js` at every start (2.09 MB before this work, 2.37 MB with Node's sources).

## Decisions

1. **Node's own JavaScript where it defines behaviour; ours where Node's mostly wraps native code.**
   - Node's own, unchanged (`scripts/vendor-node-internals.mjs`, run by `src/node-internals.js` with Node's
     primordials and JavaScript bindings): assert, util (inspect, format, deep equality, types, parseArgs, MIMEType,
     diff), legacy url, warnings, Buffer's numeric reads and writes, duplexPair, path.matchesGlob's minimatch.
   - events stays the `events` package, with what Node has added patched on (2026-10-10): `errorMonitor`, Node's
     ERR_UNHANDLED_ERROR, ERR_INVALID_ARG_TYPE for a listener, ERR_OUT_OF_RANGE for a limit, `on === addListener`.
     Node's own `lib/events.js` loads inspect, errors and validators as it loads, in every process and thread; the
     patches load Node's errors only when one is thrown. Not done: `captureRejections` (the package's constructor
     drops its options), `defaultMaxListeners`' error code (the package defines it unchangeably).
   - Core streams (Node 22's `lib/internal/streams`, replacing readable-stream, which is Node 18.19's) is a project of
     its own, below: Codex mapped what it needs (2026-10-10). Then readline, console, diagnostics_channel.
   - Stay ours: http and net (structured requests and fetch, not bytes), child_process, process, the timers'
     scheduler, vm, the module loader, crypto's algorithms, zlib's codecs.
2. **fs stays ours, with Node's argument checks.** `src/fs-checks.js` is a table, function → checks by argument, as
   `lib/fs.js` makes them, applied once in `createFS`; each check is a typeof when the argument is good, Node's own
   error when it isn't. Running Node's `lib/fs.js` over a JavaScript binding is possible (Codex listed the ~40 binding
   functions, the Stats layout, FSReqCallback and errors) but needs descriptors with identity, positioned reads and
   writes and async writes in the transport first: a project of its own, below.
3. **Pending work holds a token; the 3-second idle wait stays until it all does.** `liveness()` (runtime.js) gives
   each piece of pending work a token, `hold()`, held until released and only while referenced (`ref`/`unref`, as
   Node's handles): timers (the globals, `node:timers` and `timers/promises` with `ref: false`), child processes until
   'close', forked children (and a forked child's channel while it listens for 'message' or 'disconnect'), Workers
   until they exit (and a thread's parentPort while it's listened to; a thread with nothing left ends, as Node's),
   fs watchers unless `persistent: false`, connected sockets until 'close', listening servers, async file calls. Not
   yet: outgoing http requests in a child (the session's processes share one http module, so a request can't name
   its process), zlib and crypto jobs, MessagePorts other than parentPort, WebAssembly compiles. Until those hold
   tokens, a process still ends only after 3 s with nothing held: shorter waits have ended Vite mid-start before.
4. **Synchronous children (`spawnSync`, `execSync`, `execFileSync` of node) run where the files have a holder.** In
   a session whose files a worker of their own holds (`sharedFiles`, or a Rolldown project's shared routes), the
   holder starts the child on a thread of its own (`app/process.js`, `type: 'sync'`), since a Web Worker made by a
   blocked one doesn't start; the child reads and writes the session's files through the holder, and its output and
   exit code come back through shared memory (`src/sync-children.js`) while the parent waits in `Atomics.wait`.
   `input`, `encoding`, `stdio` (pipe, inherit, ignore), `timeout` (ETIMEDOUT) and `maxBuffer` (ENOBUFS; at most 64 MB
   each, since the buffers are made up front) are Node's. `execSync` splits its command as sh does and refuses what
   needs a shell (pipes, redirects, variables). Elsewhere (a phone session on NodeFS routes, which keeps its writable
   layer in the session's worker) `spawnSync('node')` says ENOSYS, and another command ENOENT. Known gaps: a child's
   `fs.readSync(0)` is still EOF (its `process.stdin` has the input); output is text, so binary bytes are re-encoded;
   a killed child is ended by terminating its thread, not by a signal handler.
5. **No HTTP parser for raw sockets.** About 40 http tests write HTTP bytes over `net` to an `http.Server`; ours takes
   structured requests. Real apps reach their servers through http and fetch. Not worth a parser.
6. **crypto key generation, ciphers and Diffie-Hellman wait for a project that needs them.** Hashing, HMAC, signing,
   random and WebCrypto are there; `randomInt` was `Math.random()` and is now Node's secure algorithm.
7. **What a browser can't give, the runtime doesn't pretend to:** file permissions (`chmod` isn't enforced),
   other users, signals to real processes, http2/tls/dgram/cluster servers, a promise's state in `inspect`, V8's own
   error wording (WebKit words its errors differently, and some tests assert V8's).

## Fixed on the way (each one a real bug, not just a test)

- A process that ran out of work ended with 0 and no `'exit'`; `process.exit()` didn't emit `'exit'`.
- A child process's `console.log` went to the page, not to its stdout, so a parent never saw it.
- `'uncaughtException'` and `'unhandledRejection'` listeners were never called.
- `server.listen(0, cb)`: `this` in the callback wasn't the server (105 of Node's http and net tests).
- `node -e`, `node -p` and eval Workers didn't exist.
- `crypto.randomInt` used `Math.random()`.
- WebKit: streams had no `Symbol.asyncDispose` (readable-stream took a private symbol before ours existed).
- A parent ended 3 s after its own last work while its child process or Worker still ran; a script that only watched
  files ended after 3 s; `node:timers` and `timers/promises` timers didn't keep a process alive.
- A Worker's thread never ended by itself; a terminated same-thread Worker kept polling.
- A socket that nobody read never emitted 'end' or 'close' (Node calls `read(0)` at EOF).
- A child's own `process`, `Buffer` and `console` were enumerable globals (Node's aren't).
- A throw from the main module skipped 'uncaughtException' listeners.
- A disconnected forked child never emitted 'exit'.
- `--unhandled-rejections=<bad>` was accepted: Node's test of it spawns itself, which then never ended.

## Projects for later, in order of value

1. **Startup cost of Node's sources on the phone.** Desktop measured (2026-10-10, `experiments/runtime-startup`):
   importing `runtime.js` didn't get slower (Chromium 48.7 → 32.1 ms, WebKit 44.0 → 42.4 ms); the first
   `require('util')` costs 4–6 ms more, once per process. iPad Pro 11" (2018), next-app in Runtime Lab, 2+2 against
   `HEAD` (2026-10-10): no regression in cold load, reload or restart; Next ready on restart 35–45 ms later. Gate left
   before release: RepoGo on the 14 Pro after the tag (single new-version run, against saved runs).
2. **The rest of exact liveness** (decision 3): tokens for a child's outgoing http requests (per-process http
   clients), zlib and crypto jobs, MessagePorts; then end at quiescence instead of 3 s. Every short `node` child
   (a postinstall script, Next's `tsc --showConfig`) now waits 3 s after its last work. Gate: no premature exit in the
   demo's examples on both engines, and the real-repo list unchanged.
3. **Synchronous children on the phone** (decision 4): a NodeFS session would need its writable layer in the holder
   before code runs (`shareRoutes`, as Rolldown projects do), which costs every file call a round trip. Only if a real
   project needs `execSync('node …')`.
4. **Node 22's core streams** (decision 1), with events on one shared loader: Codex's map (2026-10-10) lists the
   closure, the shims (abort_controller, event_target, FastBuffer identity) and the cycle to break. Measure startup on
   the phone before keeping it: every process loads streams.
5. **Per-process Node internals.** Node's `warning.js` and the rest are bound to the first runtime's process, so a
   child's `process.emitWarning` writes to its parent's stderr (`test-process-warnings.mjs`).
6. **fs on Node's lib** (decision 2), only if the table of checks and our semantics keep failing real projects.

Real projects are the other measure: `apps/demo/scripts/try-repos.mjs` over the fixed list in
`experiments/real-repos/repos.txt` (17 repos), the committed runtime against this one, before claiming more projects
run.
