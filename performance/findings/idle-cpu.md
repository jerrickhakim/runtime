# Idle and background CPU baseline

- ID: `idle-cpu`
- Tags: cpu, energy, timers, polling, lifecycle
- Status: **proposed**
- Evidence scope: no dedicated baseline established by this migration
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [Sources/WebRuntime/NodeSiteHosts.swift](../../Sources/WebRuntime/NodeSiteHosts.swift); [packages/node/app/worker.js](../../packages/node/app/worker.js)
- Related: [idle-site-memory](idle-site-memory.md), [nexttick-queue](nexttick-queue.md)

## Current conclusion

A dedicated idle/background CPU baseline is needed. Startup timings and memory-warning cleanup do not answer this question.

## Hypothesis

Polling, timers, HMR connections or unused hosts may cause avoidable sustained CPU and wakeups.

## Evidence

The existing history concentrates on startup, reopens, microbenchmarks and process deaths. It records ongoing Nuxt/Next polling/HMR logs, but no comparable fixed-window CPU/wakeup baseline was identified. This is a new investigation proposal, not a migrated measured result.

- [TIMELINE.md: 2026-10-07 18:15 — Idle sites stop on a memory warning (0.1.45)](../../TIMELINE.md#2026-10-07-1815--idle-sites-stop-on-a-memory-warning-0145)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Proposed. Do not label any mechanism a hotspot until measured.

## Revisit when

Begin when measuring lower CPU independently of load latency.

## Next experiment

Define a fixed idle interval after readiness for one foreground site, background sites and no sites. Measure CPU seconds across runtime/worker/native processes, wakeups and memory where available; report unavailable metrics. Follow phone policy before repeated runs.
