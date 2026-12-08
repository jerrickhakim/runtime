# Runtime

**An experiment:** running Vite and Next.js apps in the browser, with no server running the app. A project's code runs in the page that shows it: on an iPhone in a `WKWebView`, and on a desktop in Chrome or Safari.

- **Vite apps** run real Vite (`npm run dev`) on the Node runtime. The demo can still build them in the browser with the bundler (esbuild compiled to WebAssembly) in a sandboxed frame; it shipped to apps up to 0.1.62.
- **Next.js apps** run `next dev` inside a Web Worker on a Node.js runtime written for the browser. Next compiles with SWC's WebAssembly build. The runtime reads the project's files over HTTP from NodeFS.

RepoGo uses this package to run projects on the iPhone. It's experimental: expect projects that don't run. Next.js edits update the page in place through Next's own HMR (`.claude/skills/next-hmr`).

## What's here

| Path | What it is |
| --- | --- |
| `packages/runtime` | `@repogo/runtime`, the TypeScript SDK: boot a runtime for an origin, create a session from files or a NodeFS URL, `bootstrap()` (install, then dev), `session.fs`, `session.preview`, dispose. The demo uses it; not published |
| `packages/node` | The Node.js runtime for the browser: `fs`, `module`, `http`, `process` and the rest, plus the page and worker that run `next dev` (`app/`) |
| `packages/bundler` | The in-browser bundler for Vite apps (React, Preact, Solid, Svelte, Vue, Qwik), built into its `dist/` for the demo; no longer shipped to apps |
| `Sources/NodeFS` | The file routes the Node runtime reads and writes a project through (`/__repogo/node/fs/`) |
| `Sources/nodefs-serve` | NodeFS over loopback HTTP, for the desktop tests and the demo site |
| `Sources/WebRuntime` | The Swift an app uses to serve both runtimes to a site's web view: package installs, Next.js routing, outbound requests, WebSockets. `Runtime/` holds the built runtimes it ships |
| `apps/demo` | A Next.js site that runs the examples in your browser, each on its own origin: Vite apps (React, Tailwind, Vue, Svelte) built by the bundler, and a Next.js app running `next dev` on the shipped Node runtime |
| `apps/lab` | Runtime Lab: an iPhone app that stages a desktop project, runs it on a phone and records timings |
| `benchmarks/micro` | The performance workbench: every Node API timed in Node, Chromium, WebKit and on the iPhone (`bun run bench:apis`) |
| `performance/INDEX.md` | Start performance work here: explored ideas, current conclusions, evidence scope and reasons to revisit them; one record per idea in `performance/findings/` |
| `TIMELINE.md` | What was tried, what it gave and what was decided, release by release, and what each `experiments/` folder found |
| `benchmarks/LOG.md` | Every benchmark with its commit, engines and conditions (the raw `.json` beside it stays local) |

## Use it from a web page

`@repogo/runtime` (`packages/runtime`) runs a project in the page: install and dev server, files, and a preview that
updates in place as you edit. Its README has the whole API.

```ts
import { boot } from '@repogo/runtime'

const session = await boot({ origin: 'https://preview-1.example.com' }).create({ files })
await session.bootstrap({ preview: '#preview' })        // `bun install`, then `bun run dev`, shown in #preview
await session.fs.writeFile('app/page.tsx', edited)       // HMR updates the page
```

The origin serves the shipped runtime at `/__repogo/node/runtime/` (`Service-Worker-Allowed: /` on `sw.js`), as the
demo's `lib/node-site.ts` does.

## Use it from an app

Add the package and link `WebRuntime`:

```swift
.package(url: "https://github.com/jerrickhakim/runtime.git", exact: "0.1.71")
```

`RuntimeFolders.node` is the shipped runtime. `NodeSites` serves a Next.js site's runtime, files and requests. The page API (`repogoSpawn`, `repogoStreamOpen`/`Read`/`Cancel`, the socket calls, `repogoChanged`, `repogoStop`) is in `packages/node/app/host.js`; the SDK's session page calls the same functions. The terminal's (`repogoTerminal*`) is `NodeSiteHosts.terminals` (`NodeSiteTerminals`), which RepoGo's terminal screen uses for a project on the runtime; on NodeFS it reads the project, refuses writes and runs installs, not processes yet: [plans/terminal.md](plans/terminal.md).

## Develop

```sh
bun run setup        # install every package, build the SDKs and nodefs-serve; stops at the step that fails
bun run test         # every suite, with a summary; `bun run test node bundler` runs just those
bun run check        # before a commit: the tests, the browser suites, the notices, the shipped runtimes
bun run demo         # the demo site at http://localhost:3000
bun run test:demo    # the demo's Playwright tests, Chromium and WebKit

bun run ship         # build both runtimes into Sources/WebRuntime/Runtime (`ship:check` fails if they're stale)
bun run wasm         # build the runtime's Rust crates to WebAssembly in packages/node/app; see its README
bun run notices      # rewrite THIRD_PARTY_NOTICES.md from what the runtimes bundle (`notices:check`)

bun run bench        # every example, cold and warm, in Chromium and WebKit
bun run bench:apis   # API microbenchmarks: Node, Chromium, WebKit or the iPhone; saves raw samples
bun run repos        # Node's source at the version the runtime reports, in .repos/node (not committed)
```

Node's own tests (`test/parallel` from `.repos/node`) run in the runtime by category, after this Mac's Node as a
baseline: `cd packages/node && bun run node-suite path buffer [--browser webkit]`. It runs the shipped runtime, so
`bun run ship` first; results go to `benchmarks/<date>_<time>_node-suite-<browser>.json` and the counts to
`benchmarks/LOG.md`.

The suites are `swift`, `node` (the runtime), `bundler`, `sdk`, `git` and `micro` (the benchmark harness);
`bun run check` adds `node-browser` and `bundler-browser` (Chromium and WebKit; they open windows), `notices` and `shipped`.

A runtime change is complete when its shipped files are committed: run `bun run ship`, commit, tag, then bump the tag in the app.

Parts of the Node runtime are Rust compiled to WebAssembly (zlib's one-shot calls, SHA-256, more in progress). `bun run wasm` rebuilds
them (needs `rustup target add wasm32-unknown-unknown`), and `bun run ship` ships them beside `runtime.js`, to the
web and to RepoGo alike: see "Rust modules" in [packages/node/README.md](packages/node/README.md).

To work on an app and this package together, point the app at your local folder (`swift package edit`, or drag the folder into the Xcode project).

For API benchmark filters, saved-run comparisons, coverage and the optimization workflow, see
[the performance workbench](benchmarks/micro/README.md).
Before proposing an optimization, read the [performance findings](performance/INDEX.md). Add new findings with
[the template](performance/TEMPLATE.md); keep measured results in `benchmarks/LOG.md` and decisions in `TIMELINE.md`.

## License

MIT; see [LICENSE](LICENSE). The shipped runtimes bundle third-party code under its own licenses, listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Run `bun run notices` after changing the runtime's dependencies.

To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md); to report a vulnerability, [SECURITY.md](SECURITY.md). What has been tried and
decided so far is in [TIMELINE.md](TIMELINE.md).
