# Node runtime

A Node-compatible runtime that runs in a Web Worker in the browser, built one module at a time. On iOS it runs in a
WKWebView, the only place there with JIT and WebAssembly. `app/` holds the page and worker that start `next dev`
in it; `bun run ship` at the repo root builds both into the WebRuntime package. The runtime's modules are in `src/`,
the tests in `test/`.

- `runtime.js`: `createRuntime({ send, sendAsync })` gives fs, process, the built-ins and CommonJS `require`
  (`module.js`, Node's resolution). The worker loads it bundled as `dist/runtime.js` (`bun build`).
- `builtins.js`: Node's built-in modules. Node's own `path` and `querystring` (`vendor/node-lib.js`, from
  `scripts/vendor-node.mjs`), the `buffer`, `events` and `punycode` ports, and shims for util,
  async_hooks, os, url, tty and constants. `crypto.js` (random functions, hashes, HMACs), `child-process.js`,
  `vm.js` and `timers.js` hold the larger ones. The rest load and throw when used.
- `http.js`: server-side `http`. A framework's handler gets Node's IncomingMessage and ServerResponse, and
  `runtime.http.dispatch(server, request)` serves one request at a time. Next's own server runs this way
  (`test/next.js`). `dispatchStream` returns headers and a pull-driven `ReadableStream` before the handler ends;
  `dispatch` collects that stream for callers that need a complete body.
- `stack.js`: V8's stack trace API, for WebKit.
- `memory.js`: a writable layer over the read-only transport. Writes stay in memory, and the project on
  disk isn't changed. `fs-write.js` (writes, file descriptors) and `fs-streams.js` (Read/WriteStream,
  opendir) build Node's write API on it.
- `zlib.js` (over pako, with Rust for the one-shot calls: see "Rust modules" below), `http.js` (server and client), and `child-process.js` (Node scripts in a child runtime,
  with IPC for fork).
- `natives.js`: native addons and what loads in their place: lightningcss's WebAssembly build, and a
  JavaScript stand-in for Tailwind's oxide Scanner (its output matches native Tailwind's).
- `fs.js`: Node's `fs` (`statSync`, `lstatSync`, `readdirSync`, `readFileSync`, `realpathSync`,
  `existsSync`, `accessSync`, their callback forms and `fs.promises`). It takes its transport as a
  parameter, so the same code runs in the worker and in tests.
- `cached.js`: wraps a transport so most calls never leave the worker. One `tree` request carries every
  entry's metadata. Reads arrive many files at a time, as a package (`pack`) or a folder (`pack-folder`).
  With `root: '/node_modules'` it asks about that folder only, for a session whose sources are handed over.
- `files.js`: the transport for a project handed over as files (`repogoStart(env, dir, token, { files })`):
  memory.js over an empty root, with `/node_modules` from a `dependencies` transport. The editor's
  `write` and `remove` reach fs.watch at once (`repogoWrite`, `repogoRemove`).
- `app/host.js` is the page script for RepoGo's hidden web view (`host.html`) and for a session's page
  (`session.html`): `repogoMount`, `repogoRead`, `repogoStart`, `repogoRun`, `repogoSpawn`, `repogoServe`, `repogoWrite`,
  `repogoRemove`, `repogoChanged`, `repogoStop`. Streaming callers use `repogoServeStream` (web streams) or
  `repogoStreamOpen`, `repogoStreamRead`, `repogoStreamCancel` (the Swift bridge).
  `repogoSpawn('npm', ['run', 'dev'])` runs a command line: the worker
  resolves it against the project's package.json with `@repogo/runtime`'s `commands.ts` (bundled through
  `src/bundle.js`), so the app and the SDK run the same commands. `app/session.js` takes `@repogo/runtime`'s calls over a port; `app/sw.js` serves a
  session's origin from it.
- `src/terminal/`: a terminal's worker, bundled into `dist/terminal.js` and shipped as `terminal.js`. host.js's
  `repogoTerminalOpen` starts one per terminal and hands it a port to the session's held files. It takes keys
  (`repogoTerminalInput`) and sends ANSI text (`terminalOutput`), as a PTY does. Its shell is just-bash on the held
  files (`files.js` there, through `port-files.js`), with a line editor (`line.js`). Its runtime commands are
  host.js's exec processes (`commands.js`), so Ctrl+C ends only theirs. `test/terminal.test.mjs` runs it under Node.
