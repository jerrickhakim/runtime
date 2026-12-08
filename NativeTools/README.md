# NativeTools

Native builds of the compilers the Node runtime otherwise runs as WebAssembly, for an app that chooses to link them.
It's a package of its own, apart from the repo's root `Package.swift`: an app that pins `WebRuntime` by tag never
sees it, and nothing changes for it.

Today it has one tool: **SWC**, with Next 16.3.8's transforms (`experiments/next-swc`, the tuned Rust build). Next's
async transforms go to it instead of SWC's WebAssembly build (`packages/node/app/swc-pool.js` `native`).

## Using it

1. Link the `NativeTools` product (a local package reference to this folder).
2. Before the runtime's page loads, `NativeTools.register(on: webView.configuration.userContentController)`. In an
   app on `NodeSiteHosts` that's its `attach` hook.
3. Add `NativeTools.environment(for: projectRoot)` to the site's environment. It sets `REPOGO_NATIVE_SWC=1` only
   when the project installs the Next version SWC was built from (`NativeTools.nextVersion`).

The runtime uses a native tool only when the page has its handler and the environment asks for it. Anything it can't
send there (no handler, a bridge error) runs in WebAssembly as before.

## Building

SWC's xcframework isn't tracked: `bash ../experiments/next-swc/Scripts/build.sh all` builds it into
`experiments/next-swc/Artifacts` (Apple Silicon, rustup with the pinned nightly, Xcode). `swift test` here checks the
version gate. On the iPad, Runtime Lab's `--native-swc` runs use this package (`apps/lab/project.yml`).

It adds about 26 MiB to an iPhone app (`benchmarks/LOG.md`, `native-swc`). It isn't published as a binary yet, so an
app links it from a local checkout: fine for a Debug build on this Mac, not for a release.
