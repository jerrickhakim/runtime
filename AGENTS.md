# Runtime

The Node runtime, NodeFS and the Swift that serves them to a web view (`WebRuntime`), and the Vite bundler, which only
the demo uses now (it shipped to apps up to 0.1.62). `README.md`
says what each folder holds and how to build, ship and test.

## This repository is public

Everything committed here is published. Never commit:
- device identifiers (UDIDs, devicectl IDs): write `<device-id>` and take real ones from `--device` or the environment;
- home paths (`/Users/<name>/…`): write `~` or a path relative to the repo;
- Apple team IDs, keys or tokens: Runtime Lab reads `DEVELOPMENT_TEAM` from `apps/lab/local.env` (git-ignored);
- the names of private projects a benchmark ran on: name them by what they are (`large-next-app`, `a Next 14 app`);
- other browser runtimes by name, or comparisons with them: measure this runtime against its own releases and real Node.

## Performance findings

Start performance work at [performance/INDEX.md](performance/INDEX.md), then read the related findings and
current code. The index is the current navigation summary; one finding per idea owns its conclusion.
[benchmarks/LOG.md](benchmarks/LOG.md) keeps measurements, [TIMELINE.md](TIMELINE.md) keeps dated decisions
and releases, and experiment folders keep reproduction code. Historical entries describe their time, not
necessarily what is enabled now. Use [performance/TEMPLATE.md](performance/TEMPLATE.md) for new findings.

- **Read before proposing.** Search the index, related findings, experiments and recent commits. Reuse a stable
  finding ID across retries; link related ideas. Split independently testable hypotheses into separate findings.
- **State the hypothesis first.** Name the workload, mechanism, metric and keep/drop criteria. Exploratory
  probes are allowed, but label them exploratory. Rank candidates by expected real-workload benefit and evidence,
  not their ratio to native Node. Consider removing work before replacing its implementation.
- **Separate adoption from evidence.** Use the index's status vocabulary and an independent evidence scope.
  Distinguish a proposal, source implementation, rebuilt artifact, released tag and deployed app. A microbench
  win, passing compatibility check or shipped change does not establish a phone speedup.
- **Separate observation from explanation.** Label measured facts, inferred causes and unknowns. Record
  latency, CPU work across relevant processes/workers, blocked time, memory and idle wakeups separately where
  available. Moving work to a worker or shortening a wait does not prove lower CPU. Never sum nested profiler
  times or overlapping worker times as end-to-end latency. State metrics that could not be measured.
- **Verify what ran.** Record both builds and artifact identities, engine/device, conditions, feature flags and
  the active implementation, including WASM versus fallback. A successful fetch alone does not prove the WASM
  kernel ran. Consult [benchmark-validity](performance/findings/benchmark-validity.md) for known harness
  limitations; do not use fallback timings as WASM results.
  Profile separately from timing. Rebuild and snapshot appropriately before comparing.
- **Preserve unfavorable results.** Keep crashes, timeouts, regressions, skipped cases and inconclusive results.
  Do not retry away a failure. Follow the phone procedure below; a proposed experiment does not override it.
- **Give retries a reason.** Before revisiting rejected or disabled work, name the changed assumption or new
  evidence in its finding. A different language or library alone is not evidence of a better result.
- **Keep current conclusions current.** On a decision, update the finding and index; append its decision to the
  timeline. Link superseding findings. Preserve historical measurements, annotating invalidated conclusions
  rather than erasing the evidence. Check source, flags, release and deployment when documents disagree.
- **Finish the record with the work.** Every benchmark still gets the log row, section and raw report required
  below. Include the finding ID in new log/timeline entries. Update its evidence, limitations, next experiment
  and last-checked commit in the same change. Documentation-only reviews say that no new benchmark ran.
- **Make evidence survive the session.** Commit decisive numbers and limitations even when raw JSON/traces are
  local. New experiments need tracked minimal reproduction code, fixture identity and commands. Much of legacy
  `experiments/` is ignored: deliberately include only needed source/fixtures, never blanket-add ignored outputs.
  Identify unavailable historical artifacts rather than inventing samples or silently substituting a new test.
- **Keep rules small and durable.** Current implementation state belongs in findings, not duplicated in these
  instructions. Maintain the index as navigation; full methods and sample tables belong in the benchmark log.

## Real repos

