# Running the hidden runtime page outside a window

- ID: `webview-inactive-scheduling`
- Tags: lifecycle, webkit, swift, ios, scheduling
- Status: **rejected**
- Evidence scope: isolated probe on the 14 Pro (iOS 26.6, Lab, app in front), one valid run; iOS 27 and app-in-background untested
- Last checked: 2026-10-08 at `1e5d7bb`+wt (probe run)
- Implementation or relevant code: [experiments/webview-probes](../../experiments/webview-probes) (`scheduling`); [apps/lab/Sources/Lab.swift](../../apps/lab/Sources/Lab.swift) (`startSchedulingProbe`); [Sources/WebRuntime/NodeSiteHosts.swift](../../Sources/WebRuntime/NodeSiteHosts.swift) (`attach`, the host's `WKWebViewConfiguration`)
- Related: [idle-site-memory](idle-site-memory.md), [idle-cpu](idle-cpu.md), [early-port-listening](early-port-listening.md)

## Current conclusion

Keep attaching the host's web view to the window. On the iPhone 14 Pro (iOS 26.6), a page in no window with
`inactiveSchedulingPolicy = .none` was not suspended, but it was throttled like `.throttle`:
- page timer ~1.1/s instead of 10/s;
- worker timer ~6.3/s;
- ~15% of the attached page's busy work.

With the default policy, the page stopped after ~3 s. The 1×1 attached page, as `NodeSiteHost` makes it, ran at full
speed. `.none` with no window would run the runtime slowly here.

## Hypothesis

With `inactiveSchedulingPolicy = .none`, a host page keeps full scheduling without a place in RepoGo's view
hierarchy. That removes the `attach` dependency, and any throttling when RepoGo moves, hides or swaps the window it
attached to. The opposite is also possible: a view outside a window may get a lower process priority. That could
change iOS's choice of which web process to end first.

- **Metric, in Lab:** a host page's timer cadence and work progress while the host is attached-and-hidden against
  unattached-with-`.none`. Measure it in front and behind another full-screen view. Also record web-process
  terminations and memory warnings.
- **Keep:** cadence and progress are equal or better, and no extra terminations.
- **Drop:** any extra suspension or termination.

## Evidence

**Probe, 2026-10-08** ([LOG](../../benchmarks/LOG.md#2026-10-08--three-webview-ideas-probed-in-lab-on-the-iphone-14-pro-shared-memory-maximum-limits-a-page-to-3-rolldown-memories-a-reply-handler-beats-sync-xhr-45-none-doesnt-keep-a-detached-page-at-speed)). Four extra Lab web views ran `tick.html` for ~39 s
through both phases, with Lab in front:

| View | Page timer | Worker timer | Busy work | Notes |
|---|---|---|---|---|
| 1×1 in the window (as NodeSiteHost) | 9.6/s | 9.6/s | 100% | 1 s between reports |
| no window, `.none` | 1.1/s | 6.3/s | 15% | gaps up to 2.1 s |
| no window, `.throttle` | 1.1/s | 6.2/s | 12% | gaps up to 2.1 s |
| no window, default | — | — | — | suspended after ~3 s |

The first run's `.none` view really had the default policy: the probe passed `.none` where an Optional was
expected, which Swift reads as `nil`. That view stopped at ~3 s like the default one. The probe was fixed (harness
`2931ca2f`) and run again; the table is the rerun, and the first run's other views agreed with it.

**External design, not ours.** Another WebView runtime sets
`configuration.preferences.inactiveSchedulingPolicy = .none` on a zero-frame hidden WKWebView "never attached to a view or window". Its docs say
this allows "detached execution; normal iOS app suspension still applies". That was tested in the simulator only.

**Platform.** [Apple's documentation](https://developer.apple.com/documentation/webkit/wkpreferences/inactiveschedulingpolicy-swift.enum.md)
lists the property from iOS 17.0. [WebKit bug 270609](https://bugs.webkit.org/show_bug.cgi?id=270609) reported that
`.none` and `.throttle` could still suspend the process. It was fixed in March 2024; the OS release carrying that fix
was not checked.

### Reproduction

`node experiments/webview-probes/run.mjs scheduling --phone <device ID>`, with Lab installed from this tree. Raw:
`benchmarks/2026-10-08_1954_lab-webview-scheduling.json` (rerun) and `2026-10-08_1952_lab-webview-scheduling.json` (first run, invalid
`.none` view); local only.

## Decision

Rejected for iOS 26.6: keep `attach`. Not tested:
- whether `.none` also helps an *attached* view when RepoGo moves it out of the window;
- iOS 27 (the Air).

## Revisit when

A newer iOS might run `.none` pages at full speed; check on the Air (iOS 27). Also revisit if RepoGo hits a
case where an attached host stops making progress.

## Next experiment

Only if asked: run the same probe once on the iPhone Air (iOS 27). Optionally, add a view that is attached with
`.none` and then removed from the window.
