# Walking a tree by folder descriptors in NodeFS

- ID: `nodefs-tree-walk`
- Tags: filesystem, swift, nodefs, first-open, ios
- Status: **shipped** (0.1.62; not yet deployed in RepoGo)
- Evidence scope: macOS microbench and output equivalence; 14 Pro Lab A/B together with the day's runtime changes (2+2)
- Last checked: 2026-10-09 at `ffa81f3`+wt, fresh measurement
- Implementation or relevant code: [NodeFS.swift](../../Sources/NodeFS/NodeFS.swift) `collectTree`, `entryNames`,
  `linkTarget(_:_:)`; probe [experiments/nodefs-tree](../../experiments/nodefs-tree/README.md)
- Related: [read-ahead](read-ahead.md), [whole-package-tree](whole-package-tree.md), [opfs-package-cache](opfs-package-cache.md)

## Current conclusion

`tree /node_modules/next` (9,240 entries, 1.28 MB) is one blocking request at the start of every Next first open: ~0.9 s
on the iPhone 14 Pro (RepoGo's and Lab's logs), before anything can overlap it. 85% of it was the walk, each entry a
Foundation `URL` and an `fstatat` of its whole path. The walk now holds each folder open and looks at entries by name
(`fstatat`, `openat`, `readlinkat`): on the Mac the walk 73 → 35 ms and the whole answer 88 → 48 ms, the same entries,
links and errors. On the 14 Pro in Lab (with the runtime changes beside it, B C C B), a first open's 27 trees took 1.14, 1.18 → 0.47,
0.48 s ([log](../../benchmarks/LOG.md#2026-10-09--everything-since-0161-on-the-iphone-14-pro-in-lab-next-apps-first-open-~11-faster-restart-4-swift-tree-24)).

## Hypothesis

Path-based syscalls and URL building cost per entry; descriptor-relative calls skip both. Keep if every route's
answer is unchanged and the walk is faster.

## Evidence

Measured (M3 Pro, `swiftc -O`, next-app's next, runs 2–5 of five, the first being the disk cache's): walk 72.7–80.2
→ 34.0–38.8 ms; JSONEncoder ~12 ms either way; `respond` 86.6–93.1 → 46.4–49.6 ms. `tree`, `tree-light`, `sources`
and `list` of `/`, `/node_modules` and `/node_modules/next` parse equal between builds (bytes differ only because
`JSONEncoder` orders keys per process, old against old too). `swift test`: 16 passed.

Not measured: the phone (a Lab A/B with Lab rebuilt per side stalled on its first run, the phone locked at 2 AM);
`getattrlistbulk`, which could cut the per-entry `fstatat` too.

### Reproduction

[experiments/nodefs-tree/README.md](../../experiments/nodefs-tree/README.md). Phone: `install.sh` builds Lab with this
NodeFS; run the same staged case on each build, alternated.

## Decision

Kept. Ships in WebRuntime with the next tag.

## Revisit when

A phone A/B shows no change in next's `tree` time, or an entry's answer differs.

## Next experiment

Lab A/B on the 14 Pro: old NodeFS, new, new, old (Lab reinstalled per side), next-app staged case; read
`loopback:tree` time and the first open. Then try `getattrlistbulk`.
