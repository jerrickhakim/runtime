# Contributing

The runtime is an experiment that ships: RepoGo pins it by tag and runs it on iPhones. A change is done when it
works in WebKit as well as Chrome, its shipped files are committed, and what it measured is written down.

## Setup

You need [Bun](https://bun.sh) 1.3, Xcode 26 or a Swift 6.2 toolchain (the package targets macOS 26 and iOS 26),
and for the demo's tests Playwright's browsers (`cd apps/demo && bunx playwright install chromium webkit`). Rust
with `rustup target add wasm32-unknown-unknown` is only needed to rebuild the WebAssembly modules (`bun run wasm`).

```sh
bun run setup      # install every package, build the SDKs and nodefs-serve
bun run test       # every suite with a summary; `bun run test node` runs one
bun run check      # before a commit: the tests, the browser suites, the notices, the shipped runtimes
bun run test:demo  # the demo's Playwright tests, Chromium and WebKit
```

`README.md` says what each folder holds; `packages/node/README.md` walks through the runtime's modules.

## Making a change

- **Match the code around it.** Two spaces, no semicolons in JavaScript and TypeScript. The runtime itself is plain
  JavaScript; TypeScript is for the SDK's public API (`packages/runtime`).
- **Test on WebKit, not just Chrome.** The phone runs the runtime in WKWebView, where error messages, `self`, and
  what a page may do without cross-origin isolation differ. The demo's tests run both engines.
- **Ship the runtime with the change.** `Sources/WebRuntime/Runtime` holds the built runtimes that Swift packages
  pin, so they're committed: run `bun run ship` and commit what it changes. `bun run check` fails when they're
  out of date.
- **A change to the page API ships with its Swift side.** `packages/node/app/host.js` and
  `Sources/WebRuntime/NodeSiteHosts.swift` change in the same commit.
- **New dependencies:** run `bun run notices` and commit `THIRD_PARTY_NOTICES.md`. Only permissive licenses (MIT,
  ISC, BSD, Apache-2.0, Zlib) can go into the shipped runtimes.

## Performance work

A speedup is a claim about a commit, an engine and a device. Record every benchmark in `benchmarks/LOG.md`: the
commit (with `+wt` if the tree was dirty), each engine and its version (Chromium, WebKit, and an iPhone when the
change is about the phone), and the conditions (cold or warm, how many runs, A/B order, the spread). `AGENTS.md`
has the full checklist and how to find a regression from it. The raw `benchmarks/*.json` stay on your machine, so
the log's section must carry the numbers that matter.

When the benchmark leads to a decision (ship, keep behind a flag, revert, drop), add it to `TIMELINE.md` with the
reason. Before trying an idea, search the timeline: several have been measured and dropped.

## Releases

Maintainers tag releases `X.Y.Z` after `bun run check` passes; the release table in `TIMELINE.md` says what
each tag shipped.
