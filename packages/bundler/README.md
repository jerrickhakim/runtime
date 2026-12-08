# Bundler

Client-side bundler for Vite-style React, Preact, Solid, Qwik, Svelte and Vue apps, built to run
inside an iOS WKWebView: esbuild-wasm with a virtual-filesystem plugin, one worker for every language.

## Testing your own Vite app

```
npm install
npm run check ../my-app    # can this bundler run it? build + real browser + screenshot
npm run dev   ../my-app    # open http://localhost:5173 and edit it live
```

`check` reads the project off disk, builds it, boots it in a headless browser,
and reports whether it mounted, whether React got duplicated, any runtime
errors, and a screenshot at `out/check.png`. It also warns up front about the
unsupported things it can detect (Vite plugins, a Tailwind v3 config). Exit code
is 0 only if the app actually rendered.

You do **not** need `npm install` in the target project — dependencies come from
esm.sh, not `node_modules`. Only `package.json` + source is read.

```
npm run dev     # no argument: the built-in fixture
npm test        # regression suites (33 unit + 20 e2e)
```

`http://localhost:5173/?fixture=tailwind` loads the Tailwind sample instead.

## How it works

```
host origin (:5173)                    sandbox origin (:5174)
┌──────────────────────────┐           ┌────────────────────────┐
│ main.js   editor + tabs  │           │ runtime.js             │
│ worker.js ─ Worker       │  ──post── │  writes <body>         │
│   bundle.js              │   message │  injects <style>       │
│     vfs plugin  (memory) │  ───────► │  appends <script>      │
│     http plugin (esm.sh) │           │  ◄── console + errors  │
│   cache.js (IndexedDB)   │           └────────────────────────┘
└──────────────────────────┘
```

`bundle.js` is the whole bundler and has no DOM, Worker, or network globals —
the caller injects `esbuild`, `cache`, and `fetch`. That is why `test/unit.mjs` can
exercise the exact browser code path under Node.

## Decisions worth knowing

**Two origins, not `srcdoc`.** A `srcdoc`/blob iframe has an opaque origin, so
`history.pushState` and `localStorage` throw — React Router breaks instantly.
The sandbox gets a real origin on a different port, which keeps both working
_and_ keeps user code out of the host. `test/e2e.mjs` asserts this.

**React is pinned to one URL.** Every react entry point maps to a single
`esm.sh/react@19.1.0` URL, and every other package is fetched with
`?external=react,react-dom` so esm.sh emits bare `import ... from "react"`
rather than inlining its own copy. Those re-enter resolution and land on the
same pinned URL. Verified against zustand + react-router together.

**`?dev` on esm.sh.** Without it you get production React: no hook warnings, no
component stacks, no readable errors — precisely what a user on a phone with no
devtools needs. Costs ~2MB of bundle. Paired with esbuild's `jsxDev`.

**No HMR.** Each build makes a fresh iframe. esbuild rebuilds warm in ~220ms, so
a reload is cheaper to ship than a hot-update protocol. The cost is real:
component state resets on every edit. Input is debounced 300ms to soften it.

**Tailwind is compiled in the page, not at build time.** It is a PostCSS plugin,
which we can't run. v4 ships a second implementation, `@tailwindcss/browser`,
that compiles inside the document and discovers class names by scanning the live
DOM — no config file, no `content` globs, no build step. So the bundler pulls
Tailwind entry stylesheets _out_ of the esbuild graph (`twCss`) and the sandbox
hands them to that engine instead. esbuild never sees `@import "tailwindcss"`,
which it would otherwise try to fetch from esm.sh.

The engine resolves `tailwindcss*` imports from its own bundled copies and
throws on anything else, so the entry sheet is flattened first: local `@import`s
inlined, remote ones dropped, `@plugin`/`@config` stripped. v3's
`@tailwind base/components/utilities` directives are rewritten to the v4 entry
import, so v3 projects still get utilities — but a v3 `tailwind.config.js`
(custom theme, plugins, safelist) is never read, and `check` says so.

Because discovery is a `MutationObserver` over rendered DOM, classes React
produces at runtime work, but a class that never reaches the DOM never gets
generated. Tailwind's own Play CDN makes the same trade.

`@apply` in a stylesheet that doesn't itself import Tailwind needs
`@reference "tailwindcss";` at the top of that file — v4 requires this in a real
build too, and without it the `@apply` silently survives into the output doing
nothing.

**Your own plain CSS beats every Tailwind utility.** v4 emits utilities into
`@layer utilities`, and unlayered CSS outranks _any_ layer regardless of source
order or specificity — so `.read-the-docs { color: #888 }` in an ordinary
`App.css` wins over `text-red-600`. This surprises everyone, it is not something
this bundler introduces, and a real `vite build` does exactly the same thing.
Fix it the way you would in any v4 project: drop the competing rule, or reach
for the important modifier (`text-red-600!` — trailing `!`, not v3's leading
one). Deliberately not papered over: making utilities win here would mean the
preview and a real build disagree, which is the one thing this sandbox can't do.

**JSX belongs to a framework, and guessing costs more than asking.** esbuild's
automatic runtime has exactly one import source, so a hardcoded `react` does not
degrade a Solid or Preact app — it silently builds the wrong one. Solid's
`render()` then reports `Unrecognized value. Skipped inserting` and Preact's
renders nothing at all, with no error. The framework is read from tsconfig's
`jsxImportSource` (every Vite starter for both sets it) and falls back to the
dependency list. Preact additionally aliases `react`/`react-dom` to
`preact/compat`, so a dependency that imports React binds to the same renderer
instead of pulling in a second one.

