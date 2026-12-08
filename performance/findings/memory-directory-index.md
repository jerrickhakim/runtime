# Index immediate children in the memory filesystem

- ID: `memory-directory-index`
- Tags: filesystem, readdir, allocation, chromium, webkit
- Status: **investigating**
- Evidence scope: desktop microbench A/B; exploratory application checks; CPU, heap and iOS unmeasured
- Last checked: 2026-10-08; snapshots from `197b146`, app checkout `a1e5bb3+wt`; see exact hashes in the log
- Implementation: candidate patch (historical, not in this repository), [memory.js](../../packages/node/src/memory.js), [correctness tests](../../packages/node/test/memory-directory.test.mjs)
- Related: [filesystem objects](filesystem-objects.md), [filesystem resolution](filesystem-resolution.md), [WASM filesystem](wasm-filesystem.md), [benchmark validity](benchmark-validity.md)

## Current conclusion

A per-directory child index removes a real scaling problem: listing 16 children currently scans the entire
writable layer, including unrelated files. At 8,192 files, the prototype cuts this synthetic listing from
roughly 160–173 µs to 2.7–2.8 µs on desktop Chromium/WebKit. Keep it as a candidate patch, not enabled production
code: setup/mutation costs increased in some runs, retained memory is unknown, and application timings are mixed.
The API scan's apparent slow Dirent construction did not reproduce; do not optimize that outlier.

## Hypothesis

Maintain parent → child-path sets on insertion/deletion and iterate them in `names` and `readdir`.
This changes listing from O(all entries) to O(immediate children), adding references and per-directory Sets.
Real benefit depends on uncached listing count, layer size and critical-path time; those app counts have not
been established. The investigation's gate was listing improvement plus acceptable setup/mutation costs,
correctness and application behavior. A microbench speedup alone does not meet that gate.

## Evidence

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

The patch is durable; `/tmp/runtime-directory-*` snapshots and raw JSON reports are local and not committed.
For an isolated new comparison, use a separate worktree at `197b146` with its dependencies installed, copy
this benchmark's `memory-directories.mjs`, `memory-directory-ops.js` and the unchanged `timing.js` into it,
then build and snapshot the baseline node folder. Apply the candidate patch, build and snapshot the change.
Keep all other inputs identical; new builds must record their own hashes. From that worktree:

```sh
bun run ship
cp -R Sources/WebRuntime/Runtime/node /tmp/directory-baseline-node
# Use the absolute path to the preserved patch in this checkout:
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

Defer enabling the index. Preserve the patch, benchmark and baseline-compatible mutation tests, with all
negative results. No release or deployment. The direct-unlink variant is dropped, not part of the patch.
The index stores extra references and Sets; peak/retained memory and setup cost must be acceptable before adoption.

## Revisit when

An app profile shows substantial uncached directory listing time over a large writable layer, or a smaller
index representation removes the setup/memory tradeoff. A WASM rewrite should first beat this JS candidate
including crossings, initial construction and mutation costs.

## Next experiment

Profile listing count, layer size and inclusive listing time during one representative package install and
Next/SvelteKit start, separately from timing. Stop if even eliminating all listing time is immaterial.
If material, compare isolated app snapshots and retained/peak heap with and without the index; reject if
startup, mutation or memory costs exceed the measured saving. Real-device validation remains required before
claiming an iPhone win; follow the repository's single-run phone policy and release process.
