# Runtime Lab for Android

Runtime Lab's twin (`apps/lab`) for Android: it runs a case `lab.mjs stage` wrote on an emulator or a phone, in
Android's WebView, and records the same report (`results/report.json`). A Kotlin loopback server answers the runtime's
files, NodeFS's routes (`NodeFS.kt`, `Sources/NodeFS/NodeFS.swift`'s port) and the runtime's outbound fetches; one
WebView hosts the runtime's page (`host.html`), another loads the site.

```sh
node apps/lab/scripts/lab.mjs stage ~/Desktop/apps/large-next-app.com/code --install --checks <checks.json>
node apps/android/scripts/android.mjs install --serial <adb serial>   # builds with Android Studio's JDK
node apps/android/scripts/android.mjs run apps/lab/.runs/<case> --serial <adb serial>
```

- **Two ports:** the site on one, the runtime's page and NodeFS on another. Chrome keeps 6 connections per host and
  port, and on one port the site's requests waiting on the runtime left its worker none for NodeFS.
- **Not cross-origin isolated in WebView:** WebView gives no `crossOriginIsolated` or `SharedArrayBuffer`, so the runtime
  runs without its OPFS store. `--chrome` runs the runtime's page in Chrome instead, which is isolated: the app opens
  `assets/shell.js`'s page there, shows the site in a `credentialless` iframe, and answers the site's requests through
  the page over a control port. The app holds a foreground service meanwhile; the device must be free to bring Chrome
  to the front.
- **A phone on another Mac's adb:** forward that Mac's adb server (`ssh -f -N -R 5038:localhost:5037 <build mac>`), then
  set `ADB_SERVER_SOCKET=tcp:localhost:5038` on the build Mac.
- Vite cases (`--bundler`), edits for static cases, restarts and native SWC aren't supported yet.
