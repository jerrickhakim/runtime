# Runtime demo

A Next.js playground for browser-persisted projects: clone a repository or load a sample, edit it, and open its preview. Vite-style frontend apps use the bundler; Next.js, Express, and Hono samples use the Node runtime. RepoGo ships only the Node runtime (the bundler up to 0.1.62), so `NEXT_PUBLIC_DEMO_ENGINE=node` (below) is how the phone runs Vite apps.

## Run

```sh
bun run setup     # at the repo root: packages, the Next example's node_modules, nodefs-serve
bun run dev        # http://localhost:3000
bun run test       # Playwright, in Chromium; starts the dev server when it isn't running
```

Chrome and Safari resolve `*.localhost` to your machine, so the examples need no hosts-file entries.

To run every example on the Node runtime, Vite apps included (real Vite on their `<name>--node` origin rather than the bundler), set `NEXT_PUBLIC_DEMO_ENGINE=node`: `bun run demo:node` at the repo root. Saved Vite projects follow it too.

## Projects and previews

- Open `http://localhost:3000`, clone a repo, or load a sample. Both appear under **Your projects**.
- `lib/projects.ts` exposes one `Project` interface: identity, file paths, reads, writes, baseline/changes, and a snapshot. Git is optional metadata. Existing clones remain in `/repos/owner/name`; samples are imported once under `/projects/name` in the same LightningFS IndexedDB filesystem.
- `ProjectFiles` is the shared snapshot format: `{ "/src/App.tsx": "…", "/logo.png": { "b64": "…" } }`. The editor, bundler, and Node runtime all read the saved working files through this interface.
- The shared `app/components/project-workspace.tsx` saves to IndexedDB before updating Preview. Reloading or reopening a sample keeps your edits. Remove its entry from **Your projects** to import a fresh copy next time. Samples never overwrite the repository's example files on disk.
- Bundled projects get an isolated `project-<id>.localhost` origin. The editor sends the initial snapshot and saved updates to the existing bundler via `postMessage`, checking the sender and origin. esbuild-wasm runs in a worker and fetches npm dependencies from esm.sh.
- A Service Worker on that preview origin caches the saved snapshot and serves static/public assets. Its URL can also open the last saved preview in a separate tab. The editor's IndexedDB files remain the source of truth.
- `proxy.ts` routes preview hosts to `app/site/[name]/[[...path]]` and refuses direct access to those routes on the editor's origin. Existing disk-backed example URLs and benchmark routes remain available.

The runner is detected from the saved root `package.json`: Next.js dependencies use the Node runtime, frontend apps with `index.html` use the bundler, and other apps with a `dev` script (Nuxt among them) use the Node runtime. Cloned Node/Next projects install dependencies in the browser from `package-lock.json`, pnpm v9 `pnpm-lock.yaml`, or `bun.lock`. Next runs with webpack and the matching WebAssembly SWC compiler. Nested monorepo selection and workspace-linked installs are not wired up yet. The bundler does not execute arbitrary Vite plugins; project snapshots have no app-imposed size cap and exclude `.git`, `node_modules`, `dist`, `.next`, and symlinks.

## Express and Hono examples

An example with neither Next.js nor Vite (`examples/express`, `examples/hono`) runs its `dev` script on the Node
runtime the same way: `node src/index.js` or `node src/index.ts` (TypeScript), and the preview shows the server
once it listens. Their packages are installed in the browser first, `npm install` from their `bun.lock` through
the npm registry, so they need no `node_modules` on disk; Next.js still reads its own through NodeFS.

`examples/websocket` is Express with `ws`: the page keeps a WebSocket to `/ws` for a shared todo list, a chat, a
ping and a 64 KB binary echo. Nothing listens on the preview's origin and a Service Worker never sees a WebSocket,
so the runtime's `sw.js` gives the page a WebSocket that, for its own origin, goes through the session page to the
worker's server (`session.js`), as Next's and Vite's HMR sockets do. A socket to another origin is the browser's own.
`tests/websocket.spec.ts` checks it in Chromium and WebKit. On the iPhone, RepoGo relays upgrades through its port
instead (`NodeSockets.swift`).

## Vite 8 and SvelteKit 3

`examples/sveltekit-3` is the `sv create` demo template as it comes: SvelteKit 3 on Vite 8, with `enhanced-img`.
Vite 8 bundles with Rolldown, WebAssembly that runs in threads sharing memory, so its page has to be cross-origin
isolated: a workspace whose project asks for Vite 8 (`needsIsolation` in `lib/project.ts`) reloads itself with
`?isolated=1`, which `next.config.ts` answers with COOP and COEP. The runtime then gives its `worker_threads` real
threads, and the template's images go through sharp's WebAssembly build, in threads too.

