# Rewriting the runtime in TypeScript

- ID: `typescript-rewrite`
- Tags: architecture, javascript
- Status: **rejected**
- Evidence scope: historical summary only; detailed rationale not established
- Last checked: 2026-10-08 at `ebcf51d` (documentation/source review; no new benchmark)
- Implementation or relevant code: [packages/node/src](../../packages/node/src)
- Related: None recorded.

## Current conclusion

The old summary lists a TypeScript rewrite as dropped, but does not supply a benchmark demonstrating a runtime speed effect.

## Hypothesis

A source-language rewrite was considered; a concrete execution-cost mechanism was not preserved in the available summary.

## Evidence

The historical Where things stand table lists this among rejected approaches. No matched before/after measurement or detailed decision was identified during migration.

- [TIMELINE.md: Where things stand](../../TIMELINE.md#where-things-stand)

The linked records carry the original build identities, conditions and available reproduction details. Historical measurements were not rerun during migration. See the [index](../INDEX.md#reproducing-historical-work) for local-only artifacts and the current benchmark policy.

## Decision

Preserve as a historical rejection with limited provenance; do not invent a performance rationale.

## Revisit when

A concrete generated-code or maintainability objective is defined.

## Next experiment

For speed, identify a generated-code change and measure that change independently of language migration.
