# Package cache invalidation stamp

- ID: `opfs-invalidation`
- Tags: filesystem, opfs, cache, reopen
- Status: **shipped**
- Evidence scope: phone diagnosis and post-fix observation
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/app/store.js](../../packages/node/app/store.js)
- Related: [opfs-package-cache](opfs-package-cache.md), [swc-transform-cache](swc-transform-cache.md)

## Current conclusion

Use the install record to identify package changes; node_modules directory metadata also changes during ordinary tool activity.

## Hypothesis

Prevent unnecessary resets without retaining stale tool caches or package data.

## Evidence

0.1.43 Air: 17/18 opens reset the store; large-next-app reopen 12.9–13.9 s versus earlier 7–8 s. 332e91d / 0.1.44 stamps .repogo-install.json, excludes tool folders and the root listing. Later Air observation: large-next-app reopened in 7.4 s. This is diagnosis and rollout evidence, not a controlled isolated A/B.

- [TIMELINE.md: 2026-10-07 18:00 — The OPFS store keeps a phone's packages across reopens (0.1.44)](../../TIMELINE.md#2026-10-07-1800--the-opfs-store-keeps-a-phones-packages-across-reopens-0144)
- [benchmarks/LOG.md: 2026-10-07 — 0.1.44 in RepoGo on the iPhone Air: **large-next-app reopens in 7.4 s again**; every port opened in turn; nine sites at once end SvelteKit 3](../../benchmarks/LOG.md#2026-10-07--0144-in-repogo-on-the-iphone-air-large-next-app-reopens-in-74-s-again-every-port-opened-in-turn-nine-sites-at-once-end-sveltekit-3)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped in 0.1.44. Keep the fallback when no install record exists.

## Revisit when

Installer identity, package layout, or tool-generated paths change.

## Next experiment

Exercise unchanged reopen, reinstall and tool-output creation; prove retained data is both reused and fresh.
