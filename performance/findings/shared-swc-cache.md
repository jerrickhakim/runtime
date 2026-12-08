# An app-wide cache of SWC's results for Next's own files

- ID: `shared-swc-cache`
- Tags: swc, cache, first-open, security, ios
- Status: **proposed** (unverified prototype measured, then removed; not built)
- Evidence scope: desktop prototype A/B (one run each); phone ceiling inferred from the 14 Pro Lab A/B
- Last checked: 2026-10-09 at `499e874`+prototype (reverted), fresh measurement
- Implementation or relevant code: none kept. The prototype wrapped worker.js's `transforms` for
  [swc-pool.js](../../packages/node/app/swc-pool.js) and answered `kept` / `persist/kept` from the desktop harness's proxy.
- Related: [swc-transform-cache](swc-transform-cache.md), [read-ahead](read-ahead.md), [native-swc](native-swc.md)

## Current conclusion

On a first open, 377 of next-app's 390 SWC transforms (3.53 of 3.57 MB of source) are of Next's own files, the same in
every project on that Next version. A cache shared across projects would spare later projects that work. Measured
ceiling is modest: on the desktop the prototype changed nothing (SWC runs off the critical path there); on the 14 Pro
the first open's whole page compile is only ~1.7 s longer than a restart's (3.8–4.3 against 2.2–2.3 s), so at most
~15% of a first open, less the cost of reading the shared results back (10.6 MB for next-app). Not built.

## Hypothesis

Keyed by SWC's input (source, options, Next's version), results for `node_modules/next` files are valid in any project
with the same files and the same SWC.

## Evidence

Desktop (Chromium, `experiments/worker-cold/run.mjs --runs 2`, prototype flag on, the harness answering the shared
routes from memory): the second run's first open made 377 shared hits (10.6 MB) and took 3.68 s, against 3.64 s with
the flag off. Phone ceiling from [the Lab A/B](../../benchmarks/LOG.md#2026-10-09--everything-since-0161-on-the-iphone-14-pro-in-lab-next-apps-first-open-~11-faster-restart-4-swift-tree-24):
SWC `busyMS` 2.26–2.59 s on a first open, page compile 3.8–4.3 s against a restart's 2.2–2.3 s.

Security, design only: a project's code runs in the same worker as the runtime, so it could write forged results for
other projects to load. Checking the source hash against the file on disk doesn't stop that (the output is what's
forged). A safe version needs SWC's workers to hand results straight to the store's file worker over a channel made
before project code runs, a write token project code never sees, the SWC WebAssembly binary's and glue's hashes in the
key, and Swift accepting only keys whose source hash matches the file under `node_modules/next/`.

## Decision

Not built: the measured ceiling (≤ ~1.7 s on the phone, and only for a project after the first) doesn't yet justify the
verified design's complexity. The user approved building it on an earlier estimate of ~3.5 s; reconsider with them.

## Revisit when

A phone first open shows SWC on the critical path for more than ~2 s (bigger apps: large-next-app's SWC was ~3 s on reopen
before the per-site cache), or native SWC ([native-swc](native-swc.md)) makes Swift able to produce the results itself.

## Next experiment

Lab A/B on the 14 Pro with the prototype answered by Lab (two staged projects sharing next), reading the second
project's first open; only then the verified design.
