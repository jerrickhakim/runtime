# Listening before the runtime page loads

- ID: `early-port-listening`
- Tags: startup, swift, transport
- Status: **shipped**
- Evidence scope: desktop and real-phone lifecycle evidence
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [Sources/WebRuntime/NodeSiteHosts.swift](../../Sources/WebRuntime/NodeSiteHosts.swift)
- Related: None recorded.

## Current conclusion

Binding the site port before the hidden page avoids a startup dependency delay.

## Hypothesis

Allow runtime assets to load as soon as the host is created.

## Evidence

0.1.21 lifecycle records: runtime page 3.23 → 0.08 s; first page approximately 14 → 10 s. The benchmark log distinguishes host-page timing from server-ready/response timing.

- [benchmarks/LOG.md: 2026-10-05 — Shipped in 0.1.21: the site's port is bound before the runtime's page loads — **runtime page 3.2 → 0.08 s** ✅](../../benchmarks/LOG.md#2026-10-05--shipped-in-0121-the-sites-port-is-bound-before-the-runtimes-page-loads--runtime-page-32--008-s-)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Shipped; do not interpret host-page-loaded as application readiness.

## Revisit when

A new hosting path adds waits before runtime assets can load.

## Next experiment

Compare lifecycle timestamps and readiness dependencies for that path; keep JS page API and Swift host changes together.