`examples/astro` is Astro 7, which brings Vite 8 without the project naming it, so `needsIsolation` and the
runtime's `rolldown.js` count Astro 7 and later as Vite 8. Its compiler (`@astrojs/compiler-rs`) and its Markdown
(`satteri`) are napi-rs WebAssembly, as Rolldown is. The page is rendered on the server with the list its
frontmatter reads, its `<script>` is bundled by Vite, and `src/pages/api/` answers the todo API. Its telemetry is
off (`ASTRO_TELEMETRY_DISABLED`, set by the runtime): it keeps its settings in the home folder, outside the project.

## The Nuxt example

`examples/nuxt` runs `nuxt dev --no-fork` on the Node runtime, as SvelteKit runs Vite: its site is `nuxt--node`. Its
pieces all run in the one page worker. Nuxt's CLI serves the site; Nitro's dev server runs the app in a
`worker_threads` Worker, which runs on the same thread without real threads (`sameThreadWorkers`), and forwards each
request to the server the Worker starts, which `http.request` reaches in the runtime; the Worker loads the app's
modules from Vite over a socket (`net.js`). oxc's parser, transformer and minifier load as WebAssembly (natives.js),
installed from the lockfile, which lists them for wasm32.

It pins Nuxt 4.4.8, the last on Vite 7 (4.5 moved to Vite 8, whose Rolldown needs shared memory between threads), and
`--no-fork` keeps Nuxt from starting its dev server in a child process. Devtools are off.

## Editing

Samples and clones use the same file tree, tabs, editable code, and Changes view. **Save** (⌘S or Ctrl+S) persists a file, then rebuilds its preview. Changes compare a clone with its last commit and a sample with its original imported files. Next.js gets saved files through `writeFile`; Express and Hono restart with the current snapshot.

## Next.js examples

An example whose package.json depends on `next` (`examples/next-app`) runs the way an editor would run it with
`@repogo/runtime` (`packages/runtime`), from `app/components/project-workspace.tsx`:

- The page boots the runtime for the example's origin, `http://<name>.localhost:3000`, and creates a session from
  the example's files. The SDK frames the shipped session page there, hidden, and hands the files over a port.
- Installed packages are read from disk through `/__repogo/node/fs/`: `proxy.ts` sends those requests to a
  `nodefs-serve` started for the example (`lib/nodefs-serve.ts`), the same Swift NodeFS the phone uses, and refuses
  any path outside `/node_modules`.
- `session.spawn('npm', ['run', 'dev'])` starts `next dev` in a Web Worker; on `server-ready` the preview frames
  the origin. The session's Service Worker (the shipped `sw.js`) answers the origin's requests from the session,
  so the example's address also works in another tab while the page runs it.
- The files and Next's output (`.next`) live in the worker's memory, so every start is a cold webpack build.

The demo loads the SDK's build: run `bun run build` in `packages/runtime` after changing it (`bun run setup` does).
Bun links it into `node_modules` as file symlinks, which Turbopack can't read, so `next.config.ts` aliases it to
`packages/runtime/dist` and widens Turbopack's root to the repo. The example needs its own `node_modules`, with
`@next/swc-wasm-nodejs` linked where Next looks for it (its `postinstall` does this).

`next-app` uses Tailwind CSS 4 through `@tailwindcss/postcss`. The runtime can't load native addons, so it loads
`lightningcss-wasm` (a dev dependency, at lightningcss's exact version) in place of lightningcss's native build, and
a JavaScript scanner in place of Tailwind's oxide (`packages/node/src/natives.js`).

### Performance

A Vite example's status line shows its bundler's times: the first build (and esbuild's start, and the time from
the page's load), then each rebuild. The bundler logs each as `bundle {json}` in the console too.
`node scripts/time-vite.mjs [example] [runs]` measures them in fresh Chrome profiles against the running demo: a
cold first build, a warm one with the packages cached, and a rebuild after an edit, with the medians.

Open DevTools on the example page: once the first page loads, the console prints a collapsed **RepoGo runtime
performance** table (`lib/runtime-perf.ts`, fed by the session's `log` event): Next's startup stages, first page,
blocking NodeFS requests, fs calls in the worker, response handling, the SWC pool, and whether the page is
cross-origin isolated. Run `repogoPerf()` in the console to print it again with later requests.

## Runtimes

Both runtimes are served from `Sources/WebRuntime/Runtime`, the files apps ship, not from `packages/`. After changing
`packages/bundler` or `packages/node`, run `bun run ship` at the repo root to rebuild them.

To add an example, add a Vite project folder to `examples/` with a `description` in its `package.json`.
