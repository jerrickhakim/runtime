# One compiled wrapper per primordial

- ID: `primordial-wrappers`
- Tags: vendor, path, url, querystring, cpu, chromium, webkit
- Status: **rejected**
- Evidence scope: exploratory probe and desktop API microbench A/B (all 78 cases); phone not run
- Last checked: 2026-10-08 at `197b146` (others' uncommitted `memory.js` work in the tree, in neither build), fresh measurement
- Implementation or relevant code: [vendor/node-lib.js](../../packages/node/src/vendor/node-lib.js) `uncurry`, written by [vendor-node.mjs](../../packages/node/scripts/vendor-node.mjs); the trial was reverted
- Related: [benchmark-validity](benchmark-validity.md), [filesystem-resolution](filesystem-resolution.md)

## Current conclusion

Leave `uncurry` as it is. The shared `(self, ...args) => fn.apply(self, args)` wrapper is slow in an isolated loop, but Node's path, url and querystring modules run no faster with one compiled wrapper per primordial, in Chromium or WebKit.

## Hypothesis

Node's vendored modules call every primordial (`StringPrototypeCharCodeAt` and the rest) through one closure, so its `fn.apply` call site sees every method. Compiling a wrapper per method (`new Function`) would keep each site to one method and make path's character loops run like direct calls. Keep if path cases improve ≥1.5× in either engine with nothing slower; drop if within the spread.

## Evidence

Exploratory probe ([benchmarks/probes/uncurry.js](../../benchmarks/probes/uncurry.js), one page per engine): three uncurried String methods in a loop took 0.051 µs while only one method had gone through the wrapper, then 0.399 µs in Chromium and 0.601 µs in WebKit, against 0.049 / 0.055 µs for direct calls. `Function.prototype.call.bind` was slower still (0.42 / 1.2–1.4 µs).

A/B ([benchmarks/LOG.md](../../benchmarks/LOG.md), "Primordials one function each", 2026-10-08): runtime `c8a661547085` (base) and `a1686451735e` (change), `bench:apis`, all 78 cases, base, change, base, change, Chromium 151.0.7922.34 and WebKit 26.5. path.join 0.161, 0.163 → 0.168, 0.175 µs Chromium; 0.291, 0.295 → 0.281, 0.292 µs WebKit. path.relative 0.226, 0.227 → 0.216, 0.230 / 0.578, 0.594 → 0.603, 0.619 µs. No case moved beyond its spread. WebKit util.format and querystring had spreads of 78–330% on both sides. Another session ran `bench:apis` until 04:20, two minutes before these runs.

Inferred: in the real modules the JITs inline through the shared wrapper, or the wrapper isn't where those functions spend their time. Not profiled.

### Reproduction

`node benchmarks/probes/probe.mjs benchmarks/probes/uncurry.js` (probe page; the harness holds this Mac's path). For the A/B, change `uncurry` in `vendor-node.mjs` to `(fn) => new Function('fn', 'return function (self, ...args) { return fn.apply(self, args) }')(fn)`, run `node packages/node/scripts/vendor-node.mjs` on Node v22.19.0 (output identical to the edited file), `bun run ship`, snapshot the build, then `bun run bench:apis --build <folder>` alternating with the base. Raw: `benchmarks/2026-10-08_04-22-05` … `04-25-09_runtime-apis.json` (local only).

## Decision

Rejected and reverted, not committed. No measurable difference.

## Revisit when

A profile of a real load shows primordial calls (StringPrototype…, ArrayPrototype…) as self time in vendored modules.

## Next experiment

None needed.
