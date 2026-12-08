---
name: next-hmr
description:
  How Next.js HMR works in the runtime, on desktop (the demo, localhost:3000) and on the iPhone (RepoGo), and how to
  test or debug it. Use when a Next.js edit reloads the page instead of updating it, shows a white or blank preview,
  doesn't show at all, or when changing anything on the HMR socket's path (worker.js, host.js, session.js, sw.js,
  the SDK's preview.ts, RepoGo's LocalSites.swift).
---

# Next.js HMR in the runtime

Next runs as real `next dev` (webpack) in the worker, and its watcher sees edits through polled `fs.watch`
(`packages/node/src/watch.js`, 1 s, or at once on `repogoChanged`/`write`). Webpack already rebuilds incrementally
and writes hot-update files. **HMR only needs Next's own socket, `/_next/hmr?id=…` (Next 16), to reach Next.**
Don't build script diffing or DOM swapping: Next's client and React Refresh do it, keep state, and refresh server
components (`serverComponentChanges` → `router.hmrRefresh()`).

## The socket's path

**Worker** (`packages/node/app/worker.js`, after `createServer`): `server.on('upgrade')` hands `/_next/hmr` to
`app.upgradeHandler`. Next would attach this itself through the first request's `req.socket.server`, which the
runtime's sockets lack. Only HMR goes to it: Next's handler `socket.end()`s anything it doesn't own, which would
kill a project's next-ws routes.

**Desktop** (a Service Worker can't see WebSockets):
- `sw.js` injects a `WebSocket` replacement into the app's HTML (`quietHMR`). HMR sockets go over the origin's
  `BroadcastChannel('repogo-sockets')` to the session page; the rest are native.
- `session.js` speaks the protocol to the worker as a browser would: the upgrade request, then frames (masked going
  in, unmasked coming out), via `repogoSocketOpen/Send/Close`. Bytes come back through host.js's `socket` event, to
  `window.repogoOn.socket` (a page) rather than Swift's `nodeSocket` handler.
- If no session answers in 10 s or the server takes no upgrade, the socket opens and stays quiet (the old
  behaviour), so Next's client never reload-loops.
- The SDK's preview (`packages/runtime/src/preview.ts`, `session.preview`) decides what an edit through
  `session.fs` (or `changed()`) needs: nothing when the page reported `repogo-hmr` (sw.js posts it on Next's first
  `sync`, or when Vite's socket opens); the catch-up when it's hydrating; otherwise a reload, which keeps the old page
  on screen until the new one has content.

**iPhone** (RepoGo, `RepoGit/Sources/LocalRPC/LocalSites.swift`): the preview's socket comes in as a pipe.
`openSocket` relays `/_next/hmr` to the worker byte for byte (`relay`, the same path as Vite's HMR and next-ws).
Older `/_next/` paths, or a relay that fails, are answered in Swift and reload on save (`reloadPage`). `saved()`
always calls `sites.changed(port)` (the watcher's fast path) and sends `reloadPage` only to Swift-answered sockets.

## The traps (each cost a debugging round)

1. **A save during hydration is lost.** The socket opens only after React hydrates, 3–4 s after the HTML. Next's
   client applies a rebuild on `built`, never on the `sync` a new socket gets first, so a rebuild finished before
   the socket opened is never applied.
   - Desktop: the preview (`edited()`) waits for `repogo-hmr` until 10 s after the page loaded, then posts
     `repogo-hmr-catch-up`. sw.js fires a synthetic `built` (the sync's hash) and `serverComponentChanges` on the
     socket. A page loaded more than 10 s ago without HMR has none, and reloads at once.
   - iPhone: Swift records when each port last served a page (`isPage`) and each project's last save. A relayed HMR
     socket opening after a save newer than its page gets one `reloadPage`, after the server's 101.
2. **`Router action dispatched before initialization`** (WebKit hydrates slower). `serverComponentChanges` before
   the app router exists throws. The catch-up waits for `window.nd`, which Next's dev build sets in an effect once
   the router runs. `__NEXT_HYDRATED` is test-mode only.
3. **A client-only `built` doesn't change a server component.** `page.tsx` edits need `serverComponentChanges` too.
4. **Playwright's `framenavigated` fires on `history.replaceState`** (Next does that after a refresh). Check
   `performance.timeOrigin` before and after: unchanged means no reload.
5. **The demo serves the shipped runtime** (`Sources/WebRuntime/Runtime/node`) and the SDK's built `dist`. Run
   `bun run ship` after editing `packages/node/app/*`, `bun run build` in `packages/runtime` after editing the SDK,
   then hard-reload so the browser takes the new sw.js.

## Test on desktop (Chrome and WebKit)

`apps/demo/tests/preview.spec.ts` covers this in Chrome and WebKit (`npx playwright test tests/preview.spec.ts
--project=chromium`, then `--project=webkit`). For anything else, a scratch spec in `apps/demo/tests/`, deleted
afterwards (other sessions commit this tree):
- Open `/examples/next-app` and wait for the heading (the frame is `.preview-app iframe`).
- Edit `app/page.tsx` in the editor (`replaceCode` from `tests/edit.ts`) and save.
- Expect the new heading. Check client state survived (click the counter first) and that `timeOrigin` didn't change.
- Run both cases: **save 1.5 s after the heading** (during hydration, trap 1) and **8 s after**.
- Run each engine on its own: running them in parallel, alongside the demo's own Fast Refresh, gave a false failure.
- WebKit needs a config override, since the default config only runs `streaming.spec.ts` on it:
  `projects: [{ name: 'webkit', testMatch: '<spec>', use: devices['Desktop Safari'] }]`.

Expected: `[HMR] connected` and `[Fast Refresh] done` in the frame's console. Edits showed in ~2.9 s (Chromium) and
~3.9 s (WebKit) on 2026-10-05. Then run `npx playwright test tests/demo.spec.ts -g next-app` and
`cd packages/node && bun run unit`.

## Test on the iPhone

1. RepoGo must pin a runtime with the worker's upgrade handler (0.1.29+). Deploy with `bun run ios-deploy`
   (iPhone Air) or `ios-deploy:14pro` from RepoGo's root. Check `xcrun devicectl list devices` for which phone is
   connected.
2. Open the Next project in RepoGo. Edit from the Mac with `scripts/push-file.sh` (beside this file). It pulls a
   file from the phone, runs your edit command on it, and copies it back. A copy from outside RepoGo skips
   `saved()`, so the watcher finds it on its 1 s poll; a save in RepoGo's editor is faster.
3. Read the logs (log server on :3939, see AGENTS.md):
   ```sh
   curl -s -X POST localhost:3939/query -H 'content-type: application/json' -d '{"sql":"SELECT timestamp, substr(message,1,200) m FROM logs WHERE source=\"app\" AND category=\"node\" AND (message LIKE \"%WebSocket%\" OR message LIKE \"Saved %\" OR message LIKE \"% GET %\") ORDER BY id DESC LIMIT 30"}'
   ```
   - Working: `WebSocket /_next/hmr?id=… relayed to the server on port …`, then on save
     `Saved …: 1 page(s) update through HMR, 0 reload` and a quick `GET / 200` (the server-component refresh).
     No new `relayed` line after a save means no reload.
   - Not working: `WebSocket /_next/hmr… opened on port` (answered in Swift), or `got close` and then a new socket
     after each save (a full reload).

Verified 2026-10-05 on the iPhone Air with RepoGo on runtime 0.1.29 and large-next-app (port 5173): a text change to
its hero showed without a reload.
