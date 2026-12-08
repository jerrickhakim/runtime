# Runtime Lab

A standalone iPhone app for repeatable Vite and Next.js runtime experiments: it stages a copy of a desktop project, runs it on a phone with the runtime from this repo, checks the page and records timings. It has its own bundle ID (`app.repogo.runtime-lab`) and sandbox, and links WebRuntime and NodeFS from this repo's package. Desktop projects are read-only inputs.

Run output (staged copies, reports, screenshots) goes to the ignored `.runs/` folder; keep project-specific cases and reports there too.

## First device run

Use a connected, unlocked physical iPhone with Developer Mode enabled. XcodeGen and Xcode are required. Before the first
install:

- Build NextSWC's native framework, which Lab links: `bash experiments/next-swc/Scripts/build.sh all` (needs Rust;
  see [experiments/next-swc/README.md](../../experiments/next-swc/README.md)).
- Set your Apple team for signing: `DEVELOPMENT_TEAM=<team ID>` in the environment, or in `apps/lab/local.env`
  (git-ignored).

Build/install is a separate explicit command:

```sh
bash apps/lab/scripts/install.sh <physical-device-UDID>
node apps/lab/scripts/lab.mjs stage apps/lab/fixtures/vite \
  --checks apps/lab/fixtures/checks.json
node apps/lab/scripts/lab.mjs run apps/lab/.runs/<printed-case-name> --device <device-ID>
```

`stage` compiles a snapshot of the current Node runtime in a temporary directory and copies the current bundler sources and installed bundler assets. Install `packages/node` and `packages/bundler` dependencies beforehand if absent. It never invokes either production runtime-publishing script. This permits before/after runtime versions without rebuilding the harness app.

`run` copies a fresh test case into only the lab's Documents folder, launches only Runtime Lab, waits for its report and copies screenshots/results back. Previous runs remain isolated. The phone must stay unlocked and the lab in the foreground; an interrupted run times out as failed. A run first waits, up to ten minutes, for the phone's thermal state to be nominal (a warm phone is throttled), and reports the wait as a `cooling` event; then it has a ten-minute device timeout, and the desktop waits twenty-one minutes in all. Each run also deletes earlier cases' projects and runtimes from the phone, keeping their results, so the phone doesn't fill up; an earlier case can't be opened again from the home screen. A run with no assertions is **unverified**, never passing.

## Desktop projects

```sh
node apps/lab/scripts/lab.mjs stage /absolute/project \
  --directory apps/web --dependencies --checks /absolute/checks.json
```

A Next app runs `next dev`; any other project with a `dev` script runs it in the runtime as RepoGo does (WebRuntime's `devCommand(for:)`, the case's `node` kind): Nuxt, SvelteKit, Astro, Express and Vite apps among them. A Vite app is built in the page by the bundler instead with `--bundler`, or when it has no `dev` script.

Use `--directory` to select a monorepo member while retaining its workspace root. `--dependencies` copies installed dependencies (including published dist/build directories). Symlinks are materialized only within the supplied project root; escaping links block staging. Alternatively `--install` runs `bun install --ignore-scripts` in the isolated copy. Next needs a matching `@next/swc-wasm-nodejs` package, either in Next's wasm folder or installed at the node_modules level. Missing packages produce a staging blocker. There is no native SWC bridge in this initial harness: Next uses the production WASM/pool path.

Staging excludes env files, environment.json, known credential files, private-key formats, package-manager credentials, git and generated output. It does not infer secrets embedded in arbitrary source code. Copies use fresh folders; source projects are never edited. Runtime dependencies may fetch public packages from esm.sh and applications may make their normal network requests. No account configuration is imported.

Checks are ordered JSON entries, evaluated against the app document (the bundler iframe for Vite):

```json
[
  {"selector":"#counter","text":"Count 0"},
  {"click":"#counter"},
  {"selector":"#counter","text":"Count 1"}
]
```

