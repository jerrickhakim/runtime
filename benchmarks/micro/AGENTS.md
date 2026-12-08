# Runtime microbenchmarks

This folder measures the browser Node runtime's APIs and larger internal workloads. Read
[README.md](README.md) for methodology and coverage. The repository's root `AGENTS.md` also applies,
especially its benchmark recording, WebKit/iPhone testing and release instructions.
Start optimization work with [the performance index](../../performance/INDEX.md), search related findings,
and update the existing finding or use [the template](../../performance/TEMPLATE.md). Keep adoption status
separate from evidence scope. Verify active WASM/fallback paths before timing and check
[benchmark-validity](../../performance/findings/benchmark-validity.md) for known harness limitations.

## Run and locate the code

Run these commands from the repository root:

```sh
bun run bench:apis
bun run bench:apis --list
bun run bench:apis --filter buffer
bun run bench:apis --filter crypto --loops 9 --sample-ms 50 --warmup-ms 300
bun run bench:apis --build /tmp/baseline/node --notes 'Baseline commit/tag; device and load conditions'
bun run bench:apis --phone <device-id>   # the iPhone (14 Pro here), in Runtime Lab: cold, then a reload
bun run bench:apis:compare benchmarks/BASE.json benchmarks/CHANGE.json
node --test benchmarks/micro/timing.test.mjs
```

- `ops.js`: API cases shared by native Node and the browser runtime. Use `--list` for the current inventory;
  coverage is curated, not every exported or internal function.
- `timing.js`: preflight, calibration, warm-up, samples and summary statistics.
- `apis.mjs` / `apis.html`: Node, Chromium and WebKit runner and browser setup. Requires the demo's
  Playwright dependency and installed browsers.
- `compare.mjs`: saved-report comparison with compatibility checks.
- `phone.js`: with `--phone`, `apis.html` is staged as a static Runtime Lab case and this runs it on load, logging one
  console line per case for Lab's report (Lab cuts lines at 8000 characters and waits 30 s per check, hence markers).
  Unlock the phone; Lab must be installed (`apps/lab/scripts/install.sh <device>`). It skips Node, Chromium and WebKit.
- `fake.js`: in-memory NodeFS fixture with runtime cache and memory layers.
- `bench.mjs` / `bench.js`: existing two-build workloads for resolution, directory listing, deep stat,
  package caches, compilation, errors and base64. See the runner's header for desktop and Runtime Lab usage.

## Measure the intended build

The API runner defaults to `Sources/WebRuntime/Runtime/node/runtime.js`; it does **not** rebuild source.
After changing runtime code, run `bun run ship` and `bun run ship:check` before measuring the shipped build.
For A/B testing, keep separate snapshots of each built `node` folder. Record an external snapshot's actual
commit/tag in `--notes`: the runner's checkout commit does not establish that snapshot's provenance.

The API runner writes raw JSON to `benchmarks/` and a table row and section to `benchmarks/LOG.md`.
Keep those records, including failures. They include runtime/harness hashes, dirty paths, engine versions,
machine, settings and conditions. Record any manual or phone measurement according to the root instructions.
Do not claim an optimization from a harness-validation run.

## Extend the suite

Add `{ name, n, run(i), verify? }` cases to `makeOps` in `ops.js`:

- Use meaningful inputs from real profiles, including representative sizes, hit/miss rates and edge cases.
- `n` seeds calibration; use the report's `iterations` for the actual batch count.
- Keep setup outside `run` unless setup is intentionally being measured. Bound writes, listeners, caches
  and other mutable state so repeated samples do not accumulate work or memory.
- Return the result or completion promise. `verify` checks a preflight result and must return true.
  Add explicit correctness predicates where possible; they do not replace Node compatibility tests.
- Name composite operations accurately: stream cases measure a complete workload, and copy cases may
  include allocation. Distinguish identity checks from comparisons of distinct equal values.
- Change harness tests when changing calibration, statistics, error handling or comparison semantics.
  Run `node --test benchmarks/micro/timing.test.mjs`, then validate affected cases in Chromium and WebKit.
- A case or harness change changes the harness hash. Rerun both builds with the same harness before comparing.

## Interpret results and choose optimizations

Prioritize **observed calls × time saved per call**, supported by profiles of real Next/Vite loads.
Profile separately from timing: wrapping every function can distort tiny operations. First consider avoiding
repeated work, conversions, allocations and bridge calls; consider hand-written implementations once the
hotspot and required behavior are understood. Preserve synchronous semantics and test relevant Unicode,
malformed input, offsets, aliasing and exceptions.

These API measurements are warm: preflight and calibration populate caches. They include dispatch,
thenable checks and scheduling where applicable. The identity case is an approximate overhead reference,
not a value to subtract. Increase warm-up and sample duration when JIT, GC or scheduling causes large spread.

Browser fs uses fake NodeFS; native Node fs uses a temporary disk directory. Their storage costs are not
equivalent. The API suite excludes real Swift transport, sync XHR, OPFS and network latency. Browser API
cases run in isolated pages with runtime globals, not the production worker. Native Node comparisons are
context, not proof of equivalent semantics or a ranking of optimization priorities.

For an optimization, alternate baseline/change/baseline/change, with at least two independent runs per
build on the same machine and engine. Retain raw samples, medians and spread. The comparator checks harness,
host, engine version and sampling settings; range overlap is descriptive, not a significance test. Investigate
errors and missing cases rather than dropping them.
The root's one-run RepoGo phone procedure takes precedence over this general A/B guidance; historical
repeated phone experiments do not authorize new repeated runs.

Finally verify cold start, first response, reopen and HMR in real apps using the demo bench, Runtime Lab and
RepoGo load logs. Test Chrome, desktop WebKit and a real iPhone where applicable; explicitly record skipped
engines. Desktop WebKit does not establish phone performance. Do not ship a microbenchmark win that regresses
real app latency, memory use or compatibility.
