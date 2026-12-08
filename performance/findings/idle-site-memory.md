# Stopping idle sites on memory pressure

- ID: `idle-site-memory`
- Tags: lifecycle, memory, ios
- Status: **shipped**
- Evidence scope: phone behavior observations; CPU benefit unmeasured
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [Sources/WebRuntime/NodeSiteHosts.swift](../../Sources/WebRuntime/NodeSiteHosts.swift)
- Related: [idle-cpu](idle-cpu.md), [rolldown-memory](rolldown-memory.md)

## Current conclusion

Memory warnings stop unused sites and permit later restart. This does not establish an idle CPU reduction or solve a site exceeding memory alone.

## Hypothesis

Release hidden runtime hosts that are not needed when memory becomes constrained.

## Evidence

de9b818 / 0.1.45: 14 Pro warning stopped six idle sites (idle 4–8 min), preserving the current one; SvelteKit still ended when alone. iPad warnings stopped six sites in three warnings, and SvelteKit still ended. Policy: idle at least 30 s on a warning, any idle on critical; current/responding sites protected.

- [TIMELINE.md: 2026-10-07 18:15 — Idle sites stop on a memory warning (0.1.45)](../../TIMELINE.md#2026-10-07-1815--idle-sites-stop-on-a-memory-warning-0145)
- [benchmarks/LOG.md: 2026-10-07 — 0.1.45 in RepoGo on the iPhone 14 Pro: **the memory warning stops idle sites; SvelteKit 3 still ends its web process on its own**](../../benchmarks/LOG.md#2026-10-07--0145-in-repogo-on-the-iphone-14-pro-the-memory-warning-stops-idle-sites-sveltekit-3-still-ends-its-web-process-on-its-own)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped; distinguish memory cleanup from measured CPU/energy savings.

## Revisit when

Unneeded hosts accumulate or a CPU audit finds work continuing while inactive.

## Next experiment

Check lifecycle restart and active-request protection; measure fixed-window CPU separately for one active site and background sites.
