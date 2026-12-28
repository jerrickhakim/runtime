# Timeline: what we tried, what it gave, what we decided

**A historical record.** This repository was published as a fresh history on 2026-12-08. Commit hashes, raw
`*.json` results, `.plans/` and some `experiments/` folders cited below are from the earlier private history and aren't
here; the measurements stand as recorded, but those paths can't be checked out. Device IDs and private project names
are replaced with placeholders (`<device-id>`, `large-next-app`, `project-a`…).

For current optimization status, start at [performance/INDEX.md](performance/INDEX.md). Entries here preserve
decisions and observations at the time they were written; later findings may supersede their status or explanation.

Built from the Claude conversations that did the work, `benchmarks/LOG.md` (which has the full method for each benchmark), the git history and the write-ups of the `experiments/` folders. Times are local EDT (UTC-4).
Abbreviations: **Chromium/WebKit** = Playwright's Chromium 151 and WebKit 26.5 on an M3 Pro Mac; **14 Pro** = iPhone 14 Pro, iOS 26.6; **Air** = iPhone Air, iOS 27.0; **Lab** = the Runtime Lab app (`apps/lab`); **RepoGo** = a RepoGo Debug build.
"Cold" is a first start with nothing cached, "reopen"/"restart" a start with the browser's storage kept. "2+2" means two baseline and two change runs, alternated.

## 2026-12-27 — Homepage repo compatibility

[All seven listed repos rendered in both desktop engines](benchmarks/LOG.md#2026-12-27--homepage-repo-compatibility).
Keep the Next.js TypeScript 7 config fallback, parameterized manifest functions,
Contentlayer first-generation wait and Vite preview launch setting. Let Next's
process listeners handle background exceptions so the playground can load its
scripts in WebKit. The repo checker now rejects a custom 404 at the root.
No tag, deployment or new iPhone check.

## 2026-12-27 — Filter unrelated paths before extracting directory entries

Keep the [filtered scan](performance/findings/memory-directory-index.md) (`memory-directory-index`).
It needs no secondary index. In Chromium the Next demo's median server-ready to page time fell
2364 → 2235 ms cold and 2351 → 2011 ms warm (3+3). WebKit cold improved but warm totals rose
with longer installs. Tiny listings were slightly slower. Rebuilt locally, no release or phone trial.

## 2026-12-27 — Reuse verified SWC files for Next’s second compiler location

Keep [swc-install-reuse](performance/findings/swc-install-reuse.md) for matching archives in browser
installs. Chromium's isolated cached Next.js install fell from 537 to 492 ms. Page timings varied and
do not establish a startup improvement. Rebuilt locally. No release or deployment.

## 2026-10-22 — A child's idle quiet is 300 ms; the page's own work holds it

**Decision:** a child process (and `node -e`, a same-thread Worker, a run that exits when idle) ends 300 ms after
nothing holds it, not 3 s ([`child-idle-quiet`](performance/findings/child-idle-quiet.md)). The 3 s of 0.1.19 stood
for work nothing counted; that work now holds every idle process while it's under way (`page-work.js`): WebAssembly
compiles, esbuild's calls, a fetch until its response. A child's `globalThis.setTimeout` is its own counted timer.
Under Node, cleared timers no longer keep running (`clearNodeTimeout`). **Measured** (M3 Pro): the node unit suite
36.1 → 11.2 s (3+3); Node's child/worker/process/timers tests lost no pass (Chromium 81 → 83, WebKit 79 → 82) and
finished in about half the time; every demo example ran in Chromium and WebKit on both sides (1+1). Implemented,
not released; phone not run. Numbers in `benchmarks/LOG.md`.

## 2026-10-12 — 0.1.69: RepoGo's terminal runs on the Node runtime

**Decision:** the Swift half of [plans/terminal.md](plans/terminal.md) comes off hold, by the user's ask. **What:**
`NodeSiteHosts.terminals` (`NodeSiteTerminals`) opens host.js's terminal in a site's page, which it starts if needed;
`NodeSites(terminals:)` carries it to RepoGo, whose `LocalTerminals` makes a session in a project on the runtime that
terminal instead of `Shell.swift` (and opens it again when the site's page restarts, as it does after an install).
On NodeFS, which RepoGo's sites are, the terminal reads the project through the routes, refuses writes (EROFS: step
2), and sends runtime commands to the session's worker, which runs package managers' installs through the app
(0.1.68's `nodeInstall`); `node <file>` can't start yet (step 3). A terminal's `npm install -D <name>` on shared files
now adds the package too (`installFor`). **Checked:** node unit, swift, sdk, bundler, git, micro, notices,
node-browser (93 of 93, Chromium), the demo's terminal spec (Chromium and WebKit); `host.html` over `nodefs-serve`
in Chromium 151 and WebKit 26.5 (ls, cat, a refused touch, `npm install -D zod` planned and handed to the app);
RepoGo's LocalRPC built against it, its LocalTerminals and LocalSites tests (18) passed. Phone not yet run.

## 2026-10-12 — 0.1.68: a project's own `npm install` runs; packages can be added

**Why:** on RepoGo (0.1.67, 14 Pro), a Next project with a tsconfig.json but no `typescript` in package.json never
started: Next ran `npm install --save-dev typescript @types/react` itself, and `child_process.spawn('npm')` failed with
`spawn npm ENOENT`, which every request then answered with. **What:** `spawn` of `npm`, `npx`, `pnpm`, `yarn` or `bun`
goes to the session's `commands` (worker.js `packageManagers`), planned by `commands.ts` as the terminal plans them:
a script or package command runs as a `node` child; an install may now name packages (`npm install -D <name>`, `yarn|pnpm|bun
add`), which are added to package.json (`^` the registry's latest) and installed. Files handed over install in the
worker (install.js); RepoGo's files on disk go to the page's new `nodeInstall` handler (NodeInstallMessages.swift),
which writes package.json and waits for NodePackages, reached through `NodeSiteRequest.packages` so RepoGo needs no
code change. Both installers now also resolve what package.json asks for and the lockfile doesn't list. **Checked:**
node unit (258, 3 skipped), swift, sdk (50), bundler, git, micro, notices, node-browser (93 of 93, Chromium); in the
demo, next-app with typescript and @types/react removed from package.json and its lockfile installed them and answered
`GET / 200` in Chromium 151 and WebKit 26.5 (one run each); the unchanged next-app still started. Phone not yet run.

## 2026-10-12 — 0.1.67: the liveness and child-process work released

A release of the shared tree's uncommitted work (the entry below, the real-repos list `apps/demo/REPOS.md`, the demo's
local page) on top of 0.1.66. **Fixed on the way:** a killed forked child kept looking for idle every 100 ms, for
ever, since its listening channel held it; under Node that kept `test/unit.test.mjs` from ending. The parent's
kill() now stops the child's liveness (`repogo.stop`). **Checked:** node unit (253, 3 skipped), swift, sdk,
node-browser (93 of 93), notices, shipped files. The demo's Playwright tests, the bundler's suites and the real repos
were not rerun; phone not measured.

## 2026-10-10 — Pending work holds the process alive; synchronous `node` children; events' additions

[plans/node-compatibility.md](plans/node-compatibility.md) decisions 1, 3 and 4. **Decisions:** each kind of pending
work holds a liveness token, with Node's ref/unref (timers of every API, child processes, forked children's channels,
Workers and their parentPort, watchers, sockets); the 3-second wait stays until http clients, zlib, crypto and
MessagePorts hold one too. `spawnSync`/`execSync` of node run where the files have a holder (the holder starts the
child; shared memory carries its output), ENOSYS elsewhere, including the phone's NodeFS sessions. events keeps the
package with Node's additions patched on; Node 22's streams with Node's events is a measured project, not done.
**Found:** a parent ended while its child or Worker ran; a watching script ended after 3 s; Workers never ended;
unread sockets never closed; a child's globals were enumerable; Node's test of a bad `--unhandled-rejections` spawned
itself without end. Node's suite: **611 → 638 in Chromium, 592 → 637 in WebKit** (one run each). 17 real repos: the
same results on `7253437` and `7d48cfc`. Implemented, not released; phone not measured. Numbers in `benchmarks/LOG.md`.

## 2026-10-10 — 0.1.66: the runtime's own requests use the browser's fetch, not the project's

**Why:** on 0.1.65 the sveltekit example exited on the iPhone Air, twice, the second time from a clean state
(`benchmarks/LOG.md`, 0.1.65 on the iPhone Air): `Cannot use relative URL (/__repogo/node/fs/pack?…) with global
fetch`. SvelteKit's dev server replaces the global fetch with one that refuses relative URLs during a render, and
NodeFS's async reads (`loopback.js` `sendAsync`) called whatever fetch was global. **What:** `src/native-fetch.js`
keeps the fetch the runtime loaded with; NodeFS's async reads, the installer's default and the WebAssembly loads use
it. http.request keeps the global one, which carries other sites' requests through the app. **Checked:** a unit test
that fails without the change; node unit (220), swift, node-browser (93 of 93), notices. The demo hands its files over
in memory, so it doesn't take this path; the phone is the test.

## 2026-10-10 — 0.1.65: Node's own assert, util and url; native SWC's per-hop stamps; a source maps switch

A release of `main` at `7d48cfc` for a phone test, without the uncommitted child-process work (the entry above it in
the shared tree). **What the app gets:** Node's own lib files for assert, util and legacy url, and the behaviours
listed in `7d48cfc` (node -e/-p, uncaughtException/unhandledRejection listeners, exit and beforeExit, fs argument
checks, eval Workers); native SWC's calls stamped at each hop (`dbe8b15`); `REPOGO_SOURCE_MAPS`, an experiment switch,
default unchanged (`8b067be`). **Checked:** swift, node unit (219), node-browser (93 of 93, Chromium), notices,
shipped files matching sources; the Playwright demo tests and the bundler's browser suite not run for this release.
Phone not measured yet.

## 2026-10-10 — Node compatibility: the plan, and the suite across 31 categories

[plans/node-compatibility.md](plans/node-compatibility.md), from two read-only reviews by Codex of this repo and Node
22.19's source. Node's own tests across every app-relevant category: **611 of 1,858 counted tests pass in Chromium,
592 of 1,864 in WebKit**
(the harness now counts a self-skipping test as a skip; this morning's run had counted crypto's 94 skips as passes).
**Decisions:** Node's own JavaScript where it defines behaviour, ours where Node's wraps native code (http, net,
child_process, process, timers, vm, the loader, crypto's algorithms); fs keeps ours behind Node's argument checks (a
table, `src/fs-checks.js`); the 3-second idle wait stays until every kind of pending work holds a token; synchronous
`node` children wait for that and for the files holder (meanwhile `ENOSYS`); no HTTP parser for raw sockets; crypto key
generation and ciphers wait for a project that needs them. **Fixed:** `listen`/`close` callbacks, eval Workers, Node's
fs checks, MessagePort methods, a secure `crypto.randomInt`. Startup, desktop: importing `runtime.js` 48.7 → 32.1 ms
in Chromium, 44.0 → 42.4 ms in WebKit; the first `require('util')` +4–6 ms. Phone not measured. Implemented, not
released. Numbers in `benchmarks/LOG.md`.

## 2026-10-09 — Node's own tests run against the runtime; Node's own assert, util and url replace ports

[outside-ideas](performance/findings/outside-ideas.md): another Node runtime runs Node's own suite.
`packages/node/test/node-suite.mjs` runs Node 22.19.0's `test/parallel` by category in the runtime, through `exec`,
after this Mac's Node as a baseline, with self-checks that a failure is seen as one. First run: 178 of 295 in Chromium.
**Found and fixed on the way:** a process that ran out of work ended with 0 and no `'exit'` (every `mustCall` passed);
a child's console bypassed its stdout and stderr; `'uncaughtException'` listeners were never called. **Decision:**
pure-JavaScript built-ins become Node's own files where they can (`assert`, `util`, legacy `url`, warnings, Buffer's
numeric methods; `scripts/vendor-node-internals.mjs`, `src/node-internals.js`), hand-written only where the browser
needs it, each checked against Node's tests; plus `node:test`, `node -e`/`-p` and Node's Buffer errors. Now 256 of 295
in Chromium, 250 in WebKit. Buffer's added checks cost WebKit 4–10 ns on small calls (microbench, 3 rounds of 2+2); a
site's load and the phone not measured. Implemented, not released; `runtime.js` 2.09 → 2.37 MB. Numbers in
`benchmarks/LOG.md`.

## 2026-10-09 — RepoGo drops native SWC: Next compiles in the runtime's WebAssembly SWC

[native-swc](performance/findings/native-swc.md): RepoGo's Debug build had linked NextSWC from this repo's local
`experiments/next-swc` behind a Developer flag ("Native SWC", `repogo.node.nativeSWC`), never committed. NextSWC is
built from one Next version (16.3.8), so each Next release would need a new native build and a RepoGo release to use it.
**Decision:** removed from RepoGo's working tree (the package reference, `NativeSWC.swift`, the flag and the
`REPOGO_NATIVE_SWC` environment); every Next project compiles in the runtime's WASM SWC (`swc-pool.js`). Native SWC
stays a Runtime Lab switch. No benchmark ran.

## 2026-10-09 — NativeTools: native SWC as a package an app opts into