Choose non-destructive controls. Clicks use DOM `.click()`, not physical touches; this checks handlers/hydration but does not prove gesture behavior. Each assertion has a 30-second timeout. Console errors and uncaught errors fail the phase and remain in the report; inspect them to distinguish framework incompatibility from missing external configuration. The harness does not automatically diagnose that distinction.

Optional `--edits edits.json` applies replacements only to the phone's copied project, triggers the runtime's normal change/reload hook and repeats checks:

```json
[{"path":"src/main.jsx","before":"Runtime Lab","after":"Runtime Lab edited"}]
```

Paths are relative to the workspace root. Pick edits that retain the supplied test controls. A missing replacement marker fails the run. For Next, edits exercise its watcher; for Vite, the files map is refreshed and the existing worker rebuilds.

## Measurements and comparisons

- `cold`: fresh app process, fresh staged project with no .next build cache, a new browser store (persistent, as RepoGo's are, so OPFS works; one per web view per run); includes Next preparation or Vite bundling through assertions.
- `warm`: same runtime process and browser store, full page reload through the same assertions. Errors from the page
  being left (its fetches cancelled by the reload) are kept as `left-page-error` events and don't fail the phase.
- `edit`: file write through rebuild/reload and the same assertions.
- `restart` (Next, `stage --restarts N`): the runtime stopped (`repogoStop`) and started from nothing in a new page on the same browser store, as reopening a project does, through the same assertions; what the first run kept in OPFS is there to read. The lab's server answers NodeFS's `batch` (as RepoGo's does), so the warm list the first run saved is fetched in one request.
- `stage --warm <fetched.json>`: the project starts with an earlier run's warm list (`node_modules/.cache/repogo/fetched.json`), so even the cold start fetches it in one `batch`; without it, staging removes any such list.
- `loadMS` is document-complete elapsed time; `checksMS` includes all waits and scripted interactions. Neither is a generic hydration-complete measurement.
- Reports include raw navigation/paint/resource timings, runtime lifecycle logs, runtime/project/workload hashes, iOS version, device identity (attached by the desktop command), thermal state and screenshots. Missing paint metrics do not mean zero paint cost.

```sh
node apps/lab/scripts/lab.mjs compare before/report.json after/report.json
node --test apps/lab/scripts/lab.test.mjs
```

Comparisons reject failed/unverified runs, different projects/workloads/harness source/build fingerprints/devices/OS versions and mismatched thermal states. Use several alternating before/after runs and compare distributions before claiming a win. CPU sampling and whole-WebKit memory accounting are not implemented; attaching Instruments is a separate measurement step.

## Browser experiments

A folder with an `index.html` and no `package.json` stages as a `static` case: its files are served as they are, cross-origin isolated (COOP/COEP, so SharedArrayBuffer and `Atomics.wait` work), with NodeFS's routes over the folder. The runtime's own files are served cross-origin isolated too, as WebRuntime serves them. Browser experiments run this way (fs-transport did: `node experiments/fs-transport/bench.mjs --phone <device-ID>`; what each experiment found is in `TIMELINE.md`); a page reports results with `console.log`, which the report keeps.

## Fidelity limits

The JavaScript worker, compiler pool, bundler and NodeFS source are shared; the app shell/HTTP forwarder are deliberately independent. This measures runtime behavior on physical iOS, not an app's startup or transport performance. The lab's HTTP adapter does not implement HMR WebSockets, repeated response headers, native SWC. It makes outbound requests with WebRuntime's NodeOutbound, as apps do. Next's production worker already disables its React debug channel; a project's other WebSocket needs can still fail. A new store per run removes browser-cache carryover between runs (earlier runs' stores are deleted in the background), but OS/engine/network caches are not guaranteed cold. Results must retain these qualifications.

Generated app/project/build files and all copied projects/results live under this folder's ignored directories. To remove device test data, delete the **Runtime Lab** app.

## Run several projects

A suite runs sequentially so apps do not compete for phone resources. Paths are relative to the suite file; dependency installs only run when that entry explicitly enables them.

```json
[
  {"project":"/Users/you/Desktop/apps/example","directory":"apps/web","dependencies":true,"checks":"example-checks.json"},
  {"project":"/Users/you/Desktop/apps/another","checks":"another-checks.json"}
]
```

```sh
node apps/lab/scripts/lab.mjs suite /absolute/suite.json --device <device-ID>
```

The summary links each report and continues after staging failures. A staging or transport failure is marked blocked; a reported browser failure is failed. Keep original reports when investigating failures instead of comparing only timings.

Navigation readiness is polled every 100 ms and assertions every 50 ms. End-to-end timings include this quantization and control overhead; use runtime lifecycle spans to investigate smaller changes. The harness source/build hash guards comparisons against an accidental change to the server/NodeFS implementation. Comparing deliberate native harness changes needs a separate controlled experiment. Failure screenshots are best effort if the WebKit process is still available.

## USB installation fallback

When CoreDevice file uploads stall, embed the sanitized staged project in the separate app:

```sh
node apps/lab/scripts/embedded.mjs <staged-folder> <physical-device-ID>
```

This rebuilds and installs only Runtime Lab, launches a fresh case, captures its JSON report over the debug console, and attempts to retrieve screenshots. It leaves the last payload in ignored `Generated/Payload`; move that folder aside before installing an empty harness. Both runners require unchanged staged hashes. Large payload installation and unpacking are excluded from browser phase timings.

Staging supplies matching SWC WASM, and the WebAssembly builds the runtime's installers put beside `lightningcss`, `esbuild` and `rollup` (`lightningcss-wasm`, `esbuild-wasm`, `@rollup/wasm-node`) at their versions. The isolated Bun build resolves dependency symlinks to real paths to avoid bundling a second, unpatched Buffer implementation. Desktop WebKit diagnostics are available with `node apps/lab/scripts/desktop.mjs <staged-folder>` from the repository root; they mutate only the copy's build cache and are not phone benchmarks. Restage before using that copy for cold phone measurements.

Pass `chromium` or `webkit` after the staged folder to select a desktop engine. The desktop harness uses
`repogoMount`, `repogoSpawn` and the streaming response API, and isolates runtime resources as the phone does.
For diagnosis only, append `--next-dev` to bypass the package's dev script and set `INIT_CWD` to its runtime
directory; the report records this adaptation. Optional `case.json` `localStorage` entries seed deterministic
UI preferences before each page load; `knownErrors` lists page errors (by text) that native Node gives too, which
are reported apart instead of failing the run. Reports include browser versions, checks and known harness
limitations; a failed check also saves `failure.html` and `failure.png`. WebSocket upgrades/HMR and the browser
package installer are not covered by this harness.

Two diagnostic flags, recorded in the report: `--settle <ms>` waits after the server starts before the first page
(work a dev server does in the background); `--split-fs-host` serves NodeFS from `localhost` while the site is on
`127.0.0.1`. Without it, WebKit can deadlock: the worker reads NodeFS with synchronous XHRs to the page's host,
WebKit gives a host six connections, and the site's pending requests (each waiting on the worker) can hold them all.
The phone's Lab, whose Swift server answers both, didn't (2026-10-06); RepoGo is untested.

The initial public Next.js compatibility corpus is pinned in `experiments/next-compat/projects.json`.
Clone each pinned revision into `.runs`, stage with `--install --checks <checks.json>`, and run each engine.
Copy an entry's `localStorage` and `knownErrors` into the desktop case if present. Keep the original-script result separate from
`--next-dev` results. Staging may resolve a new dependency graph when Bun cannot read an upstream lockfile;
retain its generated lockfile with the case and report that limitation. Findings are in `benchmarks/LOG.md`.

The harness fingerprint includes its Swift sources, the package's NodeFS and WebRuntime sources, build specification, installer and Xcode version. Signed executable hashes also change with embedded payload signatures, so they cannot identify an unchanged harness for runtime A/B tests.
