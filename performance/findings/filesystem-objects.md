# Filesystem objects and lazy metadata

- ID: `filesystem-objects`
- Tags: filesystem, allocation, errors, cpu
- Status: **shipped**
- Evidence scope: desktop microbench and app A/B
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src/answers.js](../../packages/node/src/answers.js); [packages/node/src/fs.js](../../packages/node/src/fs.js); [packages/node/src/stack.js](../../packages/node/src/stack.js)
- Related: [filesystem-resolution](filesystem-resolution.md), [persistence-writes](persistence-writes.md)

## Current conclusion

Passing objects between layers and creating metadata only when requested reduced repeated encoding and allocation.

## Hypothesis

Avoid JSON round trips, eager Stats dates/stacks, and constructing exceptions for nonthrowing missing-stat calls.

## Evidence

Rounds 2–3, Chromium 151 / WebKit 26.5: stat 1.3× in Round 2; later object-preserving answers stat 1.6× / 1.7× and readdir 1.7× / 1.7×. Chromium reopen 5.88 → 5.74 s for the Round 3 group, then 5.75 → 5.66 s after removing lifecycle encoding. Phone skipped for these rounds. The earlier profile attributed ~0.2 s to nonthrowing stat errors.

- [benchmarks/LOG.md: 2026-10-05 — Round 2 of the line-by-line review, on Chromium and WebKit: **a Mac reopen 6.50 → ~5.8 s**](../../benchmarks/LOG.md#2026-10-05--round-2-of-the-line-by-line-review-on-chromium-and-webkit-a-mac-reopen-650--58-s)
- [benchmarks/LOG.md: 2026-10-05 — Round 3, and every Node API against Node: **a Mac reopen 5.88 → 5.43 s**](../../benchmarks/LOG.md#2026-10-05--round-3-and-every-node-api-against-node-a-mac-reopen-588--543-s)
- [benchmarks/LOG.md: 2026-10-05 — Profiling the runtime: UTF-8 in JavaScript cost **~3 s on the iPhone**](../../benchmarks/LOG.md#2026-10-05--profiling-the-runtime-utf-8-in-javascript-cost-3-s-on-the-iphone)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped in 0.1.30–0.1.32; retain lazy behavior and error compatibility.

## Revisit when

Metadata creation or encoding remains a measured contributor.

## Next experiment

Profile allocations at layer boundaries and add caller-level cases for the largest remaining path.