[native-swc](performance/findings/native-swc.md): `NativeTools/` is a Swift package apart from the root one (apps that pin
`WebRuntime` don't see it). An app calls `NativeTools.register(on:)` before the runtime's page loads and adds
`NativeTools.environment(for:)` to a site's environment, which turns native SWC on only for Next 16.3.8. Lab uses it;
RepoGo's Debug build is to replace its own copy with it. iPad, next-app cold, 2+2: 11.42 against 12.33 s (medians).
**Decision:** native tools ship this way, opt-in per app; not published as a binary yet, so linked from a local checkout.

## 2026-10-09 — 0.1.64: Next's tsc --showConfig off the runtime's thread; import verdicts

(On top of another session's 0.1.63, which removed the Vite bundler from WebRuntime.)

**Why:** on the 14 Pro, a Next 16.3 first open spent 3.1 s in a `tsc --showConfig` child process on the runtime's own
thread before Next was ready (loading TypeScript's compiler; Sucrase's parse of it alone 1.9 s).

**What:** [tsc-showconfig-ahead](performance/findings/tsc-showconfig-ahead.md) runs that command on a nested worker
as Next starts and answers Next's spawn from it; [import-verdicts](performance/findings/import-verdicts.md) skips
Sucrase's parse for 84 known big package files.

**Measured:** 14 Pro Lab next-app first open 11.3 → 7.7 s (Next ready 6.0 → 2.1 s), restart unchanged; against 0.1.61
(12.8 s) ~1.7×. A first build failed on the phone (an untransferred MessagePort), and one without the verdicts slowed
restarts to 6.9 s; both in the log.

## 2026-10-09 — NextSWC's Rust build tuned: faster compiles, 29% smaller

[native-swc](performance/findings/native-swc.md): the experiment's release build now uses full LTO, one codegen unit
and mimalloc, and serializes each result once. Mac corpus: compiles ~17% faster; iOS size added 37.31 → 26.33 MiB;
iPad: 1.5 → 1.2 ms per compile, cold open unchanged (2+2). **Decision:** keep the tuned build as the experiment's
default (`Cargo.toml`, `lib.rs`); native SWC stays a Lab switch. Not released.

## 2026-10-09 — Native SWC's calls traced on the iPad: the bridge is fast, the runtime thread is the wait

[native-swc](performance/findings/native-swc.md): per-hop stamps on every native call (0.1.64, iPad Pro 11" 2018) show
each WebKit crossing under a millisecond and compiles at 1.5 ms (medians); the reply then waits 17–31 ms for the busy
runtime thread. Native against WASM, 2+2 on the same build: cold first open 11.5 against 12.0 s (medians), first page
0.7–0.8 s sooner. **Decision:** no loopback transport (it would skip the fast hops); native stays a Lab switch; adopting
it in RepoGo (about 37 MiB) is the user's call after other devices. Not released.

## 2026-10-09 — Native SWC on the iPad in Runtime Lab: less compiling, no faster first open

[native-swc](performance/findings/native-swc.md): Runtime Lab can now run Next's async transforms in NextSWC (native
Rust, Next 16.3.8) through a `nodeSWC` script message handler, with `lab.mjs run --native-swc`
(`REPOGO_NATIVE_SWC=1`; `swc-pool.js` `native`). iPad Pro 11" (2018), next-app cold, 2+2 alternated: compile 1.5 s
against 3.0–4.5 s, first `GET /` ~0.8 s sooner, cold load unchanged (18.3 against 18.1 s, medians). **Decision:**
keep it a Lab switch; RepoGo doesn't link NextSWC. Not released.

## 2026-10-09 — 0.1.63: the Vite bundler no longer ships to RepoGo

**Decision:** RepoGo runs every Vite app with real Vite (`npm run dev`) in the Node runtime, as its "Run Vite in the
Node Runtime" flag did; the flag and the bundler's routes are gone. Real Vite runs the project's own plugins, config
and installed packages, where the bundler fetches packages from esm.sh and runs no Vite plugins. This overturns the
2026-10-04 17:35 decision (bundler the default until real Vite starts close to it) on compatibility, not a new
measurement: no benchmark ran for it, and the bundler's start was faster then (0.71 vs 3.5 s cold, desktop Chrome).

**In the release:** `WebRuntime` no longer carries `Runtime/bundler` (14.4 MB, 13.9 MB of it `esbuild.wasm`; the
resources go from about 17 MB to 3.7 MB). `RuntimeFolders.bundler`, `BundlerRuntime`, `SiteKind.vite` and the
`/__repogo/bundler`, `/__repogo/files` and `/__repogo/sandbox` routes are removed; `siteKind(_:node:)` and
`SiteResponse(request:root:)` lose their `runtime` argument. `packages/bundler` stays, built into its `dist/` for the
demo. Also in the tag: `buffer.wasm`'s 128-byte `is_ascii` step (5b753a0).

**Effect:** a Vite app's first open now installs its packages (with `esbuild-wasm`, about 14 MB) before Vite starts.
A Vite app without a `dev` script serves nothing. **To go back:** pin RepoGo to 0.1.62, or revert this commit and
RepoGo's, ship and tag.

**In the release** (each finding has its numbers):
- [read-ahead](performance/findings/read-ahead.md): what each module will read is fetched in the store's file worker,
  four at a time, while the runtime runs; the warm list goes the same way.
- [dynamic-import-precheck](performance/findings/dynamic-import-precheck.md): Sucrase's parse decides whether its
  `import(` transform would change a file.
- [async-reads](performance/findings/async-reads.md): webpack's concurrent reads are fetched together.
- [nodefs-tree-walk](performance/findings/nodefs-tree-walk.md) (Swift, WebRuntime): trees walked by folder descriptors.
- [same-static-copies](performance/findings/same-static-copies.md): Next's unchanged static chunks moved aside and back,
  not uploaded again.

**Measured:** desktop first opens 1.16–1.53× (next-app, nest, express; Chromium and WebKit), Chromium reopen
2.39 → 2.13 s; iPhone 14 Pro in Lab, next-app first open 12.84 → 11.65 s (median of 2), restart 4.78 → 4.59 s.
Not yet deployed or timed in RepoGo.

## 2026-10-09 — Next's unchanged static chunks moved aside instead of copied again (implemented, not released)

**What:** [same-static-copies](performance/findings/same-static-copies.md): every start re-uploaded next-app's 12.2 MB
`main-app.js`, identical each time, before its first page. A remembered chunk Next deletes is moved into its cache
folder and moved back when the same bytes come.

**Measured:** reopen uploads 12.9 → 0.43 MB; Chromium reopen 2.39 → 2.13 s, WebKit within spread; first opens unchanged.

**Decision:** keep; phone pending.

## 2026-10-09 — Async reads, and NodeFS's tree walked by folder descriptors (implemented, not released)

**What:** [async-reads](performance/findings/async-reads.md): webpack's concurrent `readFile`s are fetched together
instead of one blocking request each. [nodefs-tree-walk](performance/findings/nodefs-tree-walk.md): NodeFS walks a
tree with `fstatat`/`openat` on open folders; next's tree 88 → 48 ms on the Mac (~0.9 s on the 14 Pro before).

**Measured:** desktop only (next-app first open 1.13× Chromium, 1.04× WebKit; reopens within spread). The phone A/B
stalled with the phone locked.

**Decision:** keep, committed; release with the next tag after a phone A/B.

## 2026-10-09 — Fetching ahead what the loader will read, and Sucrase's parse before its import( rewrite (implemented, not released)

**Why:** a first open (empty OPFS store) blocked the runtime's worker on hundreds of synchronous NodeFS requests,
one at a time (next-app: 534, 2.6 s of 5.5 s busy in Chromium), and ran Sucrase's whole transform over big bundles
whose `import(` is only in strings.

**What:** findings [read-ahead](performance/findings/read-ahead.md) and
[dynamic-import-precheck](performance/findings/dynamic-import-precheck.md). The store's file worker fetches, four at a
time, what each module's static requests will read; the warm list goes the same way; Sucrase's parse decides whether
its transform would change anything.

**Measured:** desktop first opens 1.16–1.53× (next-app, nest, express; Chromium and WebKit, 3+3), reopens unchanged;
iPhone 14 Pro in Lab, next-app first open ~4% faster (2+2). The goal of a 2× first open is not reached: on the phone
the requests left are the big unpredicted ones, and a restart's other advantage is SWC and Sucrase results from the
store.

**Decision:** keep, committed; release with the next tag. No RepoGo run yet.

## 2026-10-08 — 0.1.61: node:crypto's asymmetric keys and signatures

**Why:** Firebase Admin (project-r, project-m, project-e sites), `jsonwebtoken`, GitHub Apps and Apple's ES256 tokens sign
with a server's key. The runtime threw `createPrivateKey is not available`.

**What's new:** `packages/node/src/keys.js`, synchronous, as Node's is.
- `KeyObject`, `createPrivateKey`, `createPublicKey`, `createSecretKey`, `createSign` / `createVerify`, and
  `crypto.sign` / `crypto.verify`.
- **Formats:** PEM, DER and JWK; PKCS#8, PKCS#1, SEC1, SPKI, and an X.509 certificate's public key.
- **RSA:** BigInt, PKCS#1 v1.5 and PSS, with CRT.
- **ECDSA and Ed25519:** ECDSA on P-256, P-384, P-521 and secp256k1, and Ed25519, from `@noble/curves` 1.9.7, the
  same author's companion to `@noble/hashes`.
- **Not here yet:** encrypted keys, key generation and RSA encryption, which say so.

**Checked:**
- Against Node's crypto both ways: signatures verify across, and PEM, DER and JWK exports match byte for byte
  (`test/keys.test.mjs`, and 99 checks by hand including RSA-4096).
- A 2048-bit RSA signature takes 3.3 ms in V8, a verify 0.12 ms.
- project-r in desktop Chrome: Firebase Admin initialises with its service account, and `GET /` is 200 in 23.4 s
  (0.49 s on reload).

## 2026-10-08 — 0.1.60: `require('stream')` is Node's legacy Stream

**Problem:** project-e's `sites` app failed in desktop Chrome with `Cannot set property pipesCount of #<ReadableState>
which has only a getter`, in Firestore's gRPC streams.
- The `stream` built-in was readable-stream 4's `browser.js`, which exports `Readable` itself (browserify's
  convention). Node's `require('stream')` is the legacy `Stream`.
- readable-stream 2 and 3 subclass `require('stream')` and call it from their Readable's constructor.
- So their streams got a core Readable's state in place of their own: duplexify's chain was
  `Readable > Readable > Stream`.

**Fix:** the built-in is readable-stream 4's `lib/stream.js`, the same classes in Node's shape.

**Checked:**
- the unit test and every suite, plus the demo's express, hono and nest server tests;
- booking, project-f and project-a still load in Chrome;
- project-e sites gets past the error. It then needs `node:tls` (Firestore over gRPC), and the Chrome tab crashed;
  that's open.

## 2026-10-08 — 0.1.59: Next 14.2 runs on its WebAssembly SWC

**Problem:** with 0.1.58, next14-app (Next 14.2.15) loads its config, then exits with `Failed to load SWC binary`.
Next 14.2 tries WebAssembly first only on a platform it doesn't build for, or in a browser sandbox it recognises. After its native
binding fails here, it gives up; Next 15+ falls back to WebAssembly by itself.

**Fix:** a source rewrite (`nextAtRoot`, matched to 14.2's exact line, Next 16 untouched) has it always try WebAssembly
first. It loads from `next/wasm/@next/swc-wasm-nodejs`, where the installers already put the package; its download
step skips a package already there.

**Checked:** next14-app in desktop WebKit, server 3.6 s, `GET /` 200 in 14 s.

## 2026-10-08 — 0.1.58: ES-module Next configs and Node's default import of CommonJS

Two loader fixes, found by opening this Mac's own projects in RepoGo (`experiments/desktop-apps-on-phone`).

**`"type": "module"` projects whose `next.config.ts` uses `__dirname`** (project-o, project-p). Next's `import()`
of the config fails on `__dirname`, as in Node. Next then compiles it with SWC for CommonJS and runs it with
`requireFromString`.
- The WebAssembly SWC leaves `export default` in place; the native SWC converts it.
- Our `Module#_compile` had no fallback for ES syntax, so this ended in `Unexpected keyword 'export'`.
- Fix: code handed to `_compile` that fails on ES module syntax now runs converted, as CommonJS with `__dirname`, as
  Node 22's `_compile` detects it. Files the loader reads itself keep their own fallback.
- The ES-syntax pattern also gains WebKit's wording, `Unexpected keyword 'export'`; it only had V8's.

**An ES module's default import of CommonJS marked `__esModule`** (next14-app's `next.config.mjs` importing shiki
0.11). Node gives the whole `module.exports`; the converted import took `exports.default`, so the result was
`undefined`. Fix: such exports, from a package without an `"import"` condition, are marked when loaded, and the
converted file's interop helpers answer as Node does.

**Checked:** unit tests, all suites, the WKWebView suite and the demo smoke tests. In desktop WebKit, project-p
now starts (server 3.3 s, `GET /` 200), and next14-app now loads its config. Its next stop is Next 14's SWC on the
desktop install.

## 2026-10-08 — 0.1.57: the NodeFS relay on by default

`message-handler-transport`. At the user's request, the page relay of small NodeFS calls is on for every site. A
site turns it off with `REPOGO_FS_RELAY=0`, and Lab with `run --fs-xhr`. The evidence is unchanged from the
0.1.56 entry below:
- In the shipped build, next-app's cold start in Lab was ~0.25 s faster.
- In two earlier builds it was ~1 s slower, cause not found.
- RepoGo with it on loaded every bench site.

Pinned in RepoGo and deployed to the iPhone Air. No new benchmark ran for this change.

## 2026-10-08 — 0.1.56: NodeFS calls through the page, opt-in (`REPOGO_FS_RELAY=1`)

`message-handler-transport`. A worker's small synchronous NodeFS calls can go through the page instead of XHR:
- `loopback.js` waits on Atomics while `host.js` asks WebRuntime's `nodeFS` reply handler (`NodeFSMessages`),
  which answers what the route would.
- Bulk routes, and anything over 64 KiB, stay on XHR.

Lab next-app on the 14 Pro: the 205 small calls take 451–486 ms against 669–720 ms. The cold start disagreed
between builds:
- **Shipped build:** cold check 12.22–12.40 s against 12.55/12.61 s.
- **Two earlier builds:** ~0.8–1 s slower, from untouched `pack-folder` XHRs, cause not found.

Decision: released off by default, as an opt-in per site.

Pinned in RepoGo and deployed to the 14 Pro. One `repogo-bench` run with the opt-in on for next-app, sveltekit-3 and
nuxt: all three load. On a reopen with filled stores the relay carries few calls (105 for next-app, 2–4 for the
Vite sites), and page times against 0.1.55 were within single-run spread. It stays opt-in. Numbers are in
`benchmarks/LOG.md`.

## 2026-10-08 — Three WebView ideas probed on the 14 Pro: keep `attach`; the memory cap and reply-handler transport go on

`wasm-shared-memory-maximum`, `message-handler-transport`, `webview-inactive-scheduling`. Static Lab probes
(`experiments/webview-probes`), one run each, iPhone 14 Pro, iOS 26.6. Lab gained a `labRead` reply handler and a
scheduling probe. Built on `1e5d7bb`+wt.

**Shared-memory maximum.** A page holds only **3** shared memories with Rolldown's 4 GiB maximum (6 at 1 GiB, 18
at 256 MiB), then `RangeError: Out of memory`. Desktop WebKit holds 15; Chromium isn't limited. Decision:
investigating. Next, count the memories real loads create, then lower the maximum.

**Message-handler transport.** A synchronous read through an Atomics relay and `WKScriptMessageHandlerWithReply`
takes 0.38–0.52 ms against sync XHR's ~2.0 ms up to 4 KiB, and 1.4–1.6 ms against 3.5–3.8 ms at 1 MiB.
- Estimate: ~0.2–0.5 s per load.
- Decision: investigating. Next, a flagged `loopback.js` path and a Lab A/B.

**Inactive scheduling.** A page in no window with `.none` is throttled like `.throttle`: timer ~1.1/s, ~15% of the
attached page's work. The attached 1×1 page runs at full speed. Decision: rejected for iOS 26.6; keep `attach`.
- A first run's `.none` view was really the default policy, because of a Swift Optional mix-up. It was fixed and
  rerun, and both runs are kept.

Nothing was released or deployed. Numbers are in `benchmarks/LOG.md`.

## 2026-10-08 — An open-source WebView runtime's design reviewed: three proposals, no benchmark ran

`wasm-shared-memory-maximum`, `message-handler-transport`, `webview-inactive-scheduling`. We read an open-source
iOS WebView runtime's design against ours at `1e5d7bb`.

**Three ideas, recorded as proposals.**
- **Shared-memory maximum:** cap every shared memory's maximum at 192 MiB, as iOS WebKit can reject a ~2 GiB
  maximum. Rolldown's here is still 4 GiB; 0.1.46 lowered only `initial`.
- **Message-handler transport:** a worker blocks on Atomics while the page relays the call to Swift through
  `WKScriptMessageHandlerWithReply`. Ours is sync XHR to the loopback server.
- **Inactive scheduling:** `inactiveSchedulingPolicy = .none` keeps an unattached page running, where we attach
  ours to a window.

**Notes added to existing findings.** Outbound DNS/TCP through Swift is a compatibility gap, recorded in
`outside-ideas`. An OPFS volume of the same shape as our store changes nothing. JSPI now ships in iOS 27 WebKit, and
the `jspi` rejection stands.

Nothing was built, released or deployed.

## 2026-10-08 — Rust/WASM file store and shared-memory file service: stopped; JS capacity growth to revise

