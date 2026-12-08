# Security

## Reporting a problem

Please report vulnerabilities privately through GitHub's
[security advisories](https://github.com/jerrickhakim/runtime/security/advisories/new), not in a public issue.
Say what's affected (the Node runtime, the bundler, NodeFS or the Swift in `WebRuntime`), how to reproduce it, and
which engines you saw it in. You'll hear back within a week.

This is an experiment without released support windows: fixes land on `main` and in the next tag.

## What the runtime is, and isn't

The runtime runs a project's code, its dependencies' included, so treat running a project like running it with
Node on your machine:

- **Next.js and other Node projects** run in a Web Worker on the preview's origin. That code can use the origin's
  storage, and through NodeFS read and write the project's folder (NodeFS keeps paths inside it, through `..` and
  symlinks alike). In an app using `WebRuntime`, its outbound requests are made by Swift (`NodeOutbound.swift`), so
  CORS doesn't limit them, as it wouldn't for a server.
- **Vite apps** built by the bundler run in a frame, as does every preview. The SDK's frames get `sandbox` with
  `allow-scripts allow-same-origin` by default, which keeps forms and modals working but isn't isolation: a
  same-origin frame can reach its parent. The boundary is the origin.
- **Give each project its own origin**, other than the page embedding it. Projects that share an origin share its
  storage and service worker; the demo serves each example on an origin of its own for this reason.

Bugs that let a project escape these limits (reach files outside its folder, another origin's data, or the host
app) are what we most want to hear about.