- `install.js`: `npm install` in the browser for handed-over files: what `package-lock.json`, pnpm v9 `pnpm-lock.yaml`, or `bun.lock` lists,
  from the registry, integrity-checked, cached (Cache API), unpacked into `files.js` (`place`). Adds the
  WebAssembly builds the runtime loads in place of native code; install scripts produce warnings and do not run (`repogoInstall`). pnpm snapshots are hoisted with nested placements for version/peer conflicts.
- `mount.js`: a transport with the project under `/project` instead of `/`, which `node` runs use: chokidar
  (Vite's watcher) mistakes a project at the root for deleted and re-added files, and restarts Vite without end.
- Real Vite (7) runs: `natives.js` loads esbuild as esbuild-wasm's browser build in this thread, its Go code
  reading files through the runtime's fs (`goFS`) and its builds' output written through it, and Rollup's parser
  from `@rollup/wasm-node`; the installer adds both. `dns.lookup` answers loopback names, `net.isIP` is real.
- Where a site's files come from is `repogoStart`'s fourth argument (or `repogoMount`'s): nothing (the site's own NodeFS routes, as
  RepoGo serves them), `{ fs: { url } }` (NodeFS routes elsewhere), or `{ files, dependencies: { url } | true }`.
- `loopback.js`: the worker's transport. Sync calls are synchronous XHRs to the site's own
  `/__repogo/node/fs/<op>?path=` routes; async calls use `fetch`.
- The routes are `NodeFS` in `Sources/NodeFS`: `stat`, `lstat`, `readdir`, `read`,
  `realpath`, `tree`, `pack` and `pack-folder`, answered in Node's shapes, with the errno name as the error. The runtime's `/` is the site
  root, and no path leaves it.

## Rust modules (WebAssembly)

Some hot paths run as Rust compiled to WebAssembly, each crate in its own folder here:

| Crate | Built to | Used by | Flag | Falls back to |
|---|---|---|---|---|
| `zlib-rs/` (flate2 + zlib-rs) | `app/zlib-rs.wasm` (150 KB) | zlib's one-shot calls: `gzipSync`, `gunzip`, `deflateSync`, `inflateRawSync`… | `RUST_ZLIB` in `src/zlib.js` | pako |
| `sha256-rs/` (RustCrypto sha2) | `app/sha256.wasm` (19 KB) | `crypto.createHash('sha256')` | `RUST_SHA256` in `src/crypto.js` | @noble/hashes |
| `buffer-rs/` (SIMD + simdutf8) | `app/buffer.wasm` (12 KB) | `buffer.isAscii`, `buffer.isUtf8` | `RUST_BUFFER` in `src/buffer-rust.js` | JS byte scan / TextDecoder |

`src/wasm.js` fetches and compiles a module in the background the first time it's needed, from beside `runtime.js`
(`new URL('./<file>.wasm', import.meta.url)`). Calls never wait for it: until it's ready, and wherever WebAssembly
or `fetch` is missing, the JavaScript answers. zlib options other than `level` and `chunkSize` (windowBits, strategy,
a dictionary…) and HMACs stay on the JavaScript. zlib streams use the engine's CompressionStream instead. Set a flag
to `false` to turn its module off.

`RUST_BUFFER` defaults to `true`. Only validators use it, for inputs from 4 KiB through 1 MiB; smaller and larger
inputs stay in JavaScript. The adapter copies bytes into reusable Wasm scratch space capped at 1 MiB. Obvious
invalid first bytes return immediately. Missing or invalid Wasm, including engines without SIMD, leave the JS
fallback active. Buffer allocation, encoding, copying, searches and comparisons retain their existing implementations;
the experiment did not establish consistent wins for replacing them. See the
[Rust Buffer finding](../../performance/findings/wasm-buffer.md) for evidence and the
[FastBuffer finding](../../performance/findings/buffer-pooling.md) for subsequent JS allocation work.

**Convert the Rust to WebAssembly.** Once, install the target: `rustup target add wasm32-unknown-unknown`. Then,
after changing a crate:

```sh
bun run wasm                                   # at the repo root: builds every crate into app/<name>.wasm
node --test test/zlib-rs.test.mjs test/sha256-rs.test.mjs test/buffer-rs.test.mjs  # in packages/node: compare against Node
```

`bun run wasm` runs `scripts/wasm.mjs`: `cargo build --locked --release --target wasm32-unknown-unknown` in each crate
(opt-level 3, LTO, `panic = abort`; `buffer-rs` adds `+simd128`), then copies the result into `app/`. The `.wasm` files are committed, so
`bun run ship`, the tests and the apps don't need Rust; only someone changing a crate does. A new crate goes in
`scripts/wasm.mjs` (crate → file) and `scripts/app-runtime.mjs` (the files shipped beside `runtime.js`).

After `bun run ship`, run `node packages/node/test/buffer-rs.browser.mjs` from the root. It checks the shipped
runtime in Chromium and WebKit, verifies calls reach Rust, and tests missing/invalid Wasm fallback. The Node
tests additionally cover the disabled source flag, byte offsets, malformed UTF-8 and Node's input/error semantics.

**Ship it to the web.** `bun run ship` copies the `.wasm` files into `Sources/WebRuntime/Runtime/node/` beside
`runtime.js`. Anything that serves that folder at `/__repogo/node/runtime/` gets them: the demo
(`apps/demo/lib/node-site.ts` reads the folder on each request, so reload the page; no restart), and any site using
`@repogo/runtime`, which must serve the `.wasm` files from the same folder as `runtime.js`, ideally as
`application/wasm`. A missing file isn't an error: the runtime keeps answering in JavaScript.

**Ship it to RepoGo.** The same files reach the phone in the WebRuntime package (`.copy("Runtime")`), and
`NodeSites` serves them at `/__repogo/node/runtime/` as `application/wasm`. Release as for any runtime change: `bun
run ship`, `bun run ship:check`, commit the shipped files (the `.wasm` in `Sources/WebRuntime/Runtime/node/`
included, and those in `app/`), tag `X.Y.Z`, push, then bump the pin in RepoGo (`RepoGit/Package.swift`, the
Xcode project and both `Package.resolved` files) and `bun run ios-deploy:14pro` from RepoGo's root.

**Check it's in use.** In the runtime's worker, `performance.getEntriesByType('resource')` lists
each `.wasm` once something has called it. Each module is fetched only on its first eligible call, including
Buffer validation within the size limits above. Measurements are in `benchmarks/LOG.md` ("Rust zlib and SHA-256 in the
runtime").

## Testing

```
npm run unit                  # the runtime under Node with in-memory transports (test/*.test.mjs)
node test/e2e.mjs --node      # fs.js against the real Swift routes (nodefs-serve), each call through curl
node test/e2e.mjs             # the same in a worker in the system's WebKit (WKWebView); run from Terminal
node test/e2e.mjs --chromium  # the same in Playwright's Chromium (bun install first)
node test/e2e.mjs --sim       # the same in Mobile Safari on the booted iOS simulator
node test/e2e.mjs --sim --walk <a Next app>   # walk a whole project, timed against Node
```

Add `--cached` to any of them to go through `cached.js`.

```
node test/e2e.mjs --sim --cached --modules <a Next app>
```

```
cd /tmp && cp -cR <a Next app> app && cd app && npx next build
node test/e2e.mjs --sim --cached --next /tmp/app
```

This starts Next's server on that production build inside the runtime, requests a few pages, and compares
each with Node serving the same build.

`--tailwind <folder>` compiles its `src/app/globals.css` with `@tailwindcss/postcss` and compares it with
native Tailwind; it needs `lightningcss-wasm` (same version as lightningcss) in the project's node_modules.

`--next-dev <folder>` runs `next dev --webpack` there instead, compiling each page on its first request. SWC
runs as WebAssembly: put `@next/swc-wasm-nodejs` (same version as next) at
`node_modules/next/wasm/@next/swc-wasm-nodejs`.

To see it in a browser, serve the build and open the browse page (Safari, at 127.0.0.1 so the Service
Worker is allowed):

```
nodefs-serve --root /tmp/app --static packages/node --port 5300
open http://127.0.0.1:5300/test/browse.html
```

Next runs in the page's worker, and `browse-sw.js` hands the frame's requests to it.

The `--modules` run renders React from the project's node_modules, then requires every package with our runtime and with
Node and prints how many resolve and load the same. Every miss is written to a JSON file in the temp folder.

`test/e2e.mjs` builds a folder with files, links (one leading out of the folder), a binary and a 1 MB file.
It runs every case in `test/cases.js` through our fs and through Node's own fs on that folder, and fails on
any difference: results, error codes, errno, syscall, path and message. The browser runs also time sync
calls from the worker.

Desktop browsers need a logged-in GUI session. In an agent's shell, WebKit and Chromium abort at launch;
`--sim` and `--node` work there.

To look at it in Safari, run `nodefs-serve --root <folder> --static packages/node`
(`swift run nodefs-serve …`) and open
`http://127.0.0.1:<port>/test/page.html`.

## Compatibility notes

- **Sucrase patch.** `patches/sucrase@3.35.1.patch` lets a bare `yield` end before a comma. Next 16's bundled
  `@vercel/og` uses this valid syntax in Satori (`let [left, top] = yield, ...`), which unpatched Sucrase rejects
  while converting ESM to CommonJS. Both entry points are patched so tests and the browser bundle agree;
  `bun install --frozen-lockfile` applies it.
  The patch also preserves function-scoped `var` bindings in `for` loops when they shadow imports. Without it,
  rehype-prism-plus returns an imported function instead of its local array and Contentlayer cannot generate MDX
  documents. `node --test test/import-shadow.test.mjs` compares the reduced cases with native Node;
  after shipping, `node test/import-shadow.browser.mjs` checks Chromium and WebKit against native ESM.
- **`url` and `stream/web`.** The legacy URL API follows Node's query-string semantics, which Next 15's routing
  relies on. `stream/web` exposes the browser's stream constructors, BYOB readers included.
- **VM.** Next 15 middleware needs script-level functions and `var` bindings to survive between evaluations.
  `vm.js` hoists those declarations onto the context using parsed source ranges. It's a compatibility
  adapter without separate realms, not a security sandbox.
- **React's debug channel.** Next 16 turns on `experimental.reactDebugChannel`, whose records arrive over the HMR
  WebSocket. The app accepts that socket but doesn't forward Next's debug stream, so hydration would wait forever.
  The worker turns the option off before starting Next; the records stay in the Flight response.
- **Early `process`.** `browser-process.js` sets up a minimal `process` before browserified dependencies run;
  the project's `process` replaces it during worker setup.
- **Workspaces.** The app opens a Next app inside a workspace (package.json `workspaces`): the worker's cwd is
  the member, and NodeFS mounts the workspace so shared sources resolve. Installs link workspace packages and
  extract repository-local `file:*.tgz` archives. Turbo tasks, lifecycle and build scripts don't run, so shared
  packages must ship usable source or built files. pnpm-workspace.yaml, `file:` folders and lockfile parity
  aren't supported.

## Logs

- `lifecycle` logs split worker startup into: start message, runtime created, SWC pool set up, Next loaded,
  configuration loaded, Next constructed, prepared. Filesystem counters are cumulative: `filesystem:*` counts
  calls above the memory and cache layers, `loopback:*` the requests that reach the transport.
- Request logs separate the runtime's HTTP queue, handler time, base64 encoding, the worker round trip and
  forwarding. They're nested spans, so they don't add up. SWC's WebAssembly transforms are inside handler time.
- `node-performance` records each page's navigation timing, first contentful paint, script counts and bytes,
  load and first-input delay. A root React effect can call `performance.mark('repogo:hydrated')` to mark
  hydration. Zero fields can mean the browser didn't measure them. No URLs, contents or variables are logged.

## Streaming responses

Next's Suspense HTML and Express/Hono response bodies stream through the worker as they are written. Browser
sessions pull chunks over their Service Worker port; HTML script injection buffers only the opening markup and
preserves UTF-8 sequences split across chunks. The worker transfers dedicated byte buffers of at most 64 KB.
The Node response's 64 KB web-stream queue applies backpressure to producers that honor `write()`/`drain`.
Cancellation closes the response and releases its request slot; errors after headers fail the body stream.

Swift uses the same protocol through `NodeSiteResponse.openStream`, with base64 for each bounded chunk.
`SiteResponse.stream` is a pull-driven `NodeResponseStream`: a consumer sends `head`, calls `next()` after sending
the previous chunk, wraps nonempty bytes with `SiteResponse.chunk`, and writes `0\r\n\r\n` on normal completion.
On failure it closes without that final chunk. On disconnect it must cancel its task and the stream. Runtime Lab
and RepoGo's LocalSites consumer have this integration; RepoGo needs the matching WebRuntime release/pin.
The buffered `repogoServe` API remains available.

Requests within a runtime are still serialized to protect the AsyncLocalStorage shim. A long-lived SSE response
therefore occupies the request slot until ended or cancelled; general concurrent request contexts are not solved
by streaming. No SharedArrayBuffer or cross-origin isolation is required for this response transport.

The Next sample shows a Suspense fallback before a section delayed by 2.5 seconds. Express and Hono each offer
`/api/stream`, five NDJSON records half a second apart, with Stream/Stop controls. Browser tests assert incremental
arrival and cancellation, and run on Chromium and WebKit:

```sh
cd apps/demo
bun x playwright test tests/streaming.spec.ts
```
