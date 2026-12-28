# Reuse the verified SWC files during a browser install

- ID: `swc-install-reuse`
- Tags: install, next, chromium, gzip
- Status: **implemented**
- Evidence scope: isolated Chromium cached install A/B and mixed desktop app A/B. No iOS measurement.
- Last checked: 2026-12-27 at `7f8a33e+wt`, rebuilt runtime.js `a3c290cdb024`
- Implementation: [install.js](../../packages/node/src/install.js), `install`, `unpack` and `addFromRegistry`
- Related: [benchmark validity](benchmark-validity.md), [shared SWC transform cache](shared-swc-cache.md)

## Current conclusion

Keep the change for projects that install the same SWC archive twice. In Chromium it saved a median
44.5 ms on the isolated cached installation of the Next.js example. Whole-page results were mixed.
This affects browser installs from supplied files. Swift installs and SWC execution are unchanged.

## Hypothesis

When a project already installs the compiler that Next expects under next/wasm, avoid a second
archive read, digest and gzip expansion on the install path. Keep if the install improvement is
repeatable with identical results, edits work and the app shows no consistent regression.
Reject if the registry integrity check or independence of the two copies is lost.

## Evidence

[Benchmark log](../../benchmarks/LOG.md#2026-12-27--swc-install-reuse) records the samples and failures.
Chromium cached install, 5+5, 514.6–615.0 → 476.8–504.6 ms. Every pair went from two SWC
archive lookups to one and produced byte-identical compiler binaries. In the demo the Chromium median
cached install improved 35 ms, but cold install and both page medians rose within overlapping spreads
(3+3). WebKit 2+2 completed without reporting any package cache hits. CPU, waits, allocations, peak
memory and idle wakeups were not measured.

### Reproduction

Use Bun 1.3.10 and `bun run setup`. In separate checkouts of `7f8a33e` and the change, run
`bun run ship` and copy Sources/WebRuntime/Runtime/node to fresh /tmp/base and /tmp/change folders
respectively. From the changed checkout with Playwright Chromium and WebKit installed:

```sh
node benchmarks/micro/next-install.mjs /tmp/base /tmp/change
# With bun run demo running, alternate these three times, then twice with --browser webkit.
bun run bench next-app --runtime /tmp/base
bun run bench next-app --runtime /tmp/change
```

## Decision

Implemented and rebuilt locally. No release or deployment. Continue fetching registry metadata.
Only reuse the files when both URL and verified integrity match. The in-memory filesystem copies each
write. The installer keeps the original unpacked files (about 29 MiB here) live until it places the
second copy or finishes installing. The effect on peak memory is unknown.

## Revisit when

Reassess if peak memory increases on large installs or if package placement starts taking ownership of buffers.

## Next experiment

Measure peak worker memory across alternating installs with the same lockfile. Reconsider retaining
the unpacked files if this raises peak memory materially. For page latency, profile compilation separately.