[apps/demo/REPOS.md](apps/demo/REPOS.md) tracks every public GitHub repo we've tried in the demo, and how it did in
Chrome and Safari (Playwright's Chromium and WebKit). It is the measure of "more projects run": Node's own tests
(`node-suite`) say whether an API behaves, a repo says whether a project starts.

- **Test:** with the demo running (`bun run demo`), from `apps/demo`: `node scripts/try-repos.mjs --untested --record`
  for Chrome, then the same with `--webkit` for Safari. `--tracked` reruns every repo; names (`owner/repo`) run just
  those. One repo at a time, 240 s each (`--timeout`). `--record` writes each result into the repo's column as it
  comes: `works`, `broke` with the first error, or `timeout`, with the date and the runtime commit. Screenshots and
  each failure's console go to `test-results/try-repos/` (or `--out`).
- **After a runtime change:** `bun run ship` first (the demo runs the shipped files), then rerun the repos it could
  affect, in both browsers. A result is one run; a repo that fails once may be flaky, so say so in its note rather
  than rerunning it until it passes.
- **Adding repos:** a row per repo (`| owner/repo | Framework | Source | untested | untested | |`), from a search or
  a user. Prefer maintained, unarchived starters and templates with a `dev` script at the root; a monorepo, or one
  that needs a database, API keys or a backend to show a page, is likely to fail for that reason: note it.
- **Fixing one:** read its console (the report's failure section), reproduce the failing module in the runtime under
  Node where you can (a small `createRuntime` script with the package's files), fix it in the runtime with a unit
  test, ship, and rerun the repo in both browsers. Write why it failed and what fixed it in the Notes column.
- **The home page's list** is `apps/demo/lib/tested-repos.json` (what visitors see, with an iPhone result too). Add a
  repo there only once it works in Chrome; keep both files agreeing on its results.

## RepoGo

Maintainers only: this section assumes a RepoGo checkout beside this one. RepoGo (`~/Desktop/apps/repogo/codev2`,
or `REPOGO_DIR` for `scripts/repogo-bench.mjs`) is the app that ships this package: its phone-local environment ("This
iPhone", `apps/swift/Packages/RepoGit`, LocalRPC) links `WebRuntime` pinned to an exact tag. The two repos stay in
step:

- **Whatever is about running a project lives here**, in `WebRuntime` or the runtime itself: what a folder serves
  (`SiteFiles.swift`), the command a site runs (`devCommand`), the hidden web view that hosts the runtime's page and
  its Swift calls (`NodeSiteHosts.swift`), the page API in `packages/node/app/host.js`, package installs
  (`NodePackages`), WebSocket upgrades and NodeFS's routes. RepoGo keeps only what is RepoGo's: ports, pipes and the
  host's RPC (`LocalSites`), the window a web view goes in, its logger, and environment variables and secrets.
- **RepoGo may prove a runtime change first**, on a real iPhone, when that's quicker. Once it works, the code moves
  here in the same piece of work, and RepoGo keeps no copy of it.
- **A change to host.js's page API ships with its Swift side** (`NodeSiteHosts`) in the same commit and tag.
- **What runs a change, and when:**
  - **The demo** (`bun run demo`, `bun run bench`) runs the shipped files in `Sources/WebRuntime/Runtime`, not
    `packages/`. After changing `packages/node` or `packages/bundler`, run `bun run ship`. After changing
    `packages/runtime` or `packages/git` (the SDKs the demo imports from `dist`), run `bun run build` in that package.
    The running demo picks the new files up on a page reload; it needs no restart.
  - **RepoGo on the iPhone** runs only a pushed tag: it fetches `WebRuntime` from GitHub at the pinned version. Its
    benchmarks (`scripts/repogo-bench.mjs`) need a release, the pin bump and an `ios-deploy` first. Until then they
    time the old tag.
- **A release:** `bun run ship` and `bun run ship:check`, commit with the shipped files, tag `X.Y.Z`, then push the
  commit and the tag (`git push && git push origin X.Y.Z`). Then pin it in RepoGo with `bun run runtime-pin X.Y.Z`
  from RepoGo's root: it sets `RepoGit/Package.swift`, `project.pbxproj` and both `Package.resolved` files together,
  with the revision GitHub has for the tag, and fails if the tag wasn't pushed. Don't edit them by hand.
- **Test on WebKit as well as Chrome.** The phone runs the runtime in WKWebView: an error's wording, `self`, and
  what a page may do without cross-origin isolation differ from Chrome, and the demo's Playwright tests run WebKit
  for only five specs (`apps/demo/playwright.config.ts`). RepoGo's `bun run ios-examples` copies this repo's examples to the iPhone to try them there.

Lab (`apps/lab`) still has its own web view code (`Lab.swift`); it should move to `NodeSiteHosts` too.

## Trying the runtime on the iPhone, in RepoGo

- **Install RepoGo with this runtime:** after a release and the pin bump, `bun run ios-deploy:14pro` from RepoGo's
  root builds a Debug app, installs it on the iPhone 14 Pro and launches it (plain `ios-deploy` targets the default
  phone). It builds RepoGo's working tree as it is, other sessions' uncommitted work included.
- **Its logs:** see "Reading RepoGo's logs" below.
- **Timing sites on the phone: `scripts/repogo-bench.mjs`, not a loop of your own.** It opens each site once, from a
  fresh launch of the app (so it loads alone), by a `repogo://browser` deep link, reads the logs at 15, 30 and 45 s,
  and moves on as soon as the page answered or the web process ended, or at 45 s ("not done by 45 s"). Three sites
  take ~2 minutes: `node scripts/repogo-bench.mjs next-app sveltekit-3 nuxt` (`--device <devicectl
  id>`, default the 14 Pro; `--version <tag>`, default the tag of RepoGo's last deploy, from its deploy log). It saves
  `benchmarks/<date>_<time>_repogo-<version>.json` with the version and device, and prints this run against the
  latest saved run of another version on the same device. Keep to it:
  - **Run it once, on the new version only.** One round (the default), no repeats. The previous version's run is
    already saved: don't reinstall the old tag to run it again. Deploy the new tag, run the script, and read the
    comparison it prints. The saved JSON is gitignored, so also put both versions' numbers in `benchmarks/LOG.md`,
    the lasting record.
  - **Don't wait for the logs to go quiet:** Nuxt and Next keep logging (HMR, polling) for minutes after the page.
  - **Don't re-open or retry a site** that didn't load: record what happened (ended, not done) and move on. A crash
    or a stuck page is a result, and a retry hides it.
  - **Don't open the sites in one launch:** the next site's run mixes into the first's logs, and RepoGo restores old
    tabs, starting other sites beside it. A fresh launch per site keeps one site per launch.
  - **Ports are per phone, and change when a copy is new to it:** a bare name reads its port from the phone's
    `Library/Application Support/LocalHost/sites.json` (`<name>` or `<name>-example`); `name:port` overrides it.
  - **No saved run to compare with** (a new device, or the first run on this Mac): say so and record the one run.
    Run the old version only if the user asks.
  - **A difference that may be chance** (sveltekit-3's web process ending on the 14 Pro): report it as one run's
    result, with the earlier ones from `LOG.md`. Rerun or alternate builds only if the user asks.
- **A site's port:** each project on the phone has its own port, chosen by RepoGo (`LocalSites`) and kept per
  folder, so it stays the same between runs. Read it from the `Starting … for port <port>` log line, or from the
  RepoGo browser's tabs (its `list` action). The Next sample `next-phone-test-app` was on 5179.
- **Which pages are cross-origin isolated:** only the runtime's own files,
  `http://localhost:<port>/__repogo/node/runtime/…`, which `NodeSites` serves with COOP and COEP. The runtime's
  hidden page is one of them, so SharedArrayBuffer and `Atomics.wait` work there. A site's own pages (its preview)
  are not isolated, so `SharedArrayBuffer` doesn't even exist in them; that's deliberate, since isolation would
  stop them loading other sites' resources.
- **Checking something in an isolated page with RepoGo's browser tool** (the `repogo` MCP's `browser`): the hidden
  runtime page isn't one of its tabs, so `open` a sibling with the same headers in a new tab, leaving the user's tab
  alone, `evaluate` there, then `close` it:
  `http://localhost:<port>/__repogo/node/runtime/loader.html` (the "starting" page, harmless to open). **Never open
  `host.html`:** serving it clears the site's Next static output, which breaks the running site. On 2026-10-05 this
  showed `crossOriginIsolated: true`, and a page ↔ worker round trip through a SharedArrayBuffer with `Atomics.wait`
  took 0.08 ms (median of 200).
- **Filesystem performance:** check the [OPFS package-cache finding](performance/findings/opfs-package-cache.md)
  and the actual session's filesystem mode before attributing calls to Swift or OPFS. Cached, uncached and
  shared-file paths differ. Filesystem changes belong in the runtime and reach RepoGo by a tag.
- **Recording what was measured:** see "Benchmarks: record enough to find a regression" below.

## Benchmarks: record enough to find a regression

Every benchmark, desktop or phone, A/B or a single number, goes in `benchmarks/LOG.md`: a row in the table at the
top, a section below it, and the raw numbers beside it (`benchmarks/<date>_<time>….json`; RepoGo loads as their
dev-log rows; git ignores them, so the section must carry the numbers that matter). A decision it leads to (ship,
flag, revert, drop) also gets an entry in `TIMELINE.md`. A number nobody can tie to a commit and a browser can't show
a regression later, so each one records:

- **The commit:** `git rev-parse --short HEAD` when it ran, and `+wt` with what was uncommitted if the tree was
  dirty (`git status --short`). An A/B records both sides, `baseline → change`. For RepoGo, record the runtime
  tag and commit it was built with (the deploy log prints `Runtime: … @ <tag>`), and RepoGo's own commit when its
  code matters. `bun run bench` saves the commit itself; anything run by hand must add it.
- **Where it ran:** each engine with its version. **Test all three where they apply** and say which you skipped:
  - **Chrome:** desktop Chromium (Playwright's, or Chrome), with its version.
  - **Safari:** desktop WebKit (Playwright's `webkit`, or Safari), with its version. It's closest to the phone, but
    not the same: Playwright's WebKit profiles are ephemeral unless made persistent, which changes storage and OPFS.
  - **iOS:** WKWebView on a real iPhone: the device, the iOS version, and the app it ran in (Runtime Lab, or a
    RepoGo Debug build). The phone is what ships; a desktop number alone doesn't prove a phone result.
- **The conditions:** cold or warm, how many runs, and the order for an A/B (alternate baseline and change, two of
  each at least, and report the spread as well as the median). **RepoGo phone timing is the exception:** use the
  single new-version run and saved comparison above; do not run an old version or repeat without the user's
  instruction. Note anything else running that could skew it.

**Finding a regression:** when a number gets worse, look up the last row for the same benchmark and the same
engine, then `git log --oneline <its commit>..HEAD` lists the suspects. For desktop, re-run the old and new commits
in the same conditions before blaming one; if needed, bisect staged lab cases (`apps/lab/scripts/lab.mjs stage`
snapshots the runtime as the tree is when it runs). On RepoGo phones, compare the saved results first. Repeated
or old-version device runs require the user's instruction; until then report the difference without attributing
it to a commit. Check the related performance finding for previous failures and confounding conditions.

## Reading RepoGo's logs: how long a site took to load

A Debug build of RepoGo sends its logs through `RemoteLogger` to RepoGo's log server on the Mac
(`apps/log-server` in RepoGo, `http://localhost:3939`, stored in `dev-logs.sqlite`; RepoGo's `dev-logs` skill has
its routes). `NodeServers` logs everything the runtime says under category **`node`**, source `app`. A refused
connection means the log server isn't running (`bun run log-server` in RepoGo), not that there are no logs. Read
only: never `DELETE /logs`, and never print secrets from a payload.

**The quick way:** `bun run repogo:load` prints the latest load's timeline. Pass a project's folder name
(`bun run repogo:load large-next-app`), or `--port <port>`, and `--json` for the numbers.

**By hand,** with read-only SQL: `curl -s -X POST localhost:3939/query -H 'content-type: application/json'
-d '{"sql":"SELECT timestamp, message FROM logs WHERE source=\"app\" AND category=\"node\" ORDER BY id DESC LIMIT 50"}'`.

- **Finding a load:** `message LIKE 'Starting % for port %'`. The newest such line is the latest load, and its port
  ties the lines below to it. A project by name: `message LIKE '<folder>: environment.json%'`, logged as it starts.
- **Timestamps are whole seconds**, stored as text like `2026-10-05T04:48:43Z`. Compare them with
  `strftime('%Y-%m-%dT%H:%M:%SZ', …)`, not `datetime()`, whose format differs. For anything finer, use the
  `elapsedMS` in the runtime's lifecycle lines, which counts from the runtime's start.
- **The worker's lines** begin `log:` and carry the run's id (`"run":"…"`), not the port. Swift's lines carry the port.

What the lines of one load say, in order:

| Line | Means |
|---|---|
| `Starting Next.js on port <port> early: its project was opened` | The project opened; RepoGo starts Next before the preview asks |
| `Starting next dev for port <port>` | The hidden runtime host is created |
| `lifecycle port-listening port <port>: <s> seconds` | The app answers on the port (0.1.21+), so the page can load |
| `lifecycle host-page-loaded port <port>: <s> seconds since host creation` | The runtime's page loaded (3.2 s before 0.1.21, ~0.08 s since) |
| `crossOriginIsolated: true` | The page may use SharedArrayBuffer |
| `log: lifecycle {"phase":"compiler-setup" / "next-module-loaded" / "next-prepared", "elapsedMS", "stageMS"}` | Next's startup; `next-prepared`'s `elapsedMS` is the server being ready |
| `The server started in <s> s` | The same, as Swift saw it |
| `log:  GET / 200 in <s> (next.js: …)` | The first page compiled and answered (two spaces after `log:`) |
| `log: lifecycle {"phase":"response","request":N,"handlerMS","elapsedMS"}` | Each request; the first page's `elapsedMS` is when it was done |
| `log: lifecycle {"phase":"swc-pool","when":"settled","calls","workerMS","roundTripMS","parallelism"}` | SWC during a compile: work against waiting |
| `log: lifecycle {"phase":"request-filesystem","operations":{…}}` | NodeFS calls so far: `loopback:*` are round trips to Swift (`sources` is async), `filesystem:*` what the runtime answered |
| `lifecycle swift-response port <port>: startupWait=…, workerRoundTrip=…` | How long a request waited for the server, then for its answer |
