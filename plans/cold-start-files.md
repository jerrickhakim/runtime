# Plan: a project's first open on the iPhone, and sites left running

Status: proposed, not started (2026-10-08, at `8876058`). Saved to revisit; no code or benchmark for it yet. When work
starts, each idea gets its own finding (`performance/TEMPLATE.md`) and a row in `performance/INDEX.md`.

## Where the time goes now (measured, 2026-10-08)

- **Warm open** (14 Pro, RepoGo Debug, 0.1.55, next-app, run `muzifn5h-90jhij`): `next-prepared` at 1.46 s with 5
  round trips to Swift (~61 ms summed); everything else came from the package store in the web view (39 store reads,
  67 MB, 87 ms). First page done at 5.41 s. By then: 8,783 stats summing 1.8 s in the worker, 5,963 of them failed.
- **Cold open** (iPhone Air, 0.1.54, next-app, store empty): `next-prepared` 5.63 s; ~330 Swift calls summing ~4 s
  (they overlap, so not 4 s of wall time). Safari on the same Air, all in page memory: 1.68–1.99 s.
- Details: `benchmarks/LOG.md`, the two 2026-10-08 RepoGo sections.

`node_modules` stays where it is: installed on disk by Swift (`NodePackages`), cloned from RepoGo's shared package
cache. The store in the web view (OPFS) is a cache of what the runtime fetched; none of this changes that.

## 1. Hybrid first open: one bounded batch when the store is empty

- **Idea:** on a first open (store empty), fetch the files the framework is known to read at startup in one batch
  request, before it starts; every later open stays as now (store, plus the existing batch of last time's files,
  `warm-package-batch`).
- **Not everything:** all of next-app's `node_modules` is ~153 MB, and Next reads ~850–1,600 files of it. Sending all
  metadata up front was rejected (`whole-package-tree`: 14 Pro cold 20.3 → 18.3 s, but ~2 s per 23,500 entries).
- **Which files:** a list per package version (e.g. `next@16.x`), recorded by running the example on the desktop. A
  file the list misses falls back to a normal request. Learning the list on the phone's first run wouldn't help the
  first run.
- **Push or pull:** the page pulling one batch response (the existing batch route) does the same as Swift pushing
  (`evaluateJavaScript`/`postMessage`), with fewer copies.
- **Tried 2026-10-08 in Lab (exploratory, `benchmarks/LOG.md`):** with the phone's own list, one 2.5 s batch replaced
  ~340 round trips; cold check ~12.6 → ~11.9 s, first page 4.3 → 3.7 s, `next-prepared` unchanged (2 B against 4 A, not
  alternated). Next: alternate A/B, and try a list made on the desktop, as a shipped list would be.
- **large-next-app in Lab, 2026-10-08 (A B A B):** cold check ~19.6 → ~18.4 s and first page ~10.9 → ~7.4 s, but Next
  ready ~7.5 → ~9.9 s: the one 5.5 s batch (55 MB) blocks Next's start. Next: split the batch. Every large-next-app run's
  web process ended after the cold phase (A and B); look at that first.
- **Test (exploratory):** record next-app's startup list on the desktop; 14 Pro, store empty, with and without the
  batch (an A/B on the phone needs the user's go-ahead). Keep if `next-prepared` drops well below the ~4 s of Swift
  calls with no more web process crashes; drop if the batch costs about what it replaces.

## 2. Answering missing files faster (do this first)

- **Idea:** 5,963 failed stats (Node's module resolution looking for files that aren't there) summed ~1.8 s on the
  14 Pro's warm open. Answer "not here" from a directory's listing, without a lookup that fails.
- **Reviewed 2026-10-08 (source only):** already done for the lookup itself: a miss under a loaded folder is answered
  from its listing with no Swift trip (`cached.js` `walk`, memoized), and the counters sum overlapping calls. What's
  left is unmeasured: building ENOENT Errors for Next's/webpack's resolver. Profile a Lab cold start before flagging
  anything (`benchmarks/LOG.md`, "the reload failure was the page being left").
- Applies to every open, warm or cold, and can be measured on the desktop first. Related: `filesystem-resolution`,
  `memory-directory-index`, `next-missing-paths`.

## 3. Stopping sites nobody is using

- **Now:** each site has a hidden 1×1 `WKWebView` (`NodeSiteHosts.swift`), a web process of its own, besides the
  preview. It keeps running after the preview closes, and stops only on a memory warning (idle 30 s) or `stopAll`.
  Next also starts early when its project opens (`LocalSites.warm`), and RepoGo's restored tabs start their sites.
- **Idea:** stop a site's host when its last preview closes, or after a few minutes with no request; it starts
  again on its next request. The stop lives in `NodeSiteHosts` (a runtime tag); knowing a tab closed is RepoGo's
  (`LocalSites`). May bear on sveltekit-3's web process ending on the 14 Pro; not shown.

## 4. Compiling the first page

The rest of warm next-app's 1.46 → 5.41 s. See `swc-worker-count`, `native-swc`, `swc-transform-cache`.
