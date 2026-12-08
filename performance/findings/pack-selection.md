# Packing only what an app reads

- ID: `pack-selection`
- Tags: filesystem, transport, cache, startup, opfs
- Status: **shipped** (0.1.49)
- Evidence scope: desktop application A/B (Chromium and WebKit, large-next-app, 4+4), instrumented trace of pack use; phone not run
- Last checked: 2026-10-08 at `e5fac07` + this change, built in a worktree (runtime `46829c2aca8e` → `609a889a65d4`), fresh measurement
- Implementation or relevant code: [cached.js](../../packages/node/src/cached.js) `PACK_FILE_COUNT`, `packable`, the `read` case
- Related: [filesystem-resolution](filesystem-resolution.md), [warm-package-batch](warm-package-batch.md), [whole-package-tree](whole-package-tree.md), [opfs-package-cache](opfs-package-cache.md), [persistence-writes](persistence-writes.md)

## Current conclusion

A read in a package fetched the whole package (up to 32 MB), and resolving reads a package.json in every package it passes. On large-next-app's first open, packs carried 115.3 MB (11,960 files) of which the app read 19.5 MB (1,888 files, 17%). Now a package.json comes alone unless its package is already here, and a package or folder of more than 500 files isn't packed (its folders come, or files alone). First open: Chromium 14.74 → 8.39 s (1.76×) and WebKit 12.26 → 10.15 s (1.21×) to the first page, median of 4; reopen unchanged; the OPFS store after a first open 207 → 168 MB. Not released or measured on a phone.

## Hypothesis

Packs exist to save round trips; a pack mostly unread costs the server's per-file work, the transfer, unpacking and the store's writes of bytes nobody reads. Fetching less, at the price of more, smaller requests, shortens a first open. Keep if first-open medians improve in both engines with reopen and status unchanged.

## Evidence

Measured, pack use (a throwaway build counting, per pack, bytes and files fetched against those read; Chromium, large-next-app cold, no warm list): 361 packs, 115.3 MB fetched, 19.5 MB read. Largest waste: `pack /node_modules/lucide-react` 25.40 MB / 4,029 files, read 0.25 MB / 24 files; `typescript` 8.31 MB + `typescript/lib` 3.80 MB for 3 files; `react-dom` 7.32 MB for its package.json; `@types/node` 2.29 MB for 1 file; `caniuse-lite` 1.57 MB / 841 files for 13. Server alone (curl on nodefs-serve): lucide-react's pack 475 ms (53 MB/s), react-dom's 19 ms, a 30 MB read 28 ms.

Measured, app A/B (`experiments/fs-store/desktop.mjs /tmp/large-next-app-mac --runtime …`, Chromium 151.0.7922.34 and WebKit 26.5, first start then a restart on the same profile, the warm list deleted before each run; order base, change, base, change, then change, base, change, base; all 32 loads 200). First page, s:

| | base | change |
|---|---|---|
| Chromium first | 15.78, 15.33, 13.63, 14.16 (median 14.74) | 9.76, 8.04, 8.74, 8.03 (8.39) |
| Chromium reopen | 5.07, 4.65, 7.65, 4.93 (5.00) | 4.79, 5.22, 4.59, 4.59 (4.69) |
| WebKit first | 15.26, 10.37, 13.29, 11.22 (12.26) | 14.95, 9.83, 10.47, 9.73 (10.15) |
| WebKit reopen | 6.78, 6.07, 6.20, 6.68 (6.44) | 7.37, 6.87, 5.97, 6.00 (6.44) |

Bridge time on a Chromium first open 9.19, 9.77 → 4.50, 2.84 s with more calls (840 → 983); store puts 207 MB / 725 → 168 MB / 868; reopen store hits 216 → 170 MB in about the same time (71–93 ms). The first WebKit reopen pair read slower on the change (+0.6, +0.8 s); the reversed pairs read faster: order drift. Another session was using the machine.

Not measured: a project whose first open has the warm list (it replays the last run's packs; after one run on this version that list holds the new, smaller packs; the first run after upgrading replays the old list once), and the phone, where round trips cost more and so more of them may weigh more.

### Reproduction

Fixture `/tmp/large-next-app-mac` as in [swc-glue-errors](swc-glue-errors.md#reproduction). Builds from a git worktree at `e5fac07` with its own installs, base then `git apply` of the change. Before each run `rm -f /tmp/large-next-app-mac/node_modules/.cache/repogo/fetched.json`, then `node experiments/fs-store/desktop.mjs /tmp/large-next-app-mac --runtime <build> --label <side>` (its results now include each Swift operation's calls, time and bytes, `swift`). Raw: `/tmp/pack-ab-*.txt` (local only).

## Decision

Shipped in 0.1.49 (`3c4c879`), deployed to the iPhone 14 Pro in RepoGo `cd5baf3a`.

## Phone observations (0.1.49)

Two RepoGo runs on the 14 Pro (benchmarks/LOG.md, 2026-10-08, "0.1.49 … first run after the upgrade" and "second run"). nuxt: 10.31 s on the first run (its store kept, 540 new small requests), 6.53 s on the second (0.1.48: 6.41). Next didn't finish on either run (Next prepared at 8.4 s with no page request; then stalled after `next-created`); each package.json read alone is a Swift round trip of 1.4–3.7 ms, not served from the store, 23 before Next was created. On the desktop the same build loads next-app in both engines (Swift calls 421 → 539). Not a runtime fault as far as known: the user then opened a fresh copy of next-app by hand on 0.1.49 and it loaded (cold: Next ready 7.2 s, `GET /` 200 in 4.3 s, first page done at ~11.6 s); the stalled run overlapped another session's deploy to the iPhone Air from this Mac, and the first run's page was never requested (RepoGo's starting-page flake).

## Revisit when

A phone first open is slower (more round trips at the phone's cost per trip), or a package read broadly has more than 500 files (Next's own folders are already per folder, since Next is past 32 MB).

## Follow-up: package.json reads remembered (implemented, not released)

`cached.js` keeps an installed package's package.json read alone in memory for the run, and takes it from the package's pack when the OPFS store has that pack. Desktop next-app: first-open Swift reads 155 → 146; the phone's case (packs stored, lone reads not) is covered by a unit test, not reproduced on the desktop (benchmarks/LOG.md, "package.json reads remembered").

## Next experiment

One RepoGo run on the release carrying the follow-up, with no other deploy running, against the saved 0.1.49 run; count `fs read` lines for package.json before `next-created`.
