# Sucrase's parse before its import( rewrite

- ID: `dynamic-import-precheck`
- Tags: loader, sucrase, cpu, first-open
- Status: **shipped** (0.1.62; not yet deployed in RepoGo)
- Evidence scope: corpus agreement and timing in Node (171 files); desktop application A/B only together with
  read-ahead
- Last checked: 2026-10-08 at `5ae1dd8`+wt (this change), fresh measurement
- Implementation or relevant code: [module.js](../../packages/node/src/module.js) `withDynamicImports`,
  `hasImportTokens`; [scripts/bundle.mjs](../../packages/node/scripts/bundle.mjs) (one copy of Sucrase's parser)
- Related: [sucrase-rewrite-cache](sucrase-rewrite-cache.md), [read-ahead](read-ahead.md)

## Current conclusion

Every CommonJS file with `import(` in its text went through Sucrase's whole `imports` transform so a real dynamic
import could be rewritten; in Next's and webpack's bundles it's only ever in strings and comments, and the transform
gives the file back unchanged. Sucrase's own parse now decides first: a file with no `import` or `export` keyword token
is unchanged without the transform. Same tokens, same answer: all 171 such files in next-app's node_modules agree.
The parse takes 45% of the transform's time (778 against 1,712 ms for the 171 files in Node). On a first open
next-app's `withDynamicImports` took 0.51 s (Chromium trace); a reopen takes the result from the store
([sucrase-rewrite-cache](sucrase-rewrite-cache.md)) and isn't affected.

## Hypothesis

Skip the transform phase (NameManager, identifyShadowedGlobals, RootTransformer, TokenProcessor) when the token
stream shows it would change nothing. Keep if the corpus agrees exactly and first opens don't regress.

## Evidence

Measured: Node 22.19, `sucrase` 3.35.1 as patched here, every `.js`/`.cjs` under 8 MB in next-app's node_modules whose
text matches `\bimport\s*\(`: 171 files; transform changed 21 (all ES modules, whose static `import`/`export` it
rewrites), the parse found an `import`/`export` token in the same 21; no file differs. Checking only for `import`
followed by `(` disagreed on those 21, which is why any import or export token goes on to the transform.

Not measured alone in an application: it shipped with read-ahead, whose A/B includes it.

### Reproduction

The corpus check is a throwaway script (not kept): for each file, `transform(source, { disableESTransforms: true,
transforms: ['imports'] })` against `parse(source, false, false, false)` from `sucrase/dist/parser`, compared as
"changed" against "has an import/export token".

## Decision

Adopted with read-ahead. A file whose parse throws goes on as before (the transform's failure gives the source back).

## Revisit when

Sucrase is upgraded or its patch touches the parser; or a file is found whose transform changes it without an import
or export token.

## Next experiment

None needed; rerun the corpus check on a Sucrase upgrade.
