# Finding immediate children in the memory filesystem

- ID: `memory-directory-index`
- Tags: filesystem, readdir, allocation, chromium, webkit
- Status: **implemented** (filtered scan). The persistent child index remains deferred.
- Evidence scope: Chromium profile, desktop browser microbench and next-app A/B. No phone or heap results.
- Last checked: 2026-12-27 at `d1b24a1+wt`, runtime.js `a3c290cdb024` → `938dc08d30a0`
- Implementation: [memory.js](../../packages/node/src/memory.js) `children`, [tests](../../packages/node/test/memory-directory.test.mjs)
- Related: [filesystem objects](filesystem-objects.md), [filesystem resolution](filesystem-resolution.md), [WASM filesystem](wasm-filesystem.md), [benchmark validity](benchmark-validity.md)

## Current conclusion

Use a filtered scan for both merged listings and recursive copies. Reject paths without the
separator at the right offset, then check prefix and depth before extracting a name. The scan
is still linear, with no extra data structure to update on writes. The small-directory tradeoff
is a fraction of a microsecond per listing in the synthetic test. For the earlier index design,
see the historical evidence below.

### 2026-12-27 retry rationale

A new Chromium profile of the demo's next-app on `d1b24a1` attributes 356 ms inclusive to
memory readdir. Try filtering keys by separator, prefix and depth without any persistent index.
Keep if compilation improves in the app and correctness and file updates hold up. The old
index's setup and retained-memory risks are reasons to avoid maintaining secondary state.

## Evidence for the filtered scan

[2026-12-27 log](../../benchmarks/LOG.md#2026-12-27--memory-directory-index-on-the-next-demo).
On Chromium, 8,192-file trees took 158–181 → 46–56 µs to list 16 children. Seed plus first
list rose from 12.6–12.9 to 13.1–14.4 ms. Next.js 16.3.8, alternating 3+3, server ready to
iframe load fell from a median 2364 to 2235 ms cold and 2351 to 2011 ms warm. All three pairs
improved in each condition. The cold ranges overlap. Do not attribute all the end-to-end difference
to scanning, as registry and setup times also moved. Separate Chromium profiles show 356 → 96 ms
of inclusive directory listing samples. WebKit (2+2) cold page phase fell from 3144 to 2562.5 ms.
Warm total rose from 4591.5 to 5143 ms, including a 534 ms increase in median installation time.
No cause established.

### Reproduce the filtered scan

With Bun 1.3.10, run `bun run setup` and `bun run ship` on `d1b24a1` and on the changed
checkout. Copy Sources/WebRuntime/Runtime/node to fresh /tmp/base and /tmp/scan respectively.
Install Playwright Chromium and WebKit in apps/demo. From the changed checkout, with `bun run demo`:

```sh
node benchmarks/micro/memory-directories.mjs /tmp/base /tmp/scan
# Alternate these three times for Chromium, twice with --browser webkit.
bun run bench next-app --runtime /tmp/base
bun run bench next-app --runtime /tmp/scan
# Separate diagnostic runs, excluded from the timings.
node experiments/profile/example.mjs /tmp/base
node experiments/profile/example.mjs /tmp/scan
node --test packages/node/test/memory-directory.test.mjs
```

## Original index hypothesis

Maintain parent → child-path sets on insertion/deletion and iterate them in `names` and `readdir`.
This changes listing from O(all entries) to O(immediate children), adding references and per-directory Sets.
Real benefit depends on uncached listing count, layer size and critical-path time; those app counts have not
been established. The investigation's gate was listing improvement plus acceptable setup/mutation costs,
correctness and application behavior. A microbench speedup alone does not meet that gate.

## Historical index evidence (2026-10-08)

[Full microbench record](../../benchmarks/LOG.md#2026-10-08--memory-directory-index-exploration):
fixed 16 children/directory, 16/2,048/8,192 total files, production `files()` and runtime fs. Seven samples,
30 ms target and at least 150 ms warmup; two fresh pages per build per engine in B/C/B/C order.
Chromium 151.0.7922.34, WebKit 26.5, M3 Pro. The first pair accidentally included a concurrent primordial
change; it is diagnostic only. The second aligned that change on both sides and isolates the index:

| 8,192 files, µs/operation | Baseline, both runs | Index, both runs |
|---|---|---|
| Chromium typed listing | 172.500, 172.784 | 2.717, 2.729 |
| WebKit typed listing | 159.037, 158.443 | 2.843, 2.699 |
| Chromium seed filesystem | 16,178, 15,708 | 20,416, 15,686 |
| WebKit seed filesystem | 6,333, 6,352 | 7,244, 6,900 |
| Chromium create/unlink | 40.212, 43.729 | 47.140, 39.620 |
| WebKit create/unlink | 95.901, 94.412 | 327.660, 103.787 |

A separate variant avoided scanning on regular-file unlink but regressed Chromium create/unlink from
34.8–36.2 to 78.1–85.4 µs; it was removed. The cause is unknown. Do not infer allocation or CPU savings
from wall time. No retained-heap, OS CPU, energy, Swift transport or iPhone measurement was made.

[Application checks](../../benchmarks/LOG.md#2026-10-08--memory-directory-index-application-checks) used the
index-only prototype with original primordials: all 16 Next.js/SvelteKit engine/run cases passed cold/reopen
loads and edits. Chromium Next cold was 7,045/8,308 → 6,136/7,601 ms, while Chromium SvelteKit reopen was
2,090/2,302 → 2,150/2,863 ms. WebKit caching differed from Chromium; concurrent app changes and machine
activity limit attribution. These are exploratory results, not a proven whole-app speedup.

### Reproduction

The original patch is unavailable in the public history. The following commands describe the
historical experiment only. The `/tmp/runtime-directory-*` snapshots and raw JSON reports are local.
For an isolated new comparison, use a separate worktree at `197b146` with its dependencies installed, copy
this benchmark's `memory-directories.mjs`, `memory-directory-ops.js` and the unchanged `timing.js` into it,
then build and snapshot the baseline node folder. Apply the candidate patch, build and snapshot the change.
Keep all other inputs identical; new builds must record their own hashes. From that worktree:

```sh
bun run ship
cp -R Sources/WebRuntime/Runtime/node /tmp/directory-baseline-node
# Use the absolute path to the original patch if available:
git apply /path/to/runtime/performance/experiments/memory-directory-index.patch
bun run ship
cp -R Sources/WebRuntime/Runtime/node /tmp/directory-change-node
node benchmarks/micro/memory-directories.mjs /tmp/directory-baseline-node /tmp/directory-change-node
```

Use fresh destination folders. Copy the new correctness test into the worktree and run
`node --test packages/node/test/memory-directory.test.mjs`. The runner saves raw samples and hashes;
add the lasting summary to LOG.md manually. It serves runtime.js only; these filesystem cases need no WASM.
For application reproduction see the linked log and the demo runner's `--runtime` option. Snapshotting only
runtime.js does not freeze the demo, worker, other assets or external packages.

## Decision

Keep the filtered scan, rebuilt locally. No release or deployment. The full index and direct-unlink
variant remain deferred. The former added state for every folder and the latter slowed file mutations.

## Revisit when

If a larger project spends significant time scanning even with the filter, compare a compact
index against this implementation. Account for insertion and deletion costs and retained heap.

## Next experiment

Measure listing count, layer size and time on a larger real project before changing the data
structure. Stop if the remaining scans are immaterial. No phone benefit established.