`wasm-file-service` and `memory-append-growth`. Test-only experiment (`experiments/wasm-file-service`, `816fc1b`,
criteria committed before measuring). Five isolated stores were called from one worker: memory.js, memory.js with
geometric capacity on append, a minimal JS store with the Rust algorithm, Rust/WASM direct, and Rust/WASM in a worker
over a shared `WebAssembly.Memory` with Atomics.wait/notify. Correctness passed in both engines first. Chromium/WebKit,
4 rounds. The algorithm took 1 MiB in 256 appends from 7.0 ms to 0.15 ms (Chromium) and 3.7 ms to 0.11 ms (WebKit).
The same algorithm in JS matched or beat Rust in both engines (Chromium up to 33× faster). The service cost ~6–8 µs
per call (a small file's write+stat+read: 24 µs against 0.4–1.9 µs direct). Decision: stop Rust and the service; no
Next.js/SvelteKit integration (gate not met). Revise the growth patch for WebKit's single-append regression
(28 → 38 µs), then count real append traffic before changing memory.js. Nothing released or deployed; no phone runs.
[Full evidence](benchmarks/LOG.md#2026-10-08--rustwasm-file-store-direct-and-as-a-shared-memory-service-against-memoryjs-and-its-capacity-growth-rust-and-the-service-stopped-growth-revise).

## 2026-10-08 — 0.1.53: a dev command's runtime keeps big rewrites across starts (released, on the iPhone 14 Pro)

Finding: [sucrase-rewrite-cache](performance/findings/sucrase-rewrite-cache.md). Observed with 0.1.52's
`REPOGO_MODULE_TIMING` on the 14 Pro: SvelteKit's Vite starts (8.8 s, 10.6 s) spent 5.9–6.1 s rewriting TypeScript's
9 MB `lib/typescript.js` for its `import()` calls, on every start. The loader keeps such rewrites in the OPFS store, but
`runNode`, the runtime a site's dev command runs in, was created without them; only Next's start had them. Decision:
`runNode` passes `transforms`. Released as 0.1.53 (`84962e3`), pinned in RepoGo and deployed to the 14 Pro over Wi-Fi.
On the phone a reopen's Vite is ready in 1.15 s (sveltekit, was 7.6–14.4 s) and 5.2 s (sveltekit-3, was 10.3–12.8 s),
one run each; the first start after a deploy still pays the rewrite once. On the Mac the rewrite on reopen went from
262–449 ms to 0–3 ms. ES module conversion (0.6–0.8 s on the phone's reopen) is still not kept. Numbers in
`benchmarks/LOG.md`.

## 2026-10-08 — 0.1.52: REPOGO_MODULE_TIMING (released, on the iPhone 14 Pro)

Finding: [sucrase-rewrite-cache](performance/findings/sucrase-rewrite-cache.md). SvelteKit's Vite config took 8.5 s
to load on the 14 Pro (Vite's `DEBUG`), 6 s of it with no call to Swift, against about 2 s for the whole start on the
Mac. Decision: a diagnostic, off unless the run's environment sets `REPOGO_MODULE_TIMING`: the loader logs one
`module-timing` line with each new module's read, conversion, compile, own run and resolving, by package and file.
Released as 0.1.52 (`fec961c`) from a clean worktree (the shared checkout held other sessions' unreleased terminal
work); it found TypeScript's rewrite (0.1.53).

## 2026-10-08 — OPFS store reads through File snapshots: rejected

`opfs-file-reads`: could the runtime's thread read the OPFS store from a `getFile()` snapshot (`FileReaderSync`,
no lock) while the file worker keeps the handle and the writes? No. On Chromium, WebKit and the iPhone 14 Pro
(Runtime Lab), every File read path costs ~180–250 µs per read at 4 KiB, against ~10 µs for the production bridge
and ~1.3 µs for a direct SyncAccessHandle, and is slower than the bridge at 1 MiB too. A snapshot also fails after
the file worker appends, and WebKit returns changed bytes after an overwrite. Bridge kept, `DIRECT_STORE` off, no
release. [Full evidence](benchmarks/LOG.md#2026-10-08--opfs-store-reads-through-file-snapshots-filereadersync-blobarraybuffer-filereader-rejected).

## 2026-10-08 — Two copy-cost candidates beyond directory indexing

`websocket-write-copies`: isolated UpgradedSocket source probes reduced 64 KiB corked-write copy time from
8.4–9.0 to 2.7–3.0 µs in Chromium, and 4.4–4.7 to 1.3 µs in WebKit. Keep the candidate in the tracked runner;
real traffic, complete runtime integration and CPU/heap impact remain unmeasured. No production adoption.
`memory-append-growth`: unchanged production memory-file source took 3–6 ms to produce 1 MiB in 256 chunks,
versus 22–67 µs for one write. Investigate real append traffic before changing storage/visibility semantics;
no replacement was tested. [Full evidence](benchmarks/LOG.md#2026-10-08--websocket-copy-and-memory-append-probes).
Neither result establishes app or iPhone speedups; no release/deployment. Restored the empty working-tree
performance index from its committed contents and added the earlier directory and these two findings.

## 2026-10-08 — The terminal moves into the runtime: `session.openTerminal()` (source, not released)

The demo's terminal (just-bash, its runtime commands, its file system and line editor) moved into the runtime's
page, so RepoGo can use the same one later ([plans/terminal.md](plans/terminal.md), reviewed by Codex). The shell runs
in a worker of its own (`terminal.js`) on the session's held files. Its commands are exec processes, so Ctrl+C ends
only theirs. It talks as a PTY does: `repogoTerminalOpen`/`Input`/`Resize`/`Close`, and `terminalOutput` and
`terminalExit`. The SDK has `session.openTerminal()` and `@repogo/runtime/xterm`, and the demo uses them; its copy is
deleted. Decisions: Swift's side is on hold (the user's call), so host.js gained page functions without a
`NodeSiteHosts` side. The demo now runs every runtime project cross-origin isolated, since a terminal needs shared
files. Bundler projects have no terminal: their frames can't load in an isolated page. Desktop only: the demo's
terminal test passes in Chromium and WebKit. In the full demo suite, `outbound` (whose edit no longer matches the
hono example since `ee6f17d`) and `owner-scratch` (its clone step stops) fail with or without isolation.
`preview`'s WebKit timeOrigin check needed a 1 ms tolerance under isolation. `back and forward` failed once with
isolation and once without, then passed. Not run on a phone, not released. No benchmark ran.

## 2026-10-08 — 0.1.51: Astro 7 starts on the iPhone (released, on the iPhone 14 Pro)

Observed on 0.1.50 in RepoGo (iPhone 14 Pro, every example opened once): astro exited 1 before listening, with
WebKit's `Attempted to assign to readonly property` from a worker and `Cannot find native binding`. Three causes, each
reproduced on the Mac (`experiments/fs-store/desktop.mjs`, Chromium 151 and WebKit 26.5): Astro 7 brings Vite 8
without naming it, so `bundlesWithRolldown` gave its run no real threads and Rolldown's thread script set `self` on
the runtime's own thread; the phone's installer skipped Astro's compiler and Markdown WebAssembly builds as wasm32
packages; and once they're kept, a shared `@napi-rs/wasm-runtime` (it takes emnapi as a peer) gave Rolldown 1.2.13
(emnapi 2.0 alpha) Astro's emnapi 1.11. Decision: Astro 7 counts as a Rolldown project; its two builds are stand-ins
in both installers; each stand-in's dependencies nest inside it in NodePackages, as install.js already does. Also
taken from the unreleased tree: Astro's telemetry off and `http2`'s server classes (Astro checks `instanceof` on every
response). Released as 0.1.51 (`940dfaa`) without the terminal work in the tree; RepoGo pinned and deployed to the
14 Pro, where astro reinstalled (2.4 s) and answered `GET /` 200 at 17.7 s. SvelteKit 3 still loads on the Mac with
its stand-in nested. Phone timing in `benchmarks/LOG.md`.

## 2026-10-08 — 0.1.50: a project with sharp no longer reinstalls on every reload (released, not yet on a phone)

Observed in RepoGo (build 46, runtime 0.1.49) on the phone: personal-site's preview showed "Installing packages" without
end. Its first install completed (532 packages, 11.7 s), then a new one started on each reload, every 3–5 s (18 in
82 s), each skipping every package and completing; `next dev` never started. Cause, reproduced on the Mac with a copy
of personal-site: `needsInstall` asks for `@img/sharp-wasm32` beside sharp (since 0.1.41), but the resolver skipped it as a
package for one CPU (it names `cpu: wasm32`), so no install could satisfy it. Decision: the platform filter keeps
every stand-in (`NodeRegistry.wasmBuilds` includes `NodePackages.standIns`). On the Mac one install then adds it (534
packages) and `needsInstall` is false after; a test checks every stand-in survives the filter. Released as 0.1.50
(`c64d947`, Swift only, shipped JS unchanged from 0.1.49); RepoGo pinned to 0.1.50 but not deployed, so the phone
fix is unverified. No benchmark ran.

## 2026-10-08 — Directory index microbench: retain candidate, defer adoption

The [memory directory index](performance/findings/memory-directory-index.md) cuts a 16-child listing in an
8,192-file layer from about 160–173 µs to 2.7–2.8 µs in Chromium/WebKit. Setup and mutation costs were mixed;
an additional direct-unlink variant regressed and was dropped. All Next/SvelteKit desktop load/edit checks
passed, but noisy and partly confounded app timings do not establish an overall gain. Decision: preserve the
index as a patch and keep reproducible benchmarks/tests; restore the default runtime. No CPU/heap/iOS result,
release or deployment. The initial API scan's Dirent outlier disappeared on focused follow-up.

## 2026-10-08 — Performance findings indexed

Migrated the documented optimization findings and architectural alternatives into
[one record per idea](performance/INDEX.md#findings), with adoption status separate from evidence scope,
source links, limitations, revisit conditions and next experiments. Corrected the stale OPFS instruction and
reconciled committed Rust Buffer, SWC cache and FastBuffer work. The old status table below is retained as a
historical snapshot. `AGENTS.md` defines upkeep and makes the RepoGo single-run exception explicit.
No new benchmark, runtime change, release or deployment was performed for this documentation migration.

## 2026-10-07 19:30 — Rolldown starts smaller: 128 MiB of memory, two async threads (0.1.46)

On 0.1.45 SvelteKit 3's web process ended at the same step on the iPad, the 14 Pro and at times the Air (Vite's
dependency bundling, answering the first page), with the other sites stopped. Safari on the Mac recorded the page at
1.98 GB. Rolldown 1.2.12's napi-rs loader makes its shared memory 1 GiB from the start (`initial: 16384` pages) where
its module asks for 62.5 MiB (1001 pages), and runs 4 async threads, each a worker with its own copy of the 11 MB
module. **Decision:** the loader's start is rewritten to 2048 pages (128 MiB; module.js, beside nextAtRoot's rewrites),
`NAPI_RS_ASYNC_WORK_POOL_SIZE` is 2 for runs on Rolldown unless the project sets it, and each real thread logs
`thread-start`. Mac, one run each: SvelteKit 3 cold 16.9 s Chromium / 18.6 s WebKit (13.3 / 17.9 s at 16:48), Nuxt
works. Whether iOS counts an unwritten start against the process is what the 14 Pro test answers.

## 2026-10-07 18:15 — Idle sites stop on a memory warning (0.1.45)

0.1.44 on the Air: large-next-app's reopen came back to 7.4 s (store kept). Opening every port in turn left nine sites
running, each a hidden web view, and SvelteKit 3's ended for memory as it answered its first page; a one-off
`NetworkError` on a sync request to Swift had also ended an earlier start. **Decision:** on a memory warning,
`NodeSiteHosts` stops the sites idle 30 s or more (any idle, on a critical one), longest idle first, keeping the one
asked last and any answering; a stopped site starts again on its next request. A request cut off by the web process
ending says so. A sync request to Swift that fails outright is made once more, unless it's an append (`loopback.js`).
Unit tests (`NodeSiteHostsTests`, `loopback.test.mjs`); the phone test on the iPhone 14 Pro next.

## 2026-10-07 18:00 — The OPFS store keeps a phone's packages across reopens (0.1.44)

On 0.1.43 in RepoGo on the Air, 17 of 18 opens found the runtime's store wiped (`fs-store … reset: true`), so
large-next-app's reopens ran all 693 SWC transforms again and fetched every package file from Swift: 12.9–13.9 s to the
first page against 7.0–8.0 s on 10-06, when stores survived. The store's stamp held `node_modules`' own size and time,
which move with anything made beside the packages (Vite's `.vite`, `.cache`, the install's markers). **Decision:**
stamp it with RepoGo's install record (`node_modules/.repogo-install.json`, which Swift rewrites only when it
installs), and `node_modules` only where there's no record; keep no tool's folder in it (`.vite`'s deps were kept,
and would now go stale) nor `node_modules`' own listing. Unit tests (`store.test.mjs`); the Mac's NodeFS run skipped
(no project installed the phone's way); the phone next.

## 2026-10-07 17:30 — Shared files released to RepoGo (0.1.43)

**Decision:** release `shared-filesystem-shell` as 0.1.43 and pin RepoGo to it, before the terminal's Swift side.
Since 14:45: `repogoExec` fails (`process-crashed`) rather than hangs when a process ends before it runs, waits for
a mount under way, and takes the caller's id (`host.test.mjs`). On the phone, which reads NodeFS routes and mounts
nothing, files aren't shared yet, so `repogoExec` refuses there; what reaches it is the holder's change hub for a
Rolldown run's threads on routes, and real threads for Rolldown runs only. Next: the page holds the routes' files too
(then `exec` works on the phone), and `NodeSiteHosts` gets `exec`.

## 2026-10-07 14:45 — Shared files (plan 004): one holder per session, processes beside the session's own

Branch `shared-filesystem-shell`. The page now holds a session's handed-over files in files-worker.js when the session
asks (`create({ files, sharedFiles: true })`, cross-origin isolated pages only) or the project bundles with Rolldown.
Every client hears the others' writes (port-files.js `changeHub`), and `session.exec` runs processes in workers of
their own on those files, several at once, each ending when it runs out of work. The demo's terminal runs node and npm
in the project's session there, with no copy in or out and no reinstall. An A/B on every example (`bench --ab shared`,
Chromium and WebKit, 2+2) found that the step had given every held-files run real threads, so Nitro's dev worker,
reachable only from the session's thread, hung Nuxt's first page (the 10-06 23:00 lesson, undone). **Decision:** real
threads for Rolldown runs only, as before (Nuxt 8/8 after). Shared files cost Next.js (next-app cold +12% Chromium,
+27–55% WebKit; the rest within the spread), so **they stay opt-in**: on in the demo only on isolated pages, where the
terminal needs them. Next: make the holder's answers cheaper for Next (batching or caching, as cached.js does for
routes). iOS not run.

## 2026-10-07 10:20 — Smaller persistence batches (4 → 1 MiB): not promoted

Branch `experiment/persistence-20261007` (worktree `../runtime-perf-20261007`), snapshot `777b7a4` → experiment
`a5c8e8f`, large-next-app first start and reopen, 2+2 alternating per engine. No convincing reopen gain (Chromium 4.525 →
4.531 s, WebKit 5.977 → 5.811 s, spreads overlapping); Chromium's persistence requests tripled (6 → 18 per start);
WebKit first starts varied with fetch retries. **Decision:** keep 4 MiB; not merged. Next: client-side transport and
first-start package reads, timed without CPU tracing. iOS not run. Copied here from the branch on 2026-10-13.
_LOG "Isolated persistence batch-size A/B", finding `persistence-writes`_

## 2026-10-06 23:00 — Nuxt and SvelteKit 3 on NodeFS: one file view for a run and its threads (0.1.42)

On 0.1.41 on the Air, Nuxt still answered 500: "Cannot find module '/project/.nuxt/dev/index.mjs'" from Nitro's dev
worker, a real thread on NodeFS that didn't see the .nuxt files the session had written (kept in its worker's memory).
Lab desktop (NodeFS, isolated) reproduced it. Giving the thread the session's files got it loading, then hanging:
Nitro's dev server forwards to its worker over HTTP, which only reaches a server on the same thread. **Decision:** on
NodeFS, as with handed-over files, Workers run on the session's thread unless the run bundles with Rolldown; such a
run in an isolated session hands its routes to files-worker.js, which holds the writable layer (memory.js) and makes
the threads, so Rolldown's threads read what SvelteKit writes (its tsconfig) and start while the session is blocked
(without the routes' OPFS store). The 0.1.41 thread maker is gone. Lab desktop, Chromium 151 and WebKit 26.5: Nuxt
renders (7.0 s cold in WebKit), SvelteKit 3 renders with enhanced-img's image from sharp (Vite ready 3.2 s), next-app's
`/api/og` 425 ms / 664 ms. Left: HMR 403/404s and WebKit's cancelled imports on the warm reload, both the harness's.
Demo: 9 Chromium tests for the frameworks and the WebKit suite pass. iOS not run yet.

## 2026-10-06 20:00 — sharp on the iPhone: Next's Open Graph image no longer hangs (0.1.41)

The demo's examples copied to the Air (`bun run ios-examples`, new) and opened in RepoGo (0.1.40): next-app's
`/api/og` never answered, SvelteKit 3 failed before Vite started (sharp: no darwin-arm64 build), Nuxt answered 500.
next-app: `@vercel/og` loads sharp, and with `@img/sharp-wasm32` installed (next-app's lockfile lists it) sharp's
Emscripten thread runs on the session's own thread in Next's runtime (sameThreadWorkers), which sharp blocks waiting
for it; Lab desktop (NodeFS, isolated) reproduced it in Chromium and WebKit, and passed without the package. Real
threads for Next got sharp going, then its SVG renderer (Rust) panicked and aborted the runtime. **Decision:** where
a runtime has no real threads, `@img/sharp-wasm32` fails to load, so `@vercel/og` draws without sharp (Lab desktop
with the package: `/api/og` 506 ms first in Chromium 151, 752 ms in WebKit 26.5); in an isolated session on NodeFS a
worker of its own makes the threads (files-worker.js holding no files), as one this worker made doesn't start while
it's blocked; the installers add `@img/sharp-wasm32` beside sharp, which names it only through a one-CPU package.
**Open:** SvelteKit 3 then fails in Rolldown ("Tsconfig not found") and Nuxt with "Cannot find module
'/project/.nuxt/dev/index.mjs'" from Nitro's thread: on NodeFS a session's writes stay in its worker's memory, which
its threads don't see. Needs one file view for a session and its threads on NodeFS. Demo suite: 47 passed; outbound
and preview (WebKit) flaky under the full run, passing alone; personal-site's private clone fails as before. iOS not rerun.

## 2026-10-06 17:00 — Vite 8 and SvelteKit 3 on the web (0.1.40)

The stock `sv create` template on SvelteKit 3 (Vite 8, Rolldown 1.2.12, `enhanced-img` with sharp) failed in
the demo before Vite started. In turn: Rolldown 1.2.2+ no longer lists its WebAssembly build (the web installer now
adds it, with its dependencies), and refuses one handed over as the native binding (the native one now fails to load,
so its own loader falls back); no shared memory outside an isolated page; then deadlocks, since Rolldown and
Emscripten (sharp) block the session's worker while their threads start and read files. **Decision:** in an
isolated session whose package.json asks for Vite 8 or Rolldown, a files worker (`files-worker.js`) holds the
handed-over files, answers every thread synchronously and makes the threads; every other project runs as before.
Also: threads have no global `postMessage` (sharp's never heard its parent), `process.binding('constants')`, stdio
fds, an ES module's own `module`. The demo reloads a Vite 8 project's page with `?isolated=1` (COOP/COEP). Result:
`/examples/sveltekit-3` renders, hydrates and navigates in Chromium (~20 s, Vite ready 2.3 s) and WebKit (~23 s);
the demo suite passes but the private-repo clone (401). iOS not run. Shipped as 0.1.40 (691c01b); RepoGo pinned
(71e69650).

## 2026-10-06 15:20 — GitHub Next corpus fixed: portfolio and blog run in Chromium and on the 14 Pro

The pinned Nextra portfolio and Contentlayer blog (refused or HTTP 500 at 12:42) now render and pass click-through
checks in Chromium and in Lab on the 14 Pro; shadcn still passes everywhere. Fixed in the runtime: live ESM export
clauses, `export *` precedence and cycles, default re-exports, imported callables without `.call` (Sucrase patch);
command variables, `cross-env` and bare `next`; webpack's relativePath at `/`; WorkerGlobalScope hidden (Shiki);
a simple-git stand-in; esbuild watch mode; `os.cpus()` with one CPU. **Decision:** keep all; the blog's hydration
error is upstream (native Node gives it), listed as known. **Open:** plain WebKit deadlocks when the page and
NodeFS's synchronous XHRs share a host (six connections); `--split-fs-host` passes. Needs a decision on serving
NodeFS from a second host (Swift and runtime together) and a RepoGo test on the phone. Lab's checks now survive a
click that loads a new page. Chrome-only regression pass: no regressions (one demo test fails on a private-repo
clone, 401). Shipped files rebuilt, uncommitted; no tag. Details: `benchmarks/LOG.md`.

## 2026-10-06 — Contentlayer import-shadow compatibility fix

Prioritize real GitHub projects running; keep startup measurements alongside compatibility checks. Fixed Sucrase's
classification of `var` inside `for` loops: rehype-prism-plus previously returned an imported function instead of
its local array. With the concurrent CPU-reporting fix, the pinned Contentlayer blog generates all 13 documents.
Chromium completes homepage/post-navigation checks; its hydration mismatch also reproduces under native Node.
WebKit passes the reduced regression cases and generates the documents, but the full page load times out.
Keep the narrow parser fix, invalidate cached conversions, and retain the full-page WebKit failure as open.
Unit suite and seven browser regression cases pass; rebuilt shipped files, not tagged or deployed to RepoGo.
No speedup claim. Conditions, raw reports and limitations are in `benchmarks/LOG.md`.

## 2026-10-06 13:45 — Installs without a lockfile on the web

`apps/demo/scripts/try-repos.mjs` opened six public repos in the demo (Chromium; WebKit and iOS not run): two Next
apps worked, two failed only for want of a lockfile the web installer could read (none, and yarn.lock). The phone
already resolved versions without one (NodePackages.swift's NodeResolver); `packages/node/src/resolve.js` ports it,
with `semver`, so install.js resolves package.json's ranges from the registry when there's no package-lock.json,
pnpm-lock.yaml or bun.lock. shadcn-ui/next-template now runs (22 s to start, first page 1.5 s); the Contentlayer blog
installs, then fails on `contentlayer/generated`. Still broken: sveltejs/realworld's pnpm-lock.yaml (YAMLParseError),
antfu-collective/vitesse-lite (stuck building). Landed inside 7793950; not yet tagged.

## 2026-10-06 12:42 — GitHub Next compatibility screening

Tested pinned Nextra portfolio, Contentlayer blog and shadcn template on Chromium 151/WebKit 26.5 using the
current dirty runtime. shadcn home/theme checks pass; the others expose command normalization gaps and, after
explicit dev launches, Nextra root-path and ESM export failures. Native Node renders both failing apps.
A tiny ESM export-before-declaration probe confirms the Contentlayer loader mismatch without a cycle.
Prioritize live export semantics, then dev-command normalization and root-mounted resolver diagnosis.
Repaired the desktop lab's stale host API usage and added engine selection; no runtime fix shipped.
Details, revisions, raw results and qualifications: `benchmarks/LOG.md`, “First GitHub Next.js compatibility corpus”.
iOS remains untested in this screening.

## Where things stand

**Historical snapshot, no longer maintained.** Use [performance/INDEX.md](performance/INDEX.md) for current
performance conclusions and verify source/release state for other features. This table includes obsolete
“uncommitted” and “not built” claims: Rust Buffer shipped in 0.1.35, SWC transform caching in 0.1.37, and Nuxt
and shared-files work have later release entries. Preserve these rows as history, not implementation instructions.

| Work | Best result | Status | Why |
|---|---|---|---|
| Next.js in the browser (`next dev` in a worker over NodeFS) | Demo startup 62 s -> ~4 s, first page 77 s -> ~6 s | Shipped in 0.1.2 | The base everything else measures |
| File sources (`files` in memory or a NodeFS URL) | Next from handed-over files in 3.4 s + 4.1 s to the first page | Shipped in 0.1.2 | Editors/web pass files; RepoGo reads lazily from Swift so WKWebView's heap stays small |
| Response bodies as bytes, not base64 (browser) | First page 3.98 -> 3.34 s (desktop Chrome) | Shipped in 0.1.2; the phone's Swift bridge still carries base64 | `evaluateJavaScript` only passes strings |
| SDK sessions (`@repogo/runtime`) | Demo's Next example runs on it | Shipped in 0.1.2, not published | Public API in TypeScript, runtime stays JS |
| SDK plan 002 (one page API, `session.fs`, `bootstrap()`, `preview`) | 23 SDK + 106 runtime tests, demo Playwright passes in Chromium and WebKit | Built on the web, uncommitted, in no tag | Needs `preview.restart()`, a tag, the RepoGo pin and an iPhone check |
| General `spawn` and `repogoSpawn` | Express 0.7 s, Hono 0.2 s to listening | Shipped in 0.1.2 / 0.1.3 | Any dev script serves a site |
| Browser installer (from lockfile) | next-app (11,025 files) 2.2 s under Node | Shipped in 0.1.2 | No resolver: a lockfile is required, install scripts don't run |
| Real Vite 7 vs the bundler | Bundler 0.71 s cold vs Vite 3.5 s; Vite edit 84 ms vs 188 ms | Bundler stays the default; real Vite opt-in | Vite must run every example, start near the bundler and work on the iPhone first |
| Vite 8 / Rolldown (worker_threads, WASI, Stats, flags, cache) | Rolldown threads run on WebKit | Shipped in 0.1.8-0.1.16 | Needed cross-origin isolation (0.1.7); Nuxt was not retested after |
| Nuxt 4.4 (`nuxt dev` with Nitro, on Vite 7) | First page 10.9 s Chromium, 15.3 s WebKit after installing 584 packages (~20 cached); hydrates, API answers | Built, uncommitted, in no tag; iPhone not tried | Needed same-thread Workers, sockets and local `http.request` in the runtime, oxc as WebAssembly |
| webpack cache in memory | Edits 117-156 ms vs 802 ms (filesystem cache) | Shipped in 0.1.2 | The filesystem cache slowed the first compile ~1 s |
| WebSocket upgrades / next-ws | Vite HMR on the phone; next-ws echo ~3 ms on the Air | Shipped in 0.1.13 / 0.1.24 | — |
| Streamed responses | Chunks 0.5 s apart on the Air (after a RepoGo fetch-wrapper fix) | Shipped in 0.1.22 / 0.1.23 | Next's CSS still waits behind a streaming page (one request at a time) |
| Whole node_modules tree in one call | 14 Pro cold 20.34 -> 18.33 s | Dropped (not shipped) | A 200k-entry monorepo would wait ~15 s up front |
| `.next` misses answered in the worker | RepoGo 14 Pro: failed checks 788 -> 50, first page 7.0 -> 6.0 s | Shipped in 0.1.20 | — |
| Port listening before the runtime page loads | Runtime page 3.23 -> 0.08 s; first page ~14 -> ~10 s | Shipped in 0.1.21 | — |
| Warm batch (last run's packages in one call) | No clean A/B; skips store answers since 0.1.32 (store reads 256 -> 184 ms) | Shipped in 0.1.25 | Fewer WebKit-Swift trips |
| OPFS store (file worker + SAB/Atomics) | Air lab restart 23.8 -> 14.0 s; RepoGo reopen 16.4 -> 10.4 s | Shipped in 0.1.27-0.1.29 (opens at mount, 256 MB cap) | Sync reads 40-100× cheaper than sync XHR to Swift |
| Direct OPFS reads (`DIRECT_STORE`) | Isolated 4 KiB reads 6.6-10.6×; in apps store reads 10-30 ms faster | Flag off (0.1.34) | Restarts no faster, first starts 1-2 s slower; retry with writes on a worker |
| UTF-8 via TextEncoder/TextDecoder | Air cold 20.5 -> 17.6 s, restart 13.2 -> 10.0 s | Shipped in 0.1.30 | Found by CPU profile (~1.9 s per start) |
| Review Round 1 (resolution, readdir, pack LRU, warm save) | resolve 5.7-6.1×, readdir 3.0-3.8×; Mac reopen 7.18 -> 6.70 s | Shipped in 0.1.31 | Eager-compile wrapper reverted; Accept-Encoding drop reverted |
| Review Rounds 2-3 (stat passthrough, lazy dates/stacks, kept Sucrase rewrites, objects between layers, batched disk copies) | Mac reopen 6.50 -> 5.43 s; rewrites 128 -> 3 ms | Shipped in 0.1.32 | Deferred async disk copies reverted (page slower) |
| Engine base64/hex, assert fix, MD5/SHA-1, native zlib streams | base64 ~60×; deepStrictEqual 33×/4×; gunzip stream 4.7-6× | Shipped in 0.1.32 | fflate dropped (slower in WebKit); hand-rolled SHA-256 dropped (no faster) |
| Buffer hand-roll (equals, copy, subarray/slice, UTF-8) | equals 7.1-7.7× / 4.7× | Shipped in 0.1.33 | ASCII-only loops and a fast-properties trick dropped |
| Rust zlib (zlib-rs) | gzip 2-3×, gunzip ~3×; no freeze in a whole app | Flag on (0.1.34) | Background-loaded, pako until ready |
| Rust SHA-256 | 1.3-2× per hash | Flag off (0.1.34) | Loading it froze the WebKit/Safari worker ~12 s; cause open |
| Rust Buffer (isAscii/isUtf8) | 64 KB isUtf8 5-10×; isAscii 55-72× (JS word scan ~40×) | Experiment; `RUST_BUFFER = true` in the working tree, uncommitted, in no tag | Milliseconds per page load |
| Rust/Wasm package filesystem | JS faster in every workload | Dropped | — |
| SWC worker count (1/2/4) | 14 Pro: 2 fastest; desktop: 4 fastest | Experiment only; production pool stays 4 | Next step a real Next A/B at 2 vs 4 on the phone |
| SWC as Wasm threads | Slower: 62 vs 35 ms (Chromium), 85 vs 33 ms (WebKit), 88 vs 81 ms (14 Pro) | Dropped (branch `experiment/wasm-threads-swc`) | ~4× the memory too |
| Native SWC (C ABI from Swift) | Wasm ÷ native 0.63-1.34× | Experiment only | +37 MiB, mixed speed |
| Blocking worker IPC for SWC | SAB wait 1.7-4.3× faster than copy (14 Pro) | Experiment only | A blocking wait would serialize compiles |
| Next HMR (desktop and RepoGo) | Edit in place, state kept: Chromium 2.9 s, WebKit 3.9 s; Air hero update without reload | Shipped (plumbing 0.1.29, hydration catch-up 0.1.30; RepoGo `LocalSites`) | — |
| Memory and termination logging | — | Shipped in 0.1.26 | An project-m crash under WebContent's memory limit |
| Micro-benchmarks and `bench:apis` | 78 API cases on Node, Chromium, WebKit, 14 Pro | Kept (e2f3594) | The routine loop instead of whole-app phone runs |
| Next compile cache / lighter source maps | Estimated reopen 6.5 -> 2-3 s | Proposed, not built | Compile is now the largest cost |
| Rejected approaches | TypeScript rewrite; emulated Linux / other JS engines; JSPI; service workers in RepoGo; FlatBuffers; SQLite file store; extended-memory entitlement | Dropped | Reasons in the timeline |

## Releases

| tag | date time | commit | what it shipped (one line) |
|---|---|---|---|
| 0.1.0 | 2026-10-03 22:14 | db595a3 | The Node runtime, bundler and Swift moved from RepoGo; WebRuntime's public API, RuntimeFolders, README |
| 0.1.1 | 2026-10-04 08:00 | b899cfc | Demo site building Vite examples with the shipped bundler; cleanup (lab is apps/lab, ReadableStream experiment to experiments/) |
| 0.1.2 | 2026-10-04 20:58 | 41d32b1 | Next in the browser over NodeFS, file/fs sources, binary serve, the SDK sessions, Node scripts (Express/Hono), browser npm install, real Vite 7 (React Router, TanStack), Tailwind via lightningcss-wasm, memory-only webpack cache, src/test layout |
| 0.1.3 | 2026-10-04 21:28 | dd2606a | `repogoSpawn`: the worker resolves a command line (`npm run dev`) with the SDK's rules; any dev script serves a site |
| 0.1.4 | 2026-10-04 21:42 | 56505cc | A project without Next counts as installed once its record matches (no reinstall per request) |
| 0.1.5 | 2026-10-04 21:50 | 1dfe342 | Phone installer adds esbuild's and Rollup's WebAssembly builds, as the browser's does |
| 0.1.6 | 2026-10-04 22:19 | 1d05e20 | Top-level await on WebKit/iPhone, Svelte 5 example, Node source in .repos |
| 0.1.7 | 2026-10-04 22:27 | 4734fa4 | Uncaught errors end a Node script with 1; the phone's runtime page is cross-origin isolated (COOP/COEP) |
| 0.1.8 | 2026-10-04 22:34 | 5a8d8d9 | Real worker_threads, node:wasi and Rolldown's WebAssembly, for Vite 8 |
| 0.1.9 | 2026-10-04 22:36 | 1281cba | A thread's `self` is writable (Rolldown threads on WebKit) |
| 0.1.10 | 2026-10-04 22:39 | 7e6cf84 | Full Stats, BigIntStats and an inode per path |
| 0.1.11 | 2026-10-04 22:42 | 53d1805 | Error stacks in V8's form on WebKit |
| 0.1.12 | 2026-10-04 22:44 | 36af04d | Numeric O_ open flags as Node's; WASI's Linux flags translated |
| 0.1.13 | 2026-10-04 22:52 | 38db5bf | Server WebSocket upgrades relayed by the app (Vite HMR on the phone) |
| 0.1.14 | 2026-10-04 23:00 | 446579e | import() in a new Function body resolves packages; upgraded socket frames kept whole |
| 0.1.15 | 2026-10-04 23:05 | a672bd3 | That import() resolves with import()'s conditions |
| 0.1.16 | 2026-10-04 23:13 | 93d38ff | Vite's cache (node_modules/.vite) kept on disk only, shared by every thread |
| 0.1.17 | 2026-10-04 23:22 | 589a905 | SiteFiles.swift and NodeSiteHosts.swift moved from RepoGo into WebRuntime |
| 0.1.18 | 2026-10-04 23:24 | 8b7e5ed | NodeSiteLog's closures run on the main actor |
| 0.1.19 | 2026-10-04 23:32 | 1df6e6c | esbuild's fs answers after Go's call returns (iPhone crash); a child's idle wait is 3 s |
| 0.1.20 | 2026-10-05 00:22 | 3fb9e41 | `.next` paths the snapshot lacks fail in the worker, not on a round trip to Swift |
| 0.1.21 | 2026-10-05 00:36 | 029cf69 | NodeSiteHosts waits for the site's port (`listen` hook) before loading the runtime's page (3.2 -> 0.08 s) |
| 0.1.22 | 2026-10-05 01:45 | 60e9aef | Streamed HTTP responses through browser and Swift hosts; benchmark log and `bun run bench`; lab OPFS support; SvelteKit; COEP require-corp; demo redesign |
| 0.1.23 | 2026-10-05 02:23 | a6e00c8 | A framed page posts `repogo-content-ready` when its streamed shell arrives |
| 0.1.24 | 2026-10-05 02:50 | 56af44d | next-ws routes answer WebSockets on the phone; only Next's own sockets answered by the app |
| 0.1.25 | 2026-10-05 03:08 | 2277284 | Warm batch: a run asks for the packages its last run fetched in one NodeFS `batch` |
| 0.1.26 | 2026-10-05 08:39 | 5bf6a00 | Memory warnings and ended web processes logged with footprint; lab-run skill |
| 0.1.27 | 2026-10-05 11:33 | db5b508 | OPFS store: installed packages' NodeFS answers kept in OPFS (file worker + SAB/Atomics); NestJS example |
| 0.1.28 | 2026-10-05 11:50 | e492304 | The OPFS store opens at mount, so RepoGo's first reads and the warm batch use it |
| 0.1.29 | 2026-10-05 13:31 | 528e633 | Store capped at 256 MB, stop closes it first; Next HMR plumbing (worker/host/session/sw); lab thermal wait and cleanup |
| 0.1.30 | 2026-10-05 14:28 | df953a3 | UTF-8 through TextEncoder/TextDecoder, no Error for a non-throwing stat miss; resolved-path memo; HMR catch-up during hydration |
| 0.1.31 | 2026-10-05 15:26 | 44b8c4a | Round 1 of the review (resolution, readdir, lookups, pack LRU, warm save); Accept-Encoding kept; micro-benchmarks on the iPhone |
| 0.1.32 | 2026-10-05 16:22 | fd00bc0 | Rounds 2-3 (stat passthrough, lazy dates/stacks, kept Sucrase rewrites, objects between layers, batched disk copies) and native base64/hex, assert fix, MD5/SHA-1, native zlib streams |
| 0.1.33 | 2026-10-05 17:46 | 29aa275 | Buffer equals/copy/subarray/slice and UTF-8 toString/from without the port's overhead; `bench:apis` workbench; plan 002 |
| 0.1.34 | 2026-10-05 19:13 | 49566d8 | Rust zlib (zlib-rs) on; Rust SHA-256 and direct OPFS reads built behind flags, off |

## Timeline

### 2026-10-03

- **22:13** · native SWC · **Tried:** Next 16.3.8's Rust `next-custom-transforms` called from Swift through a C ABI (NextSWC) vs the published `@next/swc-wasm-nodejs` in Node, macOS, 30 warm transforms per fixture · **Result:** mixed, Wasm ÷ native 0.63-1.34× (large TSX 6.310 vs 5.315 ms); all 11 cases match Wasm output; +37.31 MiB in a linked iOS ARM64 probe · **Decision:** kept standalone and CI-tested, linked into nothing; the iPhone keeps SWC's WebAssembly (`swc-pool.js`) · _experiments/next-swc, 98ae650_
- **22:14** · WebRuntime · **Tried:** moved the runtime, the bundler and their Swift out of RepoGo into this repo; public API for apps, RuntimeFolders · **Result:** the iPhone app links the package · **Decision:** released · _98ae650, db595a3, tag 0.1.0_
- **22:34** · demo / bundler · **Tried:** a Next.js demo site that builds Vite examples in the browser with the shipped bundler, each on its own origin · **Result:** Playwright covers rendering, clicks, Tailwind, Vue, Svelte, origin isolation · **Decision:** replaces the HTML lab · _08dfca5 (0.1.1)_

### 2026-10-04

- **08:00** · cleanup / WebKit streams · **Tried:** cleanup (lab becomes `apps/lab`); a ReadableStream async-iterator fallback for older WebKit moved from RepoGo · **Result:** node tests only, no benchmark · **Decision:** kept in `experiments/readable-stream`, not imported by the runtime · _b899cfc, tag 0.1.1_
- **08:47** · Next in the browser · **Tried:** `next dev` in a Web Worker on the shipped runtime, a service worker handing it the frame's requests, file routes proxied to `nodefs-serve` (the phone's Swift NodeFS); a postinstall link puts SWC's wasm in `next/wasm/` · **Result:** startup 62 s -> **~4 s**, first page 77 s -> ~6 s · **Decision:** shipped as the demo's `examples/next-app`, Playwright covers hydration · _674bf5a (0.1.2)_
- **11:29** · language · **Tried:** asked whether to rewrite the runtime in TypeScript · **Result:** ~5k lines of JS that mostly shim Node's loose arguments, where TS adds noise and catches little · **Decision:** runtime stays JS; TypeScript only for the public session API
- **14:19** · SDK / NodeFS · **Tried:** should the runtime frame be handed its files or fetch them? · **Result:** one session API, two backends: `create({ files })` in memory for editors/web; `create({ fs: { url } })` lazy from NodeFS for RepoGo (files on disk, Swift has the package caches, pushing a project would bloat WKWebView's heap); dependencies never pushed · **Decision:** approved; written into plan 001; RepoGo's path unchanged
- **14:45** · SDK · **Tried:** `packages/runtime` (`@repogo/runtime`, private) with the public types, plus an in-memory backend (`files.js`) · **Result:** tests pass; shipped runtime unchanged · **Decision:** don't publish yet; focus on getting the repo right · _e3af444_
- **15:08** · file sources · **Tried:** the demo's Next example from handed-over files (`cached.js` root `/node_modules`, proxy refuses other NodeFS paths, worker `write`/`remove`); explicit NodeFS URL for project and dependencies · **Result:** Next started in 3.4 s, first page 4.1 s later; all 763 file requests went to the configured URL · **Decision:** shipped; no URL defaults to same-origin `/__repogo/node/fs/`, so RepoGo's calls are unchanged · _e3af444 (0.1.2)_
- **15:15** · request transport · **Tried:** response bodies as bytes over a MessagePort vs base64 strings, 4 runs each, desktop Chrome; looked at whether COOP/COEP + SAB would help · **Result:** median first page **3.34 s vs 3.98 s** (−16%), encoding 0 vs 209 ms; nothing used SAB yet, so isolation alone would change nothing · **Decision:** bytes for the browser (`repogoServe(…, { binary: true })`); SAB deferred · _e3af444 (0.1.2)_
- **15:30** · http · **Tried:** Express 5 and Hono examples on the runtime from a Node harness · **Result:** both load in ~0.3 s; Express POSTs returned 400 because a browser `Request` drops `content-length` · **Decision:** `IncomingMessage` adds `content-length` when there's a body
- **15:58** · SDK sessions · **Tried:** `boot().create()` frames a hidden `session.html` over a port (mount, spawn, server-ready, writeFile, dispose); generic `sw.js`; `host.html`'s script moved to `host.js` · **Result:** the demo's Next example runs end to end; `spawn` only knew `next dev` at first · **Decision:** demo's own shell and service worker removed; RepoGo's host calls unchanged · _56d3d71 (0.1.2)_
- **16:17** · demo editing · **Tried:** editable example files, saves to the session (`writeFile`) or the bundler, never disk · **Result:** 13 demo tests pass; Next shows edits, Vite keeps them across Reload · **Decision:** shipped · _5a8e3b4 (0.1.2)_
- **16:19** · Next startup breakdown · **Tried:** where the ~5.3 s desktop Next start goes · **Result:** `next.prepare()` 2.0-2.3 s, first compile 3.3-4.0 s; blocking package reads 1.4-1.7 s (295 requests, 111 MB); 22,567 fs calls; SWC parallelism 0.9-1.0 over 382 compiles · **Decision:** SWC parallelism, fs call count and package bytes named as next bottlenecks
- **16:20** · git · **Tried:** wasm-git (libgit2 + IDBFS) vs isomorphic-git + LightningFS · **Result:** isomorphic-git with IndexedDB chosen; shallow clones ~0.8 s; later a Commit button (diff stats matched `git diff --numstat` on 300/300 edits) · **Decision:** `packages/git` (`@repogo/git`) with a read-only CORS proxy; push deferred (the proxy can't push) · _75b6ce2 (0.1.2)_
- **16:29** · Tailwind 4 · **Tried:** `lightningcss-wasm` instead of the native compiler, a JS scanner instead of oxide · **Result:** works with no runtime changes, rescans after edits; first page ~0.7 s slower in one unmeasured run · **Decision:** shipped · _51e425c (0.1.2)_
- **16:43** · process model · **Tried:** sessions run any Node script (`{ kind: 'node' }`), `server-ready` on first `listen()`, exit codes pass through; Next keeps its own start path · **Result:** Express 0.7 s, Hono 0.2 s; preview iframe needed `allow-forms` · **Decision:** shipped · _dad4207 (0.1.2)_
- **16:48** · installer · **Tried:** npm/pnpm/yarn/bun install in the browser from the lockfile, integrity-checked, Cache Storage, OS/CPU-specific packages skipped, no install scripts · **Result:** under Node with the real registry: Hono 0.4 s, Express (68 packages) 0.6 s, next-app (11,025 files, 323 MB) 2.2 s · **Decision:** shipped; no resolver, so a lockfile is required; a dependency with an install script exits 1 · _5f30fc2 (0.1.2)_
- **16:59** · bundler timing / real Vite · **Tried:** bundler build times; real Vite 7.3.6 on the runtime, fixing each wall (TLA in ESM, no `__filename` in ESM, `import.meta` parsed, Rollup/esbuild wasm builds, `rename`, project at `/project`) · **Result:** react-counter medians of 3: first build 526 ms cold, 364 ms cached, rebuild 188 ms · **Decision:** loader fixes shipped; installer adds `esbuild-wasm` and `@rollup/wasm-node` · _7907804, 2713ef1 (0.1.2)_
- **17:35** · real Vite vs bundler · **Tried:** react-counter, desktop Chrome, medians of 3 · **Result:** cold bundler 0.71 s vs Vite 3.5 s (install 1.8 s); warm 0.44 vs 1.86 s; after an edit Vite wins (84 ms reloaded vs 188 ms rebuild) · **Decision:** the bundler stays the default; real Vite only on `/bench/vite/<name>`; to switch, Vite must run every example, start warm near the bundler and work on the iPhone · _2713ef1 (0.1.2)_
- **18:11** · installer · **Tried:** `file:vendor/*.tgz` dependencies in all three lockfile formats; skip `inBundle` entries · **Result:** large-next-app's lockfile installs 377 packages (78 other-platform skipped) · **Decision:** shipped; a pnpm `file:` folder fails with advice to `npm pack`
- **18:29** · React Router / TanStack · **Tried:** the latest starters on real Vite · **Result:** they ship Vite 8, whose Rolldown wasm needs shared memory (isolation); on Vite 7 both run after `util.parseArgs`, `stripVTControlCharacters`, child processes and a Sucrase fix for Prettier: React Router 5.6 s, TanStack 5.2 s to first page, edits 0.1-0.16 s · **Decision:** examples pin Vite 7, TanStack devtools removed, Sucrase's ES transforms off; Vite 8 deferred to isolation · _ed02a1b (0.1.2)_
- **18:37** · deployed demo · **Tried:** the demo on Vercel (runtime.jhak.im, wildcard per-example origins); considered shipping the examples' `node_modules` (408 MB, ~100 MB Mac-only binaries) · **Result:** bundler examples, React Router and TanStack work live; Express, Hono and next-app fail (no `nodefs-serve` on Vercel) · **Decision:** the deployed samples install in the browser; the disk shortcut stays only under `next dev`; `experiments/` ignored in uploads (first upload was 3.1 GB) · _9fc1de5, ba82d00 (0.1.2)_
- **19:02** · demo UI · **Tried:** OG route and Zustand in the Next sample; `allow-popups` tried and removed; 50/50 draggable split on desktop, pager on phones; CodeMirror instead of the `@pierre/diffs` editor; a location reporter in every page `sw.js` serves · **Result:** 22 Playwright tests pass; back/forward/title/address tracked in Chromium · **Decision:** kept; links open in the frame; `@pierre/diffs` only for the Changes view · _0c51107, 440dda2, ca8d6ee_
- **19:03** · RepoGo · **Tried:** checked which speedups reached RepoGo · **Result:** RepoGo was pinned to 0.1.1 (12 commits behind); the phone still used base64 bodies because `evaluateJavaScript` only passes strings · **Decision:** tag and bump, raw bytes on the phone and known bottlenecks added to RepoGo's TODO
- **19:37** · webpack cache / SWC pool · **Tried:** next-app, headless Chromium, 3 interleaved rounds: SWC pool off/2/8 vs 4, webpack cache memory/off/filesystem · **Result:** no pool: hydrated 10.9 s vs 8.6 s; 2 and 8 workers no better than 4; filesystem cache 8.4 s to hydrated cold vs 7.2 s memory, first edit 802 ms vs 117-156 ms · **Decision:** webpack `cache: { type: 'memory' }` (not `off`, which would rebuild everything in big apps); SWC pool stays at 4 · _ca8d6ee (0.1.2)_
- **20:34** · code layout · **Tried:** modules into `src/`, tests into `test/`, `builtins.js` split, package renamed `@repogo/node`, 11 internals un-exported · **Result:** 93/93 tests; an Express regression bisected to the split/un-exports and fixed · **Decision:** committed; work on `main` from then on · _41d32b1, tag 0.1.2_
- **20:35** · Nuxt · **Tried:** a stock Nuxt 4.5.2 starter · **Result:** install works (585 packages, ~15 s cold); `nuxt dev` fails on Rolldown, and Nuxt needs Vite ^8.2 · **Decision:** not supported until the Vite 8 work (not retested after 0.1.8)
- **20:37** · service workers in RepoGo · **Tried:** can RepoGo's WKWebView use service workers? · **Result:** only with App-Bound Domains (max 10), which turns off script injection elsewhere; the app path doesn't need them (Swift drives `host.js`) · **Decision:** don't rely on service workers in the app
- **20:50** · terminal / built-ins · **Tried:** what a real terminal (`npm i`) would need · **Result:** gaps: a resolver for lockfile-less installs, a shell, stdin/TTY; only `path` and `querystring` are Node's own code · **Decision:** recorded as roadmap; nothing built
- **21:09** · Node source · **Tried:** Node v22.19.0's source cloned to `.repos/node`; considered compiling Node to Wasm · **Result:** rejected: V8 can't JIT in Wasm and libuv would need a kernel; pure C libraries (zlib etc.) judged worth compiling · **Decision:** Node's tests as a future compatibility scoreboard · _74c35e2 (0.1.6)_
- **21:28** · phone process model · **Tried:** `repogoSpawn`: the worker resolves `npm run dev` with the SDK's rules · **Result:** SDK, node and Swift tests pass · **Decision:** shipped · _dd2606a (0.1.3)_
- **21:42** · phone install · **Tried:** non-Next projects count as installed once their record matches · **Result:** Hono/Express had reinstalled on every request · **Decision:** fixed · _56505cc (0.1.4)_
- **21:44** · Svelte 5 · **Tried:** a `svelte-5` example (runes, snippets) · **Result:** bundler needed `.svelte.ts` via `compileModule` and `lang="ts"` kept; runs on the bundler and real Vite · **Decision:** shipped · _79b5800 (0.1.6)_
- **21:50** · phone installer · **Tried:** add esbuild-wasm and @rollup/wasm-node, one list with the browser's · **Result:** Vite on the phone had exited "Cannot find module @rollup/rollup-darwin-arm64" · **Decision:** fixed · _1dfe342 (0.1.5)_
- **22:19** · WebKit TLA · **Tried:** async wrapper for any awaiting ES module that won't parse, not only V8's wording · **Result:** Vite 8's bin had failed on WebKit · **Decision:** shipped · _1d05e20 (0.1.6)_
- **22:27** · errors / isolation · **Tried:** uncaught error/rejection ends a node run with 1; WebRuntime serves runtime files with COOP/COEP · **Result:** Vite 8 had hung on "Starting" · **Decision:** shipped · _4734fa4 (0.1.7)_
- **22:34** · Vite 8 / Rolldown · **Tried:** real `worker_threads` (nested workers), `node:wasi`, Rolldown's wasm32-wasi binding, then each failure in turn: writable `self` in threads, full Stats/BigIntStats/inodes, V8-form stacks on WebKit, numeric O_ flags and WASI's Linux flags · **Result:** fixed "assign to readonly property", ToBigInt failures, reasonless "failed to load config", read-only opens emptying files · **Decision:** shipped one tag per fix · _5a8d8d9, 1281cba, 7e6cf84, 53d1805, 36af04d (0.1.8-0.1.12)_
- **22:42** · OPFS idea · **Tried:** the pitch for OPFS + SyncAccessHandle + SAB/Atomics, against the fs path (sync XHR to Swift, tree snapshot + packs in `cached.js`, writes in memory) · **Result:** most per-call fs work is already answered from memory; OPFS could help warm starts, evicted packs and `.next/cache` writes · **Decision:** don't move the per-call path to OPFS; measure OPFS for sync reads and pack caching first
- **22:52** · WebSockets · **Tried:** server `upgrade` sockets relayed by the app (NodeSiteSockets) · **Result:** Vite HMR messages had never arrived on the phone · **Decision:** shipped · _38db5bf (0.1.13)_
- **22:53** · architecture · **Tried:** emulated Linux in Wasm (container2wasm, CheerpX, v86) or other JS engines on iOS (JSContext, nodejs-mobile) instead of WKWebView · **Result:** estimated 5-100× slower; no JIT outside WKWebView on iOS · **Decision:** keep JS in WKWebView, Wasm for compilers, Swift for files; speed work goes into fewer, bigger fetches
- **22:57** · desktop benchmark · **Tried:** first `bun run bench --browser all` (install, dev, first page, edit; cold and warm), dated JSON with commit and browser versions · **Result:** next-app Chromium 7.1/5.8 s cold/warm, WebKit 10.1/9.3 s; tanstack 5.1/2.8, 5.9/7.6; react-router 4.6/2.3, 4.7/4.1; others 2.5-3.2 s cold; express/hono ~1 s; both Svelte apps fail in WebKit (esbuild wasm crash); WebKit warm gets nothing from the package cache · **Decision:** baseline; kept as the repo's desktop benchmark · _LOG "2026-10-04 Every demo app" (a672bd3+wt), 83833a2_
- **23:00** · new Function import() · **Tried:** import() in short `new Function` bodies resolved by the runtime, then with import()'s conditions · **Result:** Preact's preset had failed on WebKit · **Decision:** shipped · _446579e (0.1.14), a672bd3 (0.1.15)_
- **23:07** · demo engine · **Tried:** `NEXT_PUBLIC_DEMO_ENGINE=node` runs the Vite examples on real Vite on the runtime · **Result:** react-counter, vue, svelte load; edits reach the app · **Decision:** committed, off by default · _95ce473_
- **23:09** · iPhone baseline · **Tried:** Lab on the 14 Pro, `next-phone-test-app` (Next 16.3.8); staging fixed to copy the SDK sources · **Result:** cold **20.6 s**, warm 0.67 s; 1,149 sync Swift calls (11.4 s); SWC 2.2 s of work vs 45.7 s summed round trips · **Decision:** the phone cold-start baseline · _LOG "2026-10-04 Next.js cold start"_
- **23:13** · Vite 8 cache · **Tried:** `node_modules/.vite` as one shared on-disk folder · **Result:** pre-bundled deps written by threads had been invisible (504 on every load) · **Decision:** shipped · _93d38ff (0.1.16)_
- **23:22** · repo boundary · **Tried:** `SiteFiles.swift` and `NodeSiteHosts.swift` moved from RepoGo; AGENTS.md rules for the two repos; main-actor logging fix · **Result:** Swift tests pass · **Decision:** shipped · _589a905 (0.1.17), 8b7e5ed (0.1.18)_
- **23:30** · whole node_modules tree in one call · **Tried:** `cached.js` fetches all of node_modules' metadata in one `tree` call (vs 347), 14 Pro Lab, 2+2 · **Result:** cold 20.34 -> 18.33 s (**−2.0 s**), round trips 1,149 -> 780, first-page compile 10.2 -> 8.3 s; the walk costs ~2 s for 23,500 entries so server ready didn't move · **Decision:** not shipped: a 200k-entry monorepo would wait ~15 s up front; options listed (cheap Swift walk, size-based choice, async prefetch) · _LOG Experiment 1 (≈8b7e5ed+wt, time approximate)_
- **23:32** · esbuild on iPhone · **Tried:** goFS answers in a microtask after Go's call returns; child idle wait 300 ms -> 3 s · **Result:** esbuild had crashed with a corrupt Go stack; React Router's relaunched Vite had been ended early · **Decision:** shipped · _1df6e6c (0.1.19)_
- **23:38** · OPFS transport, first attempt · **Tried:** fs-transport harness in Chromium and WebKit; Lab given a persistent data store per run, COOP/COEP on runtime files and a `static` case kind · **Result:** WebKit refuses OPFS in ephemeral profiles; the first phone run hung because storage cleanup ran before the timeout started · **Decision:** harness runs persistent and ephemeral; cleanup moved to the background; finish on the phone · _LOG Experiment 2, 83833a2_

### 2026-10-05

- **00:10** · OPFS vs sync XHR (14 Pro) · **Tried:** one read from a worker five ways (memory, sync XHR to NodeFS, OPFS handle open, OPFS open+read+close, SAB + `Atomics.wait` to a file worker on OPFS), 2 runs · **Result:** XHR 2.00 ms (4 KB) / 3.56 ms (1 MB) vs Atomics -> OPFS **<0.02 / 0.08 ms (40-100×)**; Mac WebKit 0.64/1.12 vs 0.02/0.06 ms; sync handles must be closed or reloads stall; OPFS needs persistent storage and an isolated page · **Decision:** next step an OPFS cache in `cached.js`; Lab changes kept · _LOG "OPFS + SharedArrayBuffer/Atomics on the iPhone", experiments/fs-transport, 83833a2_
- **00:22** · `.next` misses · **Tried:** a `.next` path the snapshot lacks fails in the worker (except the disk-copied cache/static folders) · **Result:** 14 Pro Lab 2+2: cold 19.90 -> 18.79 s, misses to Swift 396 -> 67; RepoGo 14 Pro: failed checks 788 -> 50, sync round trips 1,215/6.7 s -> 445/3.9 s, first page 7.0 -> 6.0 s; server ready unchanged at 4.3 s · **Decision:** shipped, RepoGo pin bumped · _LOG "Shipped in 0.1.20", 3fb9e41 (0.1.20)_
- **00:22** · JSPI · **Tried:** would WebAssembly JSPI help? · **Result:** present on iOS 26, but it only suspends Wasm frames; the slow sync callers are plain JS · **Decision:** not adopted
- **00:36** · port before the page · **Tried:** the runtime's hidden page had loaded before RepoGo's port listener existed, then retried after 1 s and 2 s; `NodeSiteHosts` now asks the app to open the port (`listen` -> `ensureListener`) and waits · **Result:** RepoGo 14 Pro: runtime page **3.23 -> 0.08 s**, server ready ~8 -> ~4 s, first page ~14 -> ~10 s after opening, retries 2 -> 0 · **Decision:** shipped · _LOG "Shipped in 0.1.21", 029cf69 (0.1.21), 12f7be8_
- **00:37** · benchmark records · **Tried:** `benchmarks/LOG.md` with an at-a-glance table and raw JSON beside it; at 01:23 rules that every benchmark records its commit (`+wt` if dirty), each engine with version (Chrome, Safari, iOS, skipped ones named), conditions and A/B order · **Result:** LOG backfilled with Commit and Tested-on columns · **Decision:** LOG.md is the single record; standing rule in AGENTS.md · _83833a2, 2797191_
- **00:50** · isolation in RepoGo · **Tried:** RepoGo's browser tool on a sibling `__repogo/node/runtime/loader.html` (never `host.html`), page <-> worker `Atomics.wait` round trip · **Result:** runtime page `crossOriginIsolated: true`, 200/200 correct, 0.08 ms median (0.12 p90) vs 2-4 ms per Swift trip; site pages not isolated · **Decision:** documented in AGENTS.md · _8def6c3_
- **01:05** · `repogo:load` · **Tried:** a script printing a load's timeline from RepoGo's log server · **Result:** large-next-app (14 Pro): page loaded 0.09 s, server ready 4.2 s, first `GET /` 12.5 s; 668 SWC transforms did 1.8 s of work against 100.8 s of summed waiting, parallelism 0.24 of 4 · **Decision:** kept; SWC answers queuing behind the busy runtime thread named the clearest next speedup · _6c21898_
- **01:07** · SvelteKit · **Tried:** the `sv create` demo on real Vite · **Result:** SSR, hydration, navigation and form actions work in Chrome; cookies don't (a service worker can't set them); Kit 3 needs Vite 8 · **Decision:** pinned Kit 2.70 / Vite 7, `enhanced-img` (sharp) left out; a cookie store deferred · _6e43207 (0.1.22)_
- **01:13** · Vite without index.html · **Tried:** why SvelteKit didn't load from the example page · **Result:** the browser started the Node runtime on the bundler origin, where its files don't exist (404); React Router and TanStack would hit it too · **Decision:** such examples go to their `--node` origin · _160563d_
- **01:20** · demo isolation / design · **Tried:** cross-origin isolation for the demo's pages; COEP `credentialless` -> `require-corp`; home page redesigned as "Runtime"; no blank frame on Next rebuilds; signed-in GitHub repo list; OG image · **Result:** WebKit ignores `credentialless`; isolated in both engines; Run from a card (Chrome): Express 2.5 s, Vue 3.6 s, TanStack 4.6 s, SvelteKit 5.6 s, Next 11.6 s · **Decision:** `require-corp`; committed · _8126455, d4573f5, b888ac7, 5e56524 (0.1.22)_
- **01:27** · streaming responses · **Tried:** an Express `/api/stream` (5 chunks 0.5 s apart) showed every chunk arriving at ~2.5 s in Chrome and WebKit: the runtime buffered whole bodies; responses then streamed through `sw.js`, `worker.js`, `http.js`, `host.js` and Swift (`NodeResponseStream`) · **Result:** http and SW streaming tests pass · **Decision:** shipped; reached the phones with 0.1.23's deploy · _244d070, 0b21ce5, tag 0.1.22_
- **01:57** · RepoGo load variance · **Tried:** three large-next-app loads on the 14 Pro · **Result:** first page 16.67, 19.86, 19.22 s with identical work (668 transforms, ~916 Swift calls); each call kind 10-30% slower; summed SWC waiting 101 -> 144 -> 163 s while work stayed 2-2.5 s · **Decision:** phone state (heat/load), not a regression
- **02:03** · SvelteKit benchmark · **Tried:** `bun run bench sveltekit`, 3 runs · **Result:** Chrome cold 3.1 s, warm 2.3 s; WebKit 3.6 / 3.2 s; edit -> reload 0.3-0.4 s; WebKit warm misses the package cache · **Decision:** recorded · _LOG "sveltekit on the runtime" (60e9aef+wt)_
- **02:12** · architecture · **Tried:** where performance work belongs; does no-JIT rule out a Swift runtime? · **Result:** WKWebView is an iOS app's only JIT JS engine (nodejs-mobile, QuickJS, Hermes, JSContext all interpret); heavy non-JS work can go native, but the async bridge is the catch · **Decision:** work goes in the runtime and WebRuntime, almost never RepoGo
- **02:21** · tuning ideas · **Tried:** web research checked against the code · **Result:** OPFS + Atomics as WordPress Playground does (Safari allows one sync handle per file, so one I/O worker); serving pre-wrapped modules as scripts so JSC can cache bytecode (unproven) · **Decision:** kept as candidates
- **02:23** · streamed shell · **Tried:** a framed page posts `repogo-content-ready` when its streamed shell arrives; deployed RepoGo · **Result:** streaming tests 8/8; 14 Pro and Air built with 0.1.23, the first phone builds with 0.1.22's streaming · **Decision:** released · _a6e00c8, tag 0.1.23_
- **02:28** · send all files? · **Tried:** proposal to read all files and pass them to the frame; checked that nothing in the runtime or RepoGo used OPFS · **Result:** the cost is thousands of small blocking round trips, not fetch; everything is 23,549 entries / hundreds of MB, too much for WebContent memory · **Decision:** prefetch what the last run read in one async batch (built at 03:00); an OPFS fs belongs in the runtime · _08c7d75_
- **02:29** · load breakdown · **Tried:** latest RepoGo loads (large-next-app + 6 others) · **Result:** large-next-app done at 20.1 s; `tree` 364 calls/4.6 s, `pack-folder` 367/3.0 s; Swift answers `pack-folder` in ~1.4 ms but the runtime sees ~8 ms; SWC 2.6 s work vs 135 s waiting; Hono failed (`node:net` `createServer` missing); `repogo:load` picked large-next-app not the newest load · **Decision:** the WebKit <-> Swift trip is the cost, so cut the number of calls
- **02:35** · streaming on the phone · **Tried:** Express stream in RepoGo's preview, from the page and from a worker · **Result:** from the page all chunks at 2,527 ms; from a worker 573…2,583 ms; RepoGo's injected console `fetch` wrapper read the whole body; after the fix headers at 24 ms, chunks 529…2,559 ms on the Air · **Decision:** the wrapper returns at once and logs bodies in the background (fixed in RepoGo)
- **02:38** · compatibility gaps · **Tried:** read other open-source browser runtimes' sources and issue trackers; 4 research agents · **Result:** gaps: Rolldown missing from install stand-ins; `os`/`cpu` packages skipped (drops wasm32 builds); exit despite a handled `unhandledRejection`; throwing built-ins; Node 22.19.0 too old for Angular 22; no `enableCompileCache` stub; no `storage.persist()`; ideas: cross-start transform cache, persisted `.vite`, real HMR socket · **Decision:** quick wins proposed as one release; not approved (deferred)
- **02:50** · next-ws · **Tried:** a next-ws `/api/ws` route failed on the phone (1006); the runtime applies next-ws's patch once Next listens (`prepare` never runs); only `/_next/…` sockets answered locally, others relayed; RepoGo's `LocalSites` uses the rule · **Result:** real Next 16.3.8 + next-ws 2.2.5 verified; on the Air it echoed in ~3 ms · **Decision:** shipped · _56af44d (0.1.24)_
- **02:58** · RepoGo baseline (Air, 0.1.24) · **Tried:** cold load of `next-test-app` after reinstall, 1 run; levers ranked from the traces · **Result:** server ready 4.7 s; first page **13.9 s** (8.8 s compiling); 893 blocking Swift calls, 6.6 s (`tree` 402/3.3 s, `pack-folder` 291/2.0 s); 20.5k `stat` (16.4k missing); large-next-app SWC parallelism 0.32 · **Decision:** baseline; levers in order: batch blocking package calls, persist the compile cache, stop SWC queuing · _LOG "RepoGo, Next load on the iPhone Air: the baseline"_
- **03:08** · warm batch · **Tried:** each run records the listings and pack-folders it fetched (`.next/cache/repogo/fetched.json`); the next start asks for them in one NodeFS `batch` (packs capped ~3/4 of 64 MB) · **Result:** tests pass; no phone A/B recorded; later the Lab's server didn't answer `batch`, and RepoGo's batch on 0.1.27 (54.9 MB, 4.1 s) ran before the store opened · **Decision:** shipped · _2277284 (0.1.25)_
- **03:08** · Next dev settings · **Tried:** cheap settings in Next's webpack dev setup · **Result:** Next loads the 9 MB `typescript.js` only to read `tsconfig.json`; 11.6k startup stats (9.5k misses, ~1.1 s); dev source maps make each load send one 10.95 MB response · **Decision:** proposals only; lighter browser source maps rated the biggest compile win (not built)
- **03:15** · project-m crash · **Tried:** a much slower project-m load in RepoGo; web research on iOS WebContent terminations · **Result:** first `GET /` 31.8 s, ~411 MB fetched; the web process ended (stack overflow); 32 MB packs churned through the 64 MB cache (firebase 30 MB twice); reports of a ~1.5 GB WebContent limit and leaked Wasm memory in terminated nested workers · **Decision:** proposed whole packs only for packages ≤ ~8 MB (whether built is not recorded); led to termination logging
- **03:19** · large-next-app in RepoGo · **Tried:** copied large-next-app (1,377 files, 179 MB) into RepoGo on the Air via deep link · **Result:** Next never started: the early start failed with "Filesystem watching is not configured" · **Decision:** moved to Runtime Lab
- **08:37** · large-next-app in Lab · **Tried:** a real Next 16.3.0 site (382 packages, 785 MB), 1 run per phone · **Result:** cold **28.8 s** (14 Pro) / **22.8 s** (Air); warm 1.3 / 1.1 s; first-page compile 18.3 / 15.4 s; the Air first failed on an old Lab build, then full storage · **Decision:** compile is where to look; steps saved as the `lab-run` skill · _LOG "large-next-app in Runtime Lab", fcb7b53, 6c141c9_
- **08:39** · memory logging · **Tried:** termination lines with port, folder, uptime, in-flight requests, last output and app memory (`NodeMemory.swift`); memory warnings; footprint on key lifecycle lines · **Result:** builds on macOS and iOS, 31 WebRuntime tests pass; no real termination triggered · **Decision:** released · _5bf6a00, tag 0.1.26_
- **08:49** · RepoGo pin · **Tried:** what reaches the phone · **Result:** Lab rebuilds the JS runtime from the working tree at stage time; RepoGo pins the GitHub tag (`exact:`), on purpose · **Decision:** keep the tag pin; a local package override only for development (17:47: a tag must be pushed for RepoGo)
- **10:58** · NestJS · **Tried:** a NestJS 11 example; Sucrase can't do parameter decorators or `emitDecoratorMetadata`, so a project's own `.ts` compiles with its `typescript` when `tsconfig` sets `experimentalDecorators` · **Result:** Chrome Playwright passes (starts ~5 s); WebKit passes in a one-off script; later bench Chrome 1.8 / 0.8 s cold/warm · **Decision:** kept; affects only decorator projects · _13c64e3 (0.1.27)_
- **11:00** · web API triage · **Tried:** OPFS/SyncAccessHandle, SAB/Atomics, JSPI, worker nesting, WebTransport, Service Worker routing, Web Locks, WebGPU · **Result:** OPFS + SAB/Atomics rated one feature and the best bet · **Decision:** build it (Web Locks folded in); skip the rest; a cross-run SWC compile cache noted as the biggest idea not started
- **11:14** · OPFS transport on the Air · **Tried:** fs-transport harness, 2 runs · **Result:** XHR 1.48/1.50 ms (4 KB), 2.82/2.40 ms (1 MB) vs Atomics <0.02 / 0.06 ms (>75× / ~45×), matching the 14 Pro · **Decision:** build the store · _LOG "OPFS + SharedArrayBuffer/Atomics on the iPhone Air"_
- **11:24** · OPFS store (Lab, Air) · **Tried:** `app/store.js` + `store-worker.js`: a file worker owns one OPFS file through a SyncAccessHandle, the runtime reads it through SAB + `Atomics.wait`, XHR fallback, `STORE` flag; Lab `--restarts` phase; 2+2 · **Result:** restart 23.8 -> **14.0 s (−41%)**, no overlap; blocking Swift calls ~1,083 -> ~290; 1,376 answers (247 MB) in 97 ms; cold 23.2 -> 21.5 s (within spread); 178 MB OPFS per project; Chromium/WebKit Swift calls 404 -> 98 / 450 -> 100 · **Decision:** shipped · _LOG "The OPFS store in large-next-app on the iPhone Air", experiments/fs-store, db5b508 (0.1.27)_
- **11:46** · portless · **Tried:** a `dev` script like `portless <name> next dev` runs as `next dev` (the phone picks the port); other `portless` forms refused · **Result:** 6 unit tests; personal-site starts in the demo · **Decision:** shipped · _e492304 (0.1.28)_
- **11:50** · OPFS store in RepoGo · **Tried:** large-next-app reopen on 0.1.27 vs 0.1.26 (16.4 s) · **Result:** 18.7 s, no gain: RepoGo reads project files before Next starts, so the 54.9 MB warm batch came from Swift (4.1 s) before the store opened, and was never saved (the Lab couldn't show this) · **Decision:** the store opens at mount and early reads wait for it · _e492304 (0.1.28)_
- **11:55** · RepoGo on 0.1.28 (Air) · **Tried:** one first open, one reopen · **Result:** reopen 16.4 -> **10.4 s (−37%)**; server ready 5.7 -> 1.9 s; blocking calls 320 (6.1 s) -> 138 (0.7 s); 780 answers (197 MB) in 114 ms; first open 16.8 s while filling; compile 8.4 s of what remains · **Decision:** kept; next target the first-page compile · _LOG "The OPFS store in RepoGo", 89ad201_
- **13:08** · OPFS store at 0.1.28 (Lab, Air, hot) · **Tried:** 2+2 A/B after clearing full storage (234,112 old files); thermal state read via `ProcessInfo` · **Result:** restart 25.7 -> 21.9 s (−15%); blocking calls ~1,020 -> 234; cold 24.2 vs 24.1 s; phone at thermal state 2 most of the time · **Decision:** a hot-phone result, not comparable; heat is a testing problem, not a reason to drop the store · _LOG "The OPFS store at 0.1.28 in Runtime Lab", 7e8b9f4_
- **13:08** · Next HMR (desktop) · **Tried:** the worker routes `/_next/hmr` sockets to Next's own upgrade handler (only those); `sw.js` relays the preview's socket through `session.js`/`host.js`, falling back after 10 s; the demo stops recreating the iframe once HMR is live · **Result:** edit in place with state kept: **Chromium 2.9 s, WebKit 3.9 s** · **Decision:** kept · _0.1.29_
- **13:23** · second RepoGo reopen (0.1.28) · **Tried:** another large-next-app folder (port 5173; the store is per port) · **Result:** first open after install 23.9 s; reopen 14.7 s (server ready 2.9 s, Swift 1.4 s, compile 11.8 s vs 8.4 s) · **Decision:** the store reliably removes ~4-5 s of Swift wait; compile varies with heat, so a compile cache is next · _LOG RepoGo store table, c21ce61_
- **13:26** · demo · **Tried:** removed the page title beside the address bar; triaged console errors · **Result:** the CORS errors are Next's npm version check, harmless (the phone routes it through `/__repogo/node/fetch`) · **Decision:** left alone
- **13:31** · store limits / Lab hygiene · **Tried:** store capped at 256 MB; WebRuntime `stop()` closes it first; Lab waits for thermal state 0 and deletes earlier cases · **Result:** cooling waited 57 s from state 1; RepoGo reopen on 0.1.29 11.5 s (server ready 2.2 s, 723 entries/184 MB) · **Decision:** released; a hook to delete a removed project's store deferred · _528e633, tag 0.1.29, b9df996_
- **13:39** · HMR on the iPhone · **Tried:** RepoGo's `LocalSites` relays `/_next/hmr` to the worker (Swift `reloadPage` fallback), pokes the watcher on save, one `reloadPage` if a save lands before the socket opens; Air on 0.1.29 · **Result:** large-next-app hero edits applied without reload (`1 page(s) update through HMR, 0 reload`) · **Decision:** kept; committed in RepoGo later; no HMR timing in LOG.md
- **13:50** · HMR during hydration · **Tried:** a save during hydration recreated the iframe (white screen); the demo waits up to 10 s for the socket, `sw.js` replays the missed rebuild on the socket's `sync` after Next's `window.nd` is ready · **Result:** without the `window.nd` wait WebKit failed ("Router action dispatched before initialization"); after, saves at 1.5 s and 8 s update in place in both engines · **Decision:** shipped with the `next-hmr` skill · _8ba4b28 (0.1.30)_
- **13:53** · save lag on big projects · **Tried:** "save lags then refreshes late" on personal-site · **Result:** repro failed; by reading, a save sends one file, so the lag is rebuild cost (Wasm SWC, Tailwind rescans) or a full-reload fallback · **Decision:** nothing confirmed; the 10 s HMR wait stays a suspect
- **13:58** · native Node for scale · **Tried:** large-next-app `next dev` on the Mac's Node · **Result:** webpack 3.9-4.0 s cold (6.6 s very first), reopen 3.8 s; Turbopack 1.7-1.9 s; Air ~21-24 s cold, 10.4-14.7 s reopen (~5-6× / ~3×) · **Decision:** compile is the biggest gap; Turbopack ruled out on the phone (native Rust) · _LOG "large-next-app on the Mac's own Node", cc4655a_
- **14:02** · memory entitlement · **Tried:** would Extended Virtual Addressing / increased memory limit help? · **Result:** it applies to RepoGo's process, not WebContent; the bottleneck is CPU · **Decision:** not pursued
- **14:21** · UTF-8 and lookups (CPU profile) · **Tried:** profiled the worker on a large-next-app start (busy ~12 s of 12.7 s): Buffer UTF-8 went char by char in the `buffer` port (~1.9 s), now `TextEncoder`/`TextDecoder`; no Error built for `throwIfNoEntry: false`; `cached.js` memoizes what each path resolved to · **Result:** Mac Chromium cold 15.1 -> 12.7 s, reopen 9.2 -> 7.4 s (2+2, no overlap); the memo ~0.25 s, within noise · **Decision:** shipped · _LOG "Profiling the runtime", experiments/profile, 8b8f357, 40fcc50_
- **14:28** · UTF-8 on the Air · **Tried:** Lab 2+2, each run starting cool · **Result:** cold 20.5 -> **17.6 s (−14%)**, restart 13.2 -> **10.0 s (−24%)**; more gain than the Mac · **Decision:** released with the memo and HMR catch-up · _df953a3, tag 0.1.30_
- **14:38** · line-by-line review · **Tried:** three parallel reviewers over the ~7,600-line runtime, claims checked against the code · **Result:** Sucrase runs on whole bundles with `import(` only in strings (~1.4 s); missing `node_modules` probed 8 files each (58% of loader stats); any write empties the loader caches; `readdir` lstats every child; `stat` through JSON twice; the pack cache evicts oldest not least-used; Next gzips in JS (~13 ms/page) · **Decision:** ranked list became Round 1
- **14:46** · SDK plan 002 · **Tried:** a dead-simple SDK; first proposal a single `run()` · **Result:** user wants `spawn` kept, with `bootstrap()` doing install + dev, typed `session.fs` (Node names, `FSError`), `session.preview`; a Codex review found `rename` to the same path deletes the file (live bug), `restart()` can't re-spawn after `kill()`, `FSError extends RuntimeError` won't type-check, RepoGo writes would only change memory · **Decision:** findings folded into plan 002 before building
- **14:49** · Round 1 · **Tried:** missing `node_modules` checked once, writes forget only what they touch, `readdir` reuses listing types, faster path walk (identical on 56,880 lookups), LRU-ish packs, warm save not after every response, gzip dropped; a V8 "eager compile" wrapper; new `experiments/micro` · **Result:** micro Chromium/WebKit: resolve 5.7×/6.1×, readdir 3.8×/3.0×, stat 1.4×, packs 330 -> 300; Mac reopen 7.18 -> 6.70 s (−7%); wrapper no change · **Decision:** shipped; wrapper reverted · _LOG "Round 1", 26533e4_
- **15:10** · Round 1 on the Air / Accept-Encoding · **Tried:** Lab, first without gzip, then with it · **Result:** without gzip warm 1.0 -> 1.3-1.4 s (bridge bytes 2.8 -> 12.2 MB, base64 to Swift); with gzip restart 9.2-9.9 -> 9.1-9.8 s, no measurable change · **Decision:** Accept-Encoding kept, reason documented · _LOG "Round 1", 87a6e4c_
- **15:26** · micro-benchmarks on the phone · **Tried:** Round 1 micro in Lab on the Air (`--phone`) and by hand (`--serve`) · **Result:** resolve 132 -> 22 ms (6.1×), readdir 117 -> 39 ms (3.0×), stat 46 -> 31 ms (1.5×); first run crashed the web view (12 runtimes × 2.6 MB webpack bundle), fixed with a 16 MB pack budget; 3 runs: resolve 5.8×/5.4×, readdir 2.9× · **Decision:** micro-benchmarks become the routine loop; whole-app phone runs "too much" · _41befc0, 44b8c4a (0.1.31)_
- **15:34** · RepoGo on 0.1.31 (Air) · **Tried:** released Round 1, first open after reinstall, reopens · **Result:** reopen **9.7 s** (one 15.9 s from a 3 s Google Fonts timeout); first open ~23 s · **Decision:** recorded; afterwards "use Chrome and WebKit and leave my iPhone alone" · _LOG RepoGo store table, tag 0.1.31, b31f901_
- **15:46** · FlatBuffers · **Tried:** for the runtime's messages and the demo's file map · **Result:** load time is compiling and Swift latency, not decoding; bodies are already bytes; `JSON.parse` is native · **Decision:** rejected; send `Uint8Array` and only changed files to the bundler iframe instead (not recorded as done)
- **15:53** · Round 2 · **Tried:** stat through `memory.js` as it came, lazy Stats dates, lazy WebKit stacks; Sucrase `import()` rewrites ≥32 KB kept in the OPFS store; base64 via `toBase64`; warm batch skips what the store answers; Next's disk copies deferred as async fetches · **Result:** stat 48 -> 37 / 35 -> 27 ms (1.3×), WebKit errors 1.42× (A/A wobble ±15%); rewrites 128 -> 3 ms (Mac reopen 6.50 -> 5.97 s); base64 300 × 64 KB 144 -> 2.4 ms; store reads 256 -> 184 ms (6.04 -> 5.79 s); deferred copies cut NodeFS waits 0.7-1.0 -> 0.2-0.3 s but the page got slower (6.08/6.75 -> 6.73/6.93 s) · **Decision:** shipped; deferred copies reverted · _LOG "Round 2", 972f37f, a8590d2, f31853e, 57e00a6, ba72fbd_
- **16:08** · Round 3 · **Tried:** answers keep their object between layers (no JSON), clean paths not re-resolved, rewrites kept from 8 KB, lifecycle stops encoding to count; Next's copies to disk as one `persist/batch` before each answer · **Result:** stat 1.6×/1.7×, readdir 1.7×, resolve 1.3×/1.2×; NodeFS waits on a reopen 650 -> 135 ms; Mac reopen 5.88 -> **5.43 s** · **Decision:** shipped · _LOG "Round 3", 077cf90, 5bf8660, a511b54_
- **16:10** · API table vs Node / hex · **Tried:** 51 Node calls in Node, Chromium, WebKit; hex/base64 decode and byte `indexOf` via the engine · **Result:** most match Node; far behind: `assert.deepStrictEqual` 80×/23×, `gunzipSync` 19×/15×, hashes 8-15×; `toString('hex')` 6.0/6.7× Node -> 1.3/0.8×, `from(hex)` 12.7/13.6× -> 1.8/1.2×; a hex bug fixed (`'0g'` decoded to a byte) · **Decision:** hex shipped; the rest cost ~0-20 ms in large-next-app, deferred · _LOG "Round 3", 3f365d8, dcef269_
- **16:18** · one page API · **Tried:** would plan 002 break RepoGo? · **Result:** no: RepoGo reaches the runtime only through WebRuntime's Swift driving `host.js` · **Decision:** no shims; Swift and web share one page API (`repogoSpawn`, `repogoStreamOpen/Read/Cancel`, one emitter) as plan 002 item 0
- **16:22** · hand-rolled slow APIs · **Tried:** util's boxed-primitive check (5 exceptions per object); MD5/SHA-1/SHA-256 by hand; zlib streams on `CompressionStream`; fflate vs pako · **Result:** deepStrictEqual 29.5 -> 0.88 µs (Chromium), 8.4 -> 2.0 µs (WebKit); MD5 1 KB 12.0 -> 3.0 / 11.8 -> 4.2 µs; SHA-1 64 KB 314 -> 210 / 275 -> 185 µs; SHA-256 no faster than noble; createGzip 1 MB 38 -> 14 / 26 -> 14 ms, createGunzip 7.5 -> 1.5 / 6 -> 1 ms; fflate 1.4-2× faster in Chromium, 2.3-2.8× slower decompressing in WebKit · **Decision:** assert, MD5, SHA-1, native streams shipped; noble and pako stay; engines disagree, so test both · _19c58a4, 64a816b, fd00bc0, tag 0.1.32_
- **16:22** · Suspense on next-app · **Tried:** "Suspense not working" · **Result:** streaming is correct (WebKit shell 3.47 s, delayed chunk 5.99 s), but nothing paints until `layout.css` arrives (FCP 5,640 ms): `http.js` serves one request at a time because the AsyncLocalStorage shim can't follow a store across a native `await` · **Decision:** not changed; the request queue recorded as the root cause
- **16:23** · SDK and page API built · **Tried:** `host.js`: one `repogoSpawn` (installs too), `repogoFS`, `repogoMount`, one emitter; old names removed with no aliases; `Lab.swift` moved to `repogoSpawn`; SDK `session.fs`, `bootstrap()`, `preview` · **Result:** 23 SDK and 106 unit tests, demo typecheck pass; Playwright passes in Chromium and WebKit (first page 5.2 s); a `ship` of broken source broke the demo for ~10 min · **Decision:** kept uncommitted; iPhone side not released or tested
- **16:29** · RepoGo on 0.1.32 (Air) · **Tried:** first open, reopen, cold after purging the device cache, reopen after force-close · **Result:** first open 7.6 s; reopen **6.5 s** (16.4 s that morning; server ready 1.3 s, compile 5.2 s, Swift 1.0 s) / 7.3 s; true cold 18.7 s (830 blocking calls, 12.8 s, after a ~10 s reinstall; 23.9 s on 0.1.28) · **Decision:** the cold path and package install are now the larger costs · _LOG "0.1.32 in RepoGo", tag 0.1.32, b0e7b3b, c77c541_
- **16:36** · `bench:apis` · **Tried:** 78 curated API cases in Node, Chromium, WebKit or the phone, calibrated batches; ~26 validation runs; a Buffer A/B · **Result:** 0 errors; numbers are harness baselines · **Decision:** committed with others' work (plan 002, demo HMR wait), except their unfinished `host.js`/`files.js` · _LOG "Runtime API microbenchmarks", e2f3594_
- **16:40** · `bench:apis --phone` (14 Pro) · **Tried:** all 78 cases in Lab, one console line per case (Lab's 8,000-char and 30 s limits) · **Result:** 0 errors, ~20 s per pass; phone vs Chrome vs desktop Safari: `setTimeout 0` 40 vs 2.1 vs 17 µs; sha256 64 KB 393 vs 292 vs 292 µs; gzipSync 64 KB 380 vs 469 vs 357 µs; path/Buffer/fs near desktop Safari · **Decision:** kept; documented in the micro README · _LOG (e2f3594+wt)_
- **16:47** · Rust/Wasm zlib (isolated) · **Tried:** flate2 + miniz_oxide and + zlib-rs vs pako, 36 then 54 cases incl. real JS · **Result:** 1 MB real-JS gzip zlib-rs **2.66× / 1.95×** (+0.33% bytes); gunzip 1 MB 3.93× / 3.27×; miniz best only on synthetic text; raw inflate of random bytes regressed (0.88× / 0.57×) · **Decision:** zlib-rs to a flag trial · _LOG "Isolated Rust/Wasm compression", experiments/wasm-zlib_
- **16:51** · Buffer hand-roll · **Tried:** a reopen profile (Next/webpack/React ~1.7 s CPU, runtime items 0.1-0.3 s); then equals word compare, Node's copyImpl, direct subarray/slice, UTF-8 without port overhead, ASCII-only loops, a fast-properties trick, clean-worktree A/B · **Result:** equals 1 KB 7.1-7.7× / 4.7×, toString 16 B 2.5-2.7× / 2.3-2.5×, copy 1.9× / 2.3-2.5×, subarray 1.7× / 2.2-2.4×; two `copy` compat bugs fixed; ASCII loops slower for Unicode, trick no change · **Decision:** shipped; ASCII loops and trick dropped · _29aa275 (0.1.33)_
- **16:58** · Rust/Wasm SHA-256 (isolated) · **Tried:** RustCrypto sha2 vs noble, 19 cases (rerun 17:09); then on the 14 Pro in Lab · **Result:** all 19 medians faster: 64 KB 2.01× / 1.38×, 1 MB real JS 2.02× / 1.42×, 16-byte updates 1.32× / 1.11×; 7.2 KB gzip; 14 Pro ~1.3× (189 ms first compile); large-next-app spends ~20 ms hashing cold · **Decision:** a modest win; to a flag trial · _LOG "Isolated Rust/Wasm SHA-256", experiments/wasm-sha256_
- **17:04** · Rust for Next bundling? · **Tried:** would Rust zlib or a Rust cache layer speed up `next dev`? · **Result:** ~zero: `next dev` doesn't call sync zlib, and the cost is webpack serializing JS objects · **Decision:** recommended webpack's persistent cache in OPFS (est. reopen 6.5 -> 2-3 s) and lighter source maps; not built
- **17:07** · `/benchmark` flicker · **Tried:** why `/benchmark` flickers after first paint · **Result:** it swaps frames on `repogo-content-ready` (DOM insertion) while CSS waits behind the streaming page; `editReloadMS` is a fresh load, not HMR, and edits an API route; `firstPageMS` includes the 2.5 s Suspense delay · **Decision:** fixes proposed, none applied
- **17:22** · Rust/Wasm Buffer (isolated) · **Tried:** SIMD isAscii/isUtf8/equals/compare/indexOf, 80 cases; then a runtime module `buffer-rust.js` (`RUST_BUFFER = true`, isAscii/isUtf8 for 4 KB-1 MB) reviewed · **Result:** 64 KB multibyte UTF-8 5.02× / 10.12×; isAscii 71.6× / 54.8× but a JS word scan gets ~42× / 38×; equals 1.22× / 1.14× with early-exit regressions; in-runtime isUtf8 64 KB 64 -> 8.3 µs / 132 -> 7 µs · **Decision:** JS ASCII scan + guarded Rust UTF-8; module correct but worth milliseconds per load; uncommitted, in no tag · _LOG "Isolated Rust/Wasm Buffer", experiments/wasm-buffer_
- **17:22** · demo Suspense section · **Tried:** removed the 2.5 s Suspense section and its Next streaming tests · **Result:** nothing now checks that Next streams (Express/Hono tests remain) · **Decision:** user's call
- **17:40** · Rust zlib + SHA-256 in the runtime · **Tried:** `RUST_ZLIB` and `RUST_SHA256` on, compiled in the background on first need (`src/wasm.js`), JS answers until loaded; zlib-rs crate with a multi-member gzip fix, pako for other options · **Result:** sha256 1 MB 2.0× / 1.3×; gzipSync 1 MB 2.9× / 2.1×; gunzipSync 3.3× / 2.8×; correct against Node; first call +1-3 ms to load 150 KB · **Decision:** needs a whole-app run · _LOG "Rust zlib and SHA-256 in the runtime, both on"_
- **17:44** · every example with Rust on · **Tried:** real Safari on the 14 Pro proposed (declined); `bun run bench`, all 12 apps, 3 runs, then hiding one `.wasm` at a time in next-app WebKit · **Result:** 72/72 ok, but next-app WebKit first page 15.5-16.7 s (6.1 s on 10-04); hiding Buffer or zlib changed nothing, no `sha256.wasm` 4.7 s; loading the 19 KB module (never called) froze the worker ~12 s; Chrome unaffected; root cause unknown · **Decision:** `RUST_SHA256 = false`; every Rust module needs a whole-app WebKit run · _LOG "Every example in Chrome and WebKit with the Rust modules on"_
- **17:46** · release 0.1.33 · **Tried:** shipped committed `29aa275` from a clean checkout · **Result:** `ship:check` and 106 unit tests pass; no Rust/SDK/host.js work in it · **Decision:** tagged; RepoGo pin bumped locally, not on a phone · _tag 0.1.33_
- **17:56** · Rust/Wasm package filesystem (isolated) · **Tried:** read-only in-memory fs in Rust vs equivalent JS vs the runtime; Next read replay (315 files, 1.91 MB) · **Result:** JS faster everywhere: populate+read 0.831 vs 1.044 ms (Chromium), 1.031 vs 2.500 ms (WebKit); fresh workers JS 1.45/1.50 vs Rust 2.25/2.00 vs runtime 5.0/6.0 ms · **Decision:** rejected; precomputed child-name lists in the JS fs worth trying · _LOG "Isolated Rust/Wasm package filesystem", experiments/wasm-fs_
- **17:57** · SQLite store · **Tried:** project files in SQLite on the Swift side · **Result:** ~35% faster small-blob reads, but the cost is the JS <-> Swift trip; git, editors and agents need real files · **Decision:** no SQLite; fewer trips instead (batching, OPFS)
- **18:07** · direct OPFS reads (isolated) · **Tried:** SyncAccessHandle in the caller vs the production file-worker bridge, 48 records, six rounds · **Result:** 4 KiB **6.58×** (Chromium), 10.59× (WebKit), 7.97-8.05× (14 Pro); 1 MiB 1.24× / 0.83× / 0.65-0.68× (slower); ~9 µs saved per 4 KiB read on the phone · **Decision:** worth an app A/B -> `DIRECT_STORE` · _LOG "Direct OPFS reads versus production worker bridge", experiments/opfs-direct_
- **18:08** · `RUST_SHA256` off, real Safari · **Tried:** every example again with SHA-256 off; next-app in real Safari 26.6.2 (safaridriver), on/off alternating 3× · **Result:** Playwright WebKit next-app cold 19.4 -> 7.9 s (first page 4.0-4.4 s); real Safari has the freeze: 68.5/78.1/71.4 s on vs 44.3/45.3/44.4 s off (+24-34 s); 71/72 ok · **Decision:** flag stays off (a few ms of gain vs seconds of risk); its tests skip while off · _LOG "RUST_SHA256 off"_
- **18:17** · worker IPC (isolated) · **Tried:** copy, transfer, SAB + `Atomics.wait`, SAB + `waitAsync`, 0 B-1 MiB, six balanced rounds · **Result:** 14 Pro: blocking wait 1.7× copy (4 KiB), 2.2-2.4× (64 KiB), 4.1-4.3× (1 MiB); waitAsync ~0.52-0.66 ms; transfer loses on the phone when input must be kept; desktop transfer beats clone, waitAsync slow in WebKit · **Decision:** don't make SWC requests blocking (would serialize compiles); benchmark SWC worker counts · _LOG "Worker communication round trips", experiments/worker-ipc_
- **18:27** · SWC worker pool 1/2/4 (isolated) · **Tried:** production `swc-worker.js`, 32-file batches, six rounds · **Result:** 14 Pro: 2 workers fastest (mixed ~51 ms vs 78-96 at 4; large 81-86 vs 96-131); desktop: 4 fastest (large 40.5 / 39.5 ms vs 69 / 63 at 2); shared Wasm compile 22 / 45 / 83-95 ms · **Decision:** no production change (pool stays 4); next a real Next A/B at 2 vs 4 on the phone · _LOG "SWC worker pool startup", experiments/swc-startup_
- **18:40** · `DIRECT_STORE` in whole apps · **Tried:** built against advice (~±10 ms expected): the runtime's own thread holds the SyncAccessHandle, writes wait for idle, format shared in `app/store-file.js`; large-next-app and next-app first start + restart · **Result:** store reads 10-30 ms faster; restart no faster (next-app 2479 -> 2470 ms Chrome, 2901 -> 3248 ms WebKit; large-next-app 4.50 -> 4.61 / 5.73 -> 5.62 s); first start 1-2 s slower (3930 -> 5426, 4449 -> 6475 ms, ~130 MB of writes on the app thread); 2 tab crashes in 15 runs · **Decision:** flag off; code and tests kept; retry only with writes on a worker · _LOG "Direct OPFS reads in the runtime (DIRECT_STORE)"_
- **18:56** · `RUST_ZLIB` in a whole app · **Tried:** after a flag audit, a next-app copy gzipping/gunzipping 64 KB at startup and per render, 4 runs per side alternating · **Result:** no freeze, module loaded on every start; first start 3.99 vs 5.18 s (Chrome), 4.61 vs 4.74 s (WebKit); restart 2.54 vs 2.83 / 3.00 vs 3.54 s (mostly noise); tab crashes on the off side too; found the store keeps a cut-short pack across restarts (one 500) · **Decision:** `RUST_ZLIB` stays on; the crashes were not `DIRECT_STORE`'s fault (it stays off on its other results); the cut-short-pack bug left unfixed · _LOG "Rust zlib in a whole app"_
- **19:13** · release 0.1.34 · **Tried:** committed only the Rust/flag work from a clean copy (zlib on, SHA-256 and direct store off, `bun run wasm`, `.wasm` shipping); Rust Buffer and the `host.js` rewrite left out · **Result:** 115 tests pass, Swift builds, the committed runtime starts and restarts next-app in Chromium and WebKit · **Decision:** released (0.1.33 was already taken); RepoGo pin bumped locally, no phone deploy · _49566d8, tag 0.1.34_
- **20:03** · SWC as Wasm threads (branch) · **Tried:** Next 16.3.8's SWC built from source as plain Wasm (31.6 MB) and threaded Wasm (shared memory, rayon), vs the published Wasm in 1/2/4 workers · **Result:** 96/96 outputs byte-identical; large batch at 4: 62 vs 35 ms (Chromium), 85 vs 33 ms (WebKit); 14 Pro best threaded 88 ms vs 81 ms for two workers; 40-60 MB vs 16 MB memory; the default allocator's single lock got slower per thread until per-thread heaps; results only when the whole batch is done · **Decision:** abandoned, not merged; keep the worker pool · _LOG "SWC as Wasm threads", branch `experiment/wasm-threads-swc` fc86ae5_
- **21:13** · housekeeping · **Tried:** open-source readiness: MIT `LICENSE`, license fields, `THIRD_PARTY_NOTICES.md` (93 bundled packages, all permissive) from `bun run notices`; `.gitignore` cleanup; `experiments/` and raw benchmark JSON leave git, findings kept in this file · **Result:** — · **Decision:** uncommitted at the time of writing

## Experiments

Historical summaries of `experiments/`; some folders are local-only. Methods are in `benchmarks/LOG.md`.
Current conclusions and artifact-availability guidance are in [performance/INDEX.md](performance/INDEX.md).
The “uncommitted” and “next” statements below describe their original time, not the present tree.

### fs-store
- **Question:** does the OPFS store (`packages/node/app/store.js`) work and pay off on desktop, and how do two runtime builds compare in a whole app?
- **Method:** `desktop.mjs [project] --runtime <build> --label`: the shipped host page over `nodefs-serve`, cross-origin isolated, starts `next dev`, answers `/`, then restarts in a new page on the same persistent profile (as a RepoGo reopen). Chromium and WebKit.
- **Headline:** next-app: both engines reopen the store (349 entries, 608 reads); Swift calls 404 -> 98 (Chromium), 450 -> 100 (WebKit). Later the harness for the `DIRECT_STORE` A/B (restart no faster, first start 1-2 s slower) and the `RUST_ZLIB` whole-app A/B (no freeze; first start 3.99 vs 5.18 s in Chrome).
- **Outcome:** the store shipped in 0.1.27, fixed in 0.1.28 (Lab Air restart 23.8 -> 14.0 s; RepoGo reopen 16.4 -> 10.4 s).

### fs-transport
- **Question:** could `readFileSync` read OPFS synchronously, faster than sync XHR to Swift?
- **Method:** one 4 KB and one 1 MB read from a worker, five ways (memory, sync XHR to NodeFS's `read`, OPFS handle kept open, OPFS open+read+close async, SAB + `Atomics.wait` to a file worker holding OPFS); median of 300/60. Mac (persistent and ephemeral profiles) or `--phone` via Runtime Lab.
- **Headline:** 14 Pro: XHR 2.00 / 3.56 ms vs Atomics <0.02 / 0.08 ms (40-100×). Air: 1.48-1.50 / 2.40-2.82 ms vs <0.02 / 0.06 ms. Mac WebKit: 0.64 / 1.12 vs 0.02 / 0.06 ms. WebKit refuses OPFS in ephemeral stores; sync handles must be closed before a worker ends or reloads stall.
- **Outcome:** led to the Lab's persistent store + COOP/COEP and to the OPFS store (0.1.27/0.1.28).

### micro
- **Question:** which runtime functions and Node APIs are slow, and does a change speed them up?
- **Method:** `bench.mjs`/`bench.js`: two builds side by side over a fake in-memory NodeFS (resolve, readdir, deep stat, pack cache, compile, errors, base64), each build in its own frame, 5-7 alternating runs; `--phone` runs it in Runtime Lab. `apis.mjs` (`bun run bench:apis`): 78 curated API cases in Node, Chromium, WebKit or the iPhone, with calibrated batches; `compare.mjs` compares saved reports. Workflow: profile first, weigh calls × time saved, A/B alternating, confirm in Chrome, WebKit and iPhone.
- **Headline:** Round 1: resolve 5.7×/6.1×, readdir 3.8×/3.0×, stat 1.4× (Air: 132 -> 22, 117 -> 39, 46 -> 31 ms). Round 2: stat 1.3×, WebKit errors 1.42×, kept rewrites 128 -> 3 ms, base64 ~60×. Round 3: stat 1.6-1.7×, readdir 1.7×. API table: furthest behind Node on `assert.deepStrictEqual` (80×/23×), `gunzipSync` (19×/15×), hashes (8-15×), hex (6-13×, then fixed to 0.8-1.8×). An A/A run wobbles ±15% (compile ±27%).
- **Outcome:** the harness is kept, now in `benchmarks/micro` (`bench:apis`, e2f3594); its findings shipped in 0.1.31-0.1.33. A hand-rolled SHA-256 (`handroll/hashes.js`) was no faster than @noble/hashes and was not used.

### next-swc
- **Question:** is Next's SWC as native code (Swift/C ABI) worth using instead of SWC's WebAssembly?
- **Method:** NextSWC package with Next 16.3.8's transforms pinned; fixtures compared against the published Wasm output; 30 warm transforms per fixture on macOS (native via Swift vs Wasm in Node 22.19.0); size probe.
- **Headline:** speed mixed (Wasm ÷ native 0.63-1.34×; large TSX 6.310 vs 5.315 ms); all 11 cases pass; +37.31 MiB in a linked iOS ARM64 probe.
- **Outcome:** standalone and CI-tested, not linked into RepoGo or the runtime; the iPhone keeps SWC Wasm (`swc-pool.js`). Never run on an iPhone.

### opfs-direct
- **Question:** is reading the OPFS store directly with a SyncAccessHandle in the caller faster than the production file-worker bridge?
- **Method:** production `store.js`/`store-worker.js` frozen; the same 48-record file (4 KiB, 64 KiB, 1 MiB); six alternating rounds; Chromium, WebKit (persistent profiles) and the 14 Pro (fresh page + reload).
- **Headline:** 4 KiB 6.58× (Chromium), 10.59× (WebKit), 7.97-8.05× (14 Pro); 64 KiB 1.67-2.81×; 1 MiB 1.24× in Chromium but slower in WebKit (0.83×) and on the phone (0.65-0.68×). Open/index 1-1.7 ms vs 4.5-6.5 ms. On the phone ~9 µs saved per 4 KiB read (milliseconds per start, not seconds).
- **Outcome:** built into the runtime as `DIRECT_STORE` (file format shared in `app/store-file.js`) and A/B'd in whole apps: store reads 10-30 ms faster, restarts no faster, first starts 1-2 s slower (writes on the runtime thread). Flag **off** in 0.1.34; retry only with writes kept on a worker.

### profile
- **Question:** where does the runtime's worker spend a large-next-app start?
- **Method:** `desktop.mjs`: the shipped host page over `nodefs-serve`, Chromium's V8 CPU samples from every thread during a start and a reopen; prints busy time and hottest functions; `RUNTIME=<folder>` for an A/B.
- **Headline:** worker busy ~12 s of a 12.7 s cold start; the buffer port's UTF-8 ~1.9 s, `nodeError` for non-throwing stats ~0.2 s, `cached.js` lookups ~0.5 s, Next's disk copies ~0.6 s, base64 ~100 ms of a reopen.
- **Outcome:** drove UTF-8 via TextEncoder/TextDecoder (0.1.30: Air cold 20.5 -> 17.6 s, restart 13.2 -> 10.0 s), the lookup memo (0.1.30), base64 via `toBase64` and batched disk copies (0.1.32). Also produced every 2+2 Mac reopen number in Rounds 1-3.

### readable-stream
- **Question:** can WebKit versions without ReadableStream async iteration get it?
- **Method:** `installReadableStreamIterator()` adds `values()` / `Symbol.asyncIterator`; node tests (order, reader released, early exit cancels unless `preventCancel`).
- **Headline:** tests pass; no benchmark.
- **Outcome:** moved from RepoGo at 0.1.1; never imported by the runtime (a candidate only).

### swc-startup
- **Question:** 1, 2 or 4 SWC workers for the first compile?
- **Method:** production `swc-worker.js` with `@next/swc-wasm-nodejs@16.3.8`; fresh pools, 32-file batches (small, mixed, large generated TSX); six balanced rounds; outputs checked against Node; Chromium, WebKit, 14 Pro.
- **Headline:** init + first batch, 14 Pro: 2 workers fastest (mixed ~51 ms vs 78-96 at 4; large 81-86 vs 96-131); desktop: 4 fastest (large 40.5 / 39.5 ms vs 69 / 63 at 2). Shared Wasm compile 22 ms (Chromium), 45 ms (WebKit), 83-95 ms (phone).
- **Outcome:** no production change (the pool stays at 4); the next candidate is a real Next load A/B at 2 vs 4 workers on the phone. Extended on branch `experiment/wasm-threads-swc` (fc86ae5): SWC as Wasm threads was slower (large/4: 62 vs 35 ms Chromium, 85 vs 33 WebKit; phone 88 vs 81 ms for two workers) with ~4× the memory; not merged.

### wasm-buffer
- **Question:** are Rust/Wasm SIMD kernels faster for Buffer's isAscii, isUtf8, equals, compare and indexOf/lastIndexOf?
- **Method:** runtime vs JS candidates vs Rust with copies vs Rust resident; 80 cases 64 B-1 MB; four alternating rounds; Node as oracle; Chromium and WebKit. iOS not run.
- **Headline:** 64 KB multibyte UTF-8 5.02× / 10.12×; isAscii 71.6× / 54.8×, but a JS word scan gets ~42× / 38×; equals only 1.22× / 1.14× with heavy early-exit regressions; a JS first-byte search beats Rust in several cases. 13.2 KB gzip.
- **Outcome:** recommendation: a JS ASCII scan and a guarded Rust UTF-8 trial. The working tree has `packages/node/src/buffer-rust.js` + `buffer-rs/` (`RUST_BUFFER = true`, isAscii/isUtf8 for 4 KB-1 MB, background-loaded `buffer.wasm`), **uncommitted, in no tag**. Hiding `buffer.wasm` didn't change the WebKit next-app slowdown (hiding `sha256.wasm` did).

### wasm-fs
- **Question:** is a Rust/Wasm read-only in-memory package filesystem faster than JS for initial loads?
- **Method:** Rust vs an equivalent JS Map vs the shipped runtime's `files()` + fs; a Next 16.3.8 server-module read replay (315 files, 1.91 MB) plus synthetic stat/read/readdir; six rounds; fresh-worker totals; Chromium and WebKit. iOS not run.
- **Headline:** JS won every workload: populate + read 0.831 vs 1.044 ms (Chromium), 1.031 vs 2.500 ms (WebKit); stat hits 2.9× / 5.8× slower in Rust; fresh workers JS 1.45 / 1.50 ms vs Rust 2.25 / 2.00 ms vs the runtime 5.0 / 6.0 ms.
- **Outcome:** rejected. Side finding: both minimal versions list directories far faster than the runtime, so precomputed child-name lists in the JS fs are worth trying.

### wasm-sha256
- **Question:** is RustCrypto sha2 in Wasm faster than the runtime's @noble/hashes SHA-256?
- **Method:** 19 cases (bytes 0 B-1 MB, real JS, UTF-8, incremental), copies included, four alternating rounds, Node as oracle; Chromium and WebKit (14 Pro checked separately: ~1.3×).
- **Headline:** all 19 medians faster: 64 KB 2.01× / 1.38×, 1 MB real JS 2.02× / 1.42×, many 16-byte updates 1.32× / 1.11×; 19,273 B (7,221 gzip).
- **Outcome:** wired in as `RUST_SHA256` (`sha256-rs/`, `app/sha256.wasm`): 1.3-2× per hash, but loading it mid-start froze the worker ~12 s in WebKit and real Safari (next-app first page 4.4 -> 16 s; Safari +24-34 s). Flag **off** in 0.1.34; the engine-side cause is still open.

### wasm-zlib
- **Question:** is Rust/Wasm zlib (flate2 + miniz_oxide or zlib-rs) faster than pako for the sync calls?
- **Method:** the runtime's real `*Sync` calls vs both backends, copies included; 36 synthetic then 54 cases with real JS; four alternating rounds; 243 cross-decodes per browser; Chromium and WebKit.
- **Headline:** 1 MB real-JS gzip with zlib-rs 2.66× / 1.95× (+0.33% bytes); gunzip 1 MB 3.93× / 3.27×; miniz looked best only on synthetic text; raw inflate of random bytes regressed (0.88× / 0.57×). zlib-rs is 150 KB (61 KB gzip).
- **Outcome:** shipped as `RUST_ZLIB`, **on** in 0.1.34 (`zlib-rs/`, `app/zlib-rs.wasm`, background-loaded, pako until ready and for other options): gzip 2-3×, gunzip ~3×; a whole app using zlib at startup and per render showed no freeze.

### worker-ipc
- **Question:** what is the cheapest worker round trip: copy, transfer, SAB + `Atomics.wait`, or SAB + `waitAsync`?
- **Method:** echo between workers, 0 B-1 MiB per direction, owned outputs, six balanced rounds (an earlier unbalanced run kept for the record); Chromium, WebKit, 14 Pro.
- **Headline:** 14 Pro: the blocking SAB wait is fastest (1.7× copy at 4 KiB, 2.2-2.4× at 64 KiB, 4.1-4.3× at 1 MiB); waitAsync 0.52-0.66 ms; transfer slower than copy on the phone when the input must be preserved. Desktop: transfer beats clone at large sizes; waitAsync slow in WebKit.
- **Outcome:** no production change; don't make SWC requests blocking (it would serialize compilation). Led to swc-startup.

### Plans (`.plans/planned/`)
- **001, portable Node runtime sessions (2026-10-04):** an editor or Swift app supplies files, installs, runs a dev command and shows the site through one API. Files/fs sources, SDK sessions, general spawn, browser installer and real Vite (React Router, TanStack) shipped in 0.1.2. Open: a per-session MessagePort in the package API, RepoGo's base64 path, Swift on the session API. Version resolution without a lockfile landed on 2026-10-06 (`resolve.js`).
- **002, dead simple, type-safe runtime SDK (2026-10-05):** one page API for Swift and web (`repogoSpawn` everywhere, `repogoStreamOpen/Read/Cancel` with `binary`, one event emitter), `session.fs` (Node fs/promises names, `FSError`), `bootstrap()`, `session.preview`. Items 0-6 built on the web, uncommitted and unreleased; left: `preview.restart()`, React bindings, a tag + RepoGo pin and an iPhone check. Open: the origin per session, where React bindings live, what applies in RepoGo.
- **003, gaps found (2026-10-06):** reading another in-browser runtime pointed at gaps of ours: shell syntax in scripts (`&&`), the OPFS store for handed-over files, `process.on('exit')`/stdin/the app's own error handlers, loader counters before keeping all loader output. Nothing built.
- **2026-10-06** · SWC transform cache · **Tried:** async SWC results kept in the OPFS store by a hash of source and options (`swc-pool.js` `cache`, `SWC_CACHE`), next-app restarts on the Mac, 5+5 alternating · **Result:** all 384 transforms hit on a restart; WebKit restart 4.04 → 3.15 s, Chrome 2.76 → 2.95 s (within spread) · **Decision:** flag on in the tree, not released; iPhone A/B next · _LOG "SWC transforms kept across starts"_
- **2026-10-06** · SWC transform cache on the iPhone · **Tried:** 0.1.37 vs the same tree with `SWC_CACHE` off, large-next-app in Runtime Lab on the 14 Pro, cold + warm + two restarts, 2+2 alternating · **Result:** restart 8.17 → 7.00 s median (−14%), `GET /` 5.5 → 4.4 s, all 658 transforms hit in ≤76 ms; cold unchanged; store +13 MB · **Decision:** released in 0.1.37, RepoGo pinned (`2c40cb54`); next: Next's 1.4–1.8 s startup on a reopen · _LOG "The SWC transform cache on the iPhone 14 Pro"_
- **2026-10-06** · SWC toolchain and `wasm-opt` · **Tried:** Next 16.3.8's SWC built by us (nightly rustc, Next's release profile) as is and after `wasm-opt` -O3/-O4/-Oz, vs the published `@next/swc-wasm-nodejs`, pools of 1/2/4, Chromium + WebKit (iOS skipped), branch `experiment/swc-wasm-opt` · **Result:** all outputs identical; `wasm-opt` 31.6 → 23.5–24.4 MB but ±1% in Chromium and 4–5% slower in WebKit; published fastest (WebKit large/1 warm 112 vs 126 ms ours) · **Decision:** dropped; keep the published SWC · _LOG "SWC built with another toolchain or `wasm-opt`"_
- **2026-10-06** · Requests to other sites on the web · **Tried:** the iPhone's `/__repogo/node/fetch` protocol (NodeOutbound.swift) answered by a server: `createFetchHandler` in `@repogo/runtime/server`, turned on by `boot({ outbound })`, which hands the runtime a token through `repogoSpawn` · **Result:** a Hono example's `fetch('https://example.com/')` answers 200 in Chromium and WebKit (`Failed to fetch` without it); 169.254.169.254 refused · **Decision:** built, uncommitted; the handler requires `authorize` and refuses private addresses at every redirect; the deployed demo reaches Google Fonts only
- **2026-10-06** · webpack filesystem cache on the phone · **Tried:** `cache.type` filesystem vs memory, large-next-app in Runtime Lab on the 14 Pro, cold + warm + edit + two restarts, 4+4 alternating · **Result:** filesystem 0/4: the web content process died after the first page compiled in 3, no first page in the 4th; memory 3/4 passed (edit 1.66–1.73 s, restarts 6.9–7.1 s), one death at the warm reload · **Decision:** memory stays; the guess is that serializing the cache pushed WebKit's process over its memory budget (unproven); next, catch the termination in Swift and log the app's memory and budget there, then retry with a smaller cache · _LOG "Webpack's filesystem cache on the iPhone 14 Pro"_
- **2026-10-06** · Nuxt example · **Tried:** the Nuxt 4.4.8 starter (the last on Vite 7) with a counter and a Nitro API route, `nuxt dev --no-fork`, in a Node harness over nodefs-serve, then the demo (`/bench/vite/nuxt`) in Chromium and WebKit · **Result:** it hung silently (stdout went to `console.log`, which consola sends back to stdout); then oxc's native addons, `net.createServer` (port probe), zlib's Brotli at load, `/tmp`, Nitro's dev Worker (none in a session given files) and the sockets between the Worker and the dev server. With all fixed: first page 10.9 s Chromium / 15.3 s WebKit, hydrated 0.1-0.4 s later; a save in the editor restarted it (the demo restarted every project without index.html), now HMR: 43 ms Chromium / 97 ms WebKit, state kept (SvelteKit 55 ms, which restarted too); demo suite 40/41 (the personal-site probe's GitHub clone was cancelled) · **Decision:** keep; built, not released: stdio captured at start, `net.js` (servers and connections within the runtime), `http.request` to the runtime's own servers answered directly, `listen(0)`/`listen(path)`, same-thread `worker_threads` without threads, `TMPDIR` in the project, oxc's wasm32 builds installed (JS and Swift) and substituted; iPhone next (oxc asks for 3 × 256 MB of shared memory)