**Solid is compiled, not configured.** Its JSX is a compile target — the Babel
preset turns each element into cloned template DOM plus fine-grained effects.
Pointing esbuild's runtime at `solid-js` produces an app that builds, mounts and
then never updates, which is worse than a failure. So Solid gets what Svelte and
Vue get: `@babel/standalone` + `babel-preset-solid` fetched from esm.sh at the
project's own version and run in the load hook. esbuild strips the TypeScript
first and hands Babel the JSX. ~3MB on the first build, cached after, and only
for a project that actually uses Solid.

**Qwik runs its real optimizer, in wasm.** `$()` is not a function call, it is a
marker the Qwik optimizer rewrites into a QRL; JSX that reaches the browser
without that pass throws `Optimizer should replace all usages of $()` on first
render. The optimizer is a Vite plugin around a Rust binary — but it also
publishes a wasm-bindgen build, and `createOptimizer({ binding })` accepts that
binding directly, skipping the plugin and its platform detection.

Two things make it fit a single-file bundler. `entryStrategy: 'inline'` emits
`inlinedQrl` in the same module instead of splitting every QRL into its own
chunk fetched by URL, which would need a dev server or a manifest — that gives
up Qwik's lazy per-interaction loading, which a one-bundle preview could never
have delivered anyway. And qwikloader, which Vite injects into the HTML, rides
in as an import on the entry: it installs `document.qwikevents` before
`render()` pushes each `on:` event onto it. Without it the app renders and then
ignores every click — quieter than the error it replaces.

**Svelte and Vue components compile in the worker, at the project's own
version.** `.svelte` and `.vue` are not JavaScript, so esbuild can't load them;
the compiler (`svelte/compiler`, `@vue/compiler-sfc`) is fetched from esm.sh and
run in the `onLoad` hook. The version comes from the project's `package.json`
and is passed to esm.sh as the range it was written as — the compiler and the
runtime are asked for the same string, so they can never disagree. That matters
more here than it does for React: compiled component output calls straight into
its runtime's internals, and a Svelte 4 component against `svelte@5/internal`
fails in ways that read as a bug in the user's code. `svelte` and `vue` also
joined the `?external` list, so `vue-router` and friends bind to the app's copy
instead of shipping a second runtime.

**Path aliases are read, not executed.** `@/components/Button` is extremely
common and would otherwise fail instantly. `tsconfig` `paths` is parsed properly
(merging `tsconfig.app.json` etc., since Vite's template splits them and leaves
the root file as bare `references`). `vite.config` `resolve.alias` is _best
effort_ — a regex over the three common spellings, because the config is code we
won't run. If an alias resolves oddly, mirror it into tsconfig `paths`.

## What is not supported

- **`vite.config.ts` is not executed.** Vite plugins do not run; only
  `resolve.alias` is scraped. The template's config just adds Fast Refresh, so
  ignoring it costs Fast Refresh and nothing else. `@tailwindcss/vite` is fine
  to ignore (see above), but `vite-plugin-svgr` and friends need per-plugin
  work.
- **Tailwind v3 config files.** `tailwind.config.js` is not read — no custom
  theme, plugins, or safelist. The directives themselves do work.
- **`svelte.config.js` preprocessors.** Same reason as `vite.config`: it is code
  we don't run. `<script lang="ts">` is handled (esbuild transforms it before the
  compiler sees it), but `<style lang="scss">` and custom preprocessors are not.
- **SvelteKit / Nuxt.** Frameworks, not plugins — routing, SSR and their own
  build steps are out of scope. Plain Vite + Svelte and Vite + Vue both work.
- **Qwik 2 (`@qwik.dev/core`).** The renamed, not-yet-stable package ships a
  different optimizer than the one loaded above. Qwik 1 (`@builder.io/qwik`)
  works; Qwik 2 fails up front saying so.

## Served by the demo; no longer on the iPhone

Apps no longer ship this bundler: from 0.1.63 the WebRuntime package leaves it out (14.4 MB) and RepoGo runs Vite apps
with real Vite in the Node runtime. 0.1.62 is the last tag that ships it; to bring it back, revert the commit that
moved its build to `dist/` here, and RepoGo's that removed it.

`bun run bundle` copies the runtime (this folder's `boot.js`, `host/`, `sandbox/`, plus `esbuild.wasm`, esbuild's
browser module and `@tailwindcss/browser` from `node_modules`) into `dist/`, with a `version` file holding a hash of
those files (`bun run ship` at the repo root does this and the Node runtime). The runtime is served as immutable
under `/__repogo/bundler/<version>/`, so a changed runtime arrives at a new URL; ship after any change here, and
commit `dist/` with it.

The demo (`apps/demo/lib/site.ts`) serves a Vite project at the root of the site's own origin, as apps did:

- `/index.html`: the project's page with its `<script type="module" src>` and any CSP `<meta>` removed, plus
  `<script type="application/json" id="__repogo_boot">` and `boot.js`.
- `/__repogo/bundler/<version>/*`: this runtime, from `dist/`.
- `/__repogo/files`: the project's sources as a JSON map (`"/src/App.tsx": "…"`, binary as `{ "b64": "…" }`).
- `/__repogo/sandbox`: the page the built bundle runs in, same origin.

`boot.js` fetches the sources, builds them in a worker and posts the result into the sandbox frame.
`window.__repogoReload()` rebuilds in the warm worker.

**Unmeasured risk:** memory. esbuild-wasm plus a dev-React graph in a WKWebView on an older iPhone is real pressure
against jetsam, and the ceiling has not been measured on a device.
