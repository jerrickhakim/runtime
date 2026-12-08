# Known verdicts for withDynamicImports on big package files

- ID: `import-verdicts`
- Tags: loader, sucrase, cpu, first-open, ios
- Status: **shipped** (0.1.64; not yet deployed in RepoGo)
- Evidence scope: generated from installed packages and checked by Sucrase's parse; phone A/B together with
  [tsc-showconfig-ahead](tsc-showconfig-ahead.md)
- Last checked: 2026-10-09 at `ec3f3bc`+wt
- Implementation or relevant code: [module.js](../../packages/node/src/module.js) `knownUnchanged`, `sourceHash`;
  [import-verdicts.js](../../packages/node/src/import-verdicts.js) (generated);
  [scripts/import-verdicts.mjs](../../packages/node/scripts/import-verdicts.mjs)
- Related: [dynamic-import-precheck](dynamic-import-precheck.md), [sucrase-rewrite-cache](sucrase-rewrite-cache.md)

## Current conclusion

Even with [dynamic-import-precheck](dynamic-import-precheck.md), Sucrase's parse of a big file costs seconds on the
phone on a first open (`_tsc.js`, 6 MB: 1.94 s on the 14 Pro; webpack's `bundle5.js` 0.66 s). For the big package
files whose `import(` is only in strings and comments, the answer is fixed by their text: a list made offline (84
files of 64 KB or more from next 16.3.0/16.3.8, TypeScript 5.9.3/7.0.2, Astro, Nuxt and others) holds each one's
length and a 64-bit hash of its text as the loader has it, and a match skips the parse. Hashing 6 MB is ~50 ms on the
phone. Any other file goes through the parse as before.

## Hypothesis

npm packages are byte-identical wherever they're installed, so a verdict computed once holds on the phone. Keep if
the lookup costs far less than the parse and every listed file's verdict is the parse's.

## Evidence

The generator runs the loader's own rewrites (`nextAtRoot`, no `#!` line) and Sucrase's parse; of 422 big files with
`import(` text, 84 have no import or export token and are listed. Phone effect measured with
[tsc-showconfig-ahead](tsc-showconfig-ahead.md) (its thread went 2.5 → 0.22 s with the list).

### Reproduction

`cd packages/node && node scripts/import-verdicts.mjs ../../apps/demo/examples/*/node_modules ../../apps/demo/node_modules
/tmp/large-next-app-mac/node_modules <other projects>/node_modules`.

## Decision

Shipped in 0.1.64. A 64-bit hash plus the length; a wrong match would leave a real `import(` unrewritten, judged
negligible.

## Revisit when

A new Next or TypeScript version is common (regenerate the list), or a listed file fails to load.

## Next experiment

Regenerate from the versions RepoGo users install most; measure the hash cost on the phone directly.
