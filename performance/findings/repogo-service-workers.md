# Service workers in RepoGo

- ID: `repogo-service-workers`
- Tags: architecture, webkit, routing
- Status: **rejected**
- Evidence scope: historical platform assessment; no speed benchmark
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [Sources/WebRuntime](../../Sources/WebRuntime); [packages/node/app/host.js](../../packages/node/app/host.js)
- Related: [binary-response-transport](binary-response-transport.md)

## Current conclusion

The app route does not depend on service workers; the web demo uses them. Keep the distinction explicit.

## Hypothesis

A service worker could handle requests instead of the native host route.

## Evidence

Timeline 2026-10-04 20:37 records App-Bound Domains and script-injection constraints as the reason not to rely on service workers in RepoGo. This is a historical decision, not a new platform support verification.

- [TIMELINE.md: 2026-10-04](../../TIMELINE.md#2026-10-04)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Not adopted for RepoGo; do not remove the web demo’s separate service-worker architecture.

## Revisit when

A specific capability requires it and current app constraints permit it.

## Next experiment

Verify current platform behavior and demonstrate an end-to-end benefit over the existing native host.
