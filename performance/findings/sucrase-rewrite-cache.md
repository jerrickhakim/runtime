# Persisted module rewrites

- ID: `sucrase-rewrite-cache`
- Tags: loader, sucrase, cache, reopen
- Status: **shipped**
- Evidence scope: desktop microbench and application A/B; iPhone 14 Pro RepoGo application (dev commands, 0.1.53)
- Last checked: 2026-10-08 at `84962e3` (0.1.53; phone and desktop runs in the log)
- Implementation or relevant code: [packages/node/src/module.js](../../packages/node/src/module.js); [packages/node/app/store.js](../../packages/node/app/store.js); [packages/node/app/worker.js](../../packages/node/app/worker.js) (`runNode`)
- Related: [swc-transform-cache](swc-transform-cache.md), [opfs-invalidation](opfs-invalidation.md)

## Current conclusion

Persisting large unchanged Sucrase rewrites reduced reopen conversion work. Until 0.1.53 it applied only to Next's
own start: a site's dev command (`runNode`: every Vite site, Astro, Nuxt) ran without `transforms`, so its rewrites
were made again on every start. SvelteKit loads TypeScript's 9 MB `lib/typescript.js`, whose `import()` rewrite took
5.9–6.1 s of each iPhone 14 Pro start; with the cache reaching dev commands, a reopen's Vite is ready in 5.2 s instead
of 10.3–12.8 s (sveltekit-3) and 1.15 s instead of 7.6–14.4 s (sveltekit). One run of each on the phone; the first
start after a deploy still pays it once. ES module conversion (`asCommonJS`) is still not kept.

## Hypothesis

Reuse conversions across starts with correct versioning and invalidation.

## Evidence

a8590d2 in Round 2: Chromium 151 / WebKit 26.5 reopenCompile 128 → 3 / 131 → 3 ms. Chromium large-next-app reopen 6.52/6.49 → 5.97/5.98 s. Threshold initially 32 KB, reduced to 8 KB in Round 3. iPhone skipped for those measurements.

- [benchmarks/LOG.md: 2026-10-05 — Round 2 of the line-by-line review, on Chromium and WebKit: **a Mac reopen 6.50 → ~5.8 s**](../../benchmarks/LOG.md#2026-10-05--round-2-of-the-line-by-line-review-on-chromium-and-webkit-a-mac-reopen-650--58-s)
- [benchmarks/LOG.md: 2026-10-05 — Round 3, and every Node API against Node: **a Mac reopen 5.88 → 5.43 s**](../../benchmarks/LOG.md#2026-10-05--round-3-and-every-node-api-against-node-a-mac-reopen-588--543-s)

2026-10-08, 0.1.52 → 0.1.53 (`fec961c` → `84962e3`), RepoGo on the iPhone 14 Pro with `REPOGO_MODULE_TIMING`
(0.1.52's per-module timing): TypeScript's rewrite 5,895 / 6,096 ms on 0.1.52 (sveltekit-3 / sveltekit); on 0.1.53 a
first start 5,911 / 6,027 ms (filling the cache), the reopen 1 / 0 ms; module loading 10.9 → 3.9 s and 8.9 → 1.7 s.
Desktop, one run per build, sequential: TypeScript's rewrite on reopen 262–449 → 0–3 ms; sveltekit's Vite ready
1,630 / 1,534 → 769 / 828 ms (Chromium / WebKit).

- [benchmarks/LOG.md: 2026-10-08 — The kept rewrites reach a dev command's runtime (0.1.53)](../../benchmarks/LOG.md#2026-10-08--the-kept-rewrites-reach-a-dev-commands-runtime-0153-sveltekit-on-the-iphone-14-pro-ready-in-12-s-and-52-s-on-reopen)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped in 0.1.32. Later parser fixes require cache-version invalidation. Extended to dev commands' runtimes in
0.1.53 (released, deployed to the iPhone 14 Pro).

## Revisit when

A loader change alters conversion output, cache hit rate, or stored size.

## Next experiment

Keep ES module conversions (`asCommonJS`) from 8 KB too: on the 14 Pro reopen they were still 0.6–0.8 s (Vite's own
`chunks/config.js` / `chunks/node.js` 0.4–0.5 s of it). Measure with `REPOGO_MODULE_TIMING` on a first start and a
reopen, and check invalidation on changed code and conversion versions before increasing cache coverage. Separately,
sveltekit-3's reopen still spent 1.4 s resolving requests (svelte 298 ms) against sveltekit's 35 ms: compare the
held-files path's resolution with the store path's.
