# Next's tsc --showConfig run ahead on a thread of its own

- ID: `tsc-showconfig-ahead`
- Tags: next, typescript, child-process, workers, first-open, ios
- Status: **shipped** (0.1.64; not yet deployed in RepoGo)
- Evidence scope: 14 Pro Runtime Lab A/B (next-app, 2+2, with [import-verdicts](import-verdicts.md)); desktop A/B both
  engines; output equivalence with native tsc
- Last checked: 2026-10-09 at `ec3f3bc`+wt, fresh measurement; runtime.js `1b02819ceb1b` → `dd0c64594393`
- Implementation or relevant code: [worker.js](../../packages/node/app/worker.js) `nextChildrenAhead`, `CHILDREN_AHEAD`;
  [process.js](../../packages/node/app/process.js); [child-process.js](../../packages/node/src/child-process.js)
  (`runNode.ahead`); [runtime.js](../../packages/node/src/runtime.js) `childrenAhead`
- Related: [import-verdicts](import-verdicts.md), [dynamic-import-precheck](dynamic-import-precheck.md)

## Current conclusion

Next 16.3 sets `experimental.useTypeScriptCli` by default, so loadJsConfig spawns `tsc --showConfig --project
tsconfig.json --pretty false` at every start, to read six compiler options. A child process runs on the runtime's own
thread, so Next waited for TypeScript's 6 MB compiler to load: 3.1 s of an iPhone 14 Pro's first open (1.94 s of it
Sucrase's check of `_tsc.js`). The same command now starts with Next on a nested worker (`process.js`, reading NodeFS
routes), and the real spawn takes its output unless the runtime has since written a file it read or a folder it listed
outside `.next`. With [import-verdicts](import-verdicts.md) the thread takes ~0.22 s on the 14 Pro and Next never waits:
first open 11.35 / 11.23 → 7.80 / 7.59 s, Next ready 5.99 → 2.10 s; restarts unchanged (4.6 s).

## Hypothesis

The command's inputs are on disk and predictable when Next starts; running it in parallel takes it off Next's critical
path. Keep if output equals the inline run's, first opens improve on the phone and restarts don't regress.

## Evidence

[benchmarks/LOG.md](../../benchmarks/LOG.md#2026-10-09--nexts-tsc---showconfig-run-ahead-and-import-verdicts-14-pro-first-open-113--77-s):
- **Output:** the thread's `--showConfig` output against native Node's `tsc` on next-app: `compilerOptions` equal, 19
  files each.
- **First build failed on the phone** (2 runs): the relay's MessagePort wasn't in the transfer list, and the error
  stopped Next's start; now transferred, and any error leaves the command to run inline.
- **Without the verdicts** (2 runs): the thread had no OPFS store and took ~2.5 s; Next waited ~2.3 s; restarts went
  4.6 → 6.9 s. Not shipped that way.
- **With the verdicts** (released): thread 0.22 s, waited 0–3 ms.
- **Desktop** (3+3): next-app first open 3.91 → 3.80 s Chromium, 4.91 → 4.24 s WebKit; reopens within spread; nest
  first open 0.94 → 0.86 s, reopen 279 → 299 ms (one 374 ms run; unexplained, nest doesn't spawn tsc).

Not measured: RepoGo; memory of the extra worker (it ends when its run is taken or after 60 s).

### Reproduction

Phone: Lab cases staged from a worktree at `ec3f3bc` and from this tree, `node apps/lab/scripts/lab.mjs run <case>
--device <id>`, alternated. Desktop: `experiments/worker-cold/run.mjs`, alternated. Raw:
`benchmarks/2026-10-09_05-15-00_lab-tsc-ahead-next-app.json`, `benchmarks/2026-10-09_05-50-00_tsc-ahead-desktop.json`.

## Decision

Shipped in 0.1.64, on by default (`CHILDREN_AHEAD`). Only `tsc --showConfig` for Next on NodeFS routes; the output's
`files` may predate Next's own writes to `.next`, which Next doesn't read.

## Revisit when

Next stops spawning tsc (useTypeScriptCli off by default), a project's tsconfig depends on something written during
start, or the thread's run outlasts Next's request (`child-ahead` lifecycle line, `waitedMS`).

## Next experiment

One RepoGo first open after deploying 0.1.64, reading the `child-ahead` line.
