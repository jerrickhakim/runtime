# @repogo/runtime

Run a Node project in the browser from your page: hand it the files (or a NodeFS URL), install and run its dev
server as a terminal would, and show the app in a preview that updates as you edit. Unpublished; `apps/demo` uses
it from this folder.

## Quick start

```ts
import { boot } from '@repogo/runtime'

const runtime = boot({ origin: 'https://preview-1.example.com' }) // serves the runtime (below)
const session = await runtime.create({
  files: { 'package.json': packageJson, 'bun.lock': lockfile, 'app/page.tsx': page },
})

// `bun install`, then `bun run dev`; the app shows in #preview once it listens.
await session.bootstrap({ preview: '#preview' })

await session.fs.writeFile('app/page.tsx', edited) // the page updates in place, through Next's HMR
await session.dispose()
```

```html
<div id="preview" style="display: flex; height: 600px"></div>
```

The preview makes its own `<iframe>` in that element; style it there (`#preview iframe { flex: 1; border: 0 }`).

## Creating a session

`boot({ origin })` is a runtime for one origin, where the app is served; `create()` starts a session on it. One
session runs per origin at a time: `dispose()` it before creating another.

```ts
// The files, handed over and kept in memory: paths are project-relative, contents strings or bytes.
await runtime.create({ files })

// The files, with installed packages read from NodeFS routes (under /node_modules only), so nothing installs.
await runtime.create({ files, dependencies: { url: '/__repogo/node/fs/' } })

// The whole project from NodeFS routes, as RepoGo serves a project on disk: its files change on disk.
await runtime.create({ fs: { url: '/__repogo/node/fs/' } })

// Variables every process starts with (nothing is taken from the host), and the project's folder.
await runtime.create({ files, env: { NEXT_PUBLIC_API: 'https://api.example.com' }, cwd: '/' })
```

## Running it: `bootstrap()`

The install, then the dev server, as a terminal would run them. It resolves once the server listens, with
`{ install, dev, url }` (`install` is null when it was skipped).

```ts
const { dev, url } = await session.bootstrap({
  preview: '#preview',                              // or an element; shows the app once it listens
  previewOptions: { path: '/dashboard' },           // where the first page opens
  onStatus: ({ status, detail }) => {               // 'installing' | 'starting' | 'ready'
    statusLine.textContent = detail                 // the command, then each line of its output, then the URL
  },
})
dev.exited.then((code) => console.log(`the dev server exited with ${code}`))
```

- The package manager comes from the lockfile: `bun.lock` → bun, `pnpm-lock.yaml` → pnpm, `yarn.lock` → yarn,
  otherwise npm.
- The install is skipped when `node_modules` exists (with `dependencies`, it does). `install: false` skips it, and
  `install: true` forces it.
- Other commands: `install: ['pnpm', 'install']`, `dev: ['npm', 'run', 'start']`.
- It rejects with a `RuntimeError`: `install-failed` (the install exited non-zero; the message has its last lines),
  or `process-crashed` (the dev server exited before it listened).

### Step by step

`bootstrap()` is exactly these steps, for when you want each process's output yourself:

```ts
const install = await session.spawn('bun', ['install'])
install.stdout.pipeTo(new WritableStream({ write: (line) => terminal.write(line) }))
if ((await install.exited) !== 0) throw new Error('install failed')

session.on('server-ready', ({ url }) => console.log(`listening at ${url}`))
const dev = await session.spawn('bun', ['run', 'dev'])
dev.stderr.pipeTo(new WritableStream({ write: (line) => terminal.write(line) }))
session.preview.attach('#preview')
```

A `Process` has `stdout` and `stderr` (streams of lines), `exited` (its exit code: 1 when it fails to start, 143
when killed) and `kill()`, which ends the session's worker. One process runs at a time.

## A terminal: `session.openTerminal()`

A shell on the session's files, for people to type in. Its `node`, package managers and packages' commands run
beside the dev server, so the preview runs on throughout.

```ts
import { attachXterm } from '@repogo/runtime/xterm'

const terminal = await session.openTerminal()
const view = attachXterm(terminal, document.querySelector('#terminal'))   // sized to fill it, as it resizes
view.focus()
```

`@repogo/runtime/xterm` comes with xterm.js and its stylesheet, which it adds to the page once, first in the
`<head>` so your rules win. Its colors follow the page's light or dark scheme (`themes`), unless you pass xterm's
options: `attachXterm(terminal, element, { theme, fontSize })`. `view.xterm` is the xterm.js terminal, and
`view.detach()` removes the view without ending the terminal. Only a page that imports this entry loads xterm.

Any other view works too, because a terminal works the way a PTY does. Keys go in with `write()` ("\r" for Enter, "\x03" for Ctrl+C, escape sequences for the
arrows), and ANSI text comes out on `output`, with newlines as "\r\n":

```ts
const terminal = await session.openTerminal({ cols: 100, rows: 30, env: { FORCE_COLOR: '1' } })
terminal.output.pipeTo(new WritableStream({ write: (text) => myView.write(text) }))
myView.onKey((key) => terminal.write(key))
myView.onResize(({ cols, rows }) => terminal.resize(cols, rows))
terminal.exited.then((code) => console.log(`the terminal ended with ${code}`))   // `exit`, close(), dispose()
await terminal.close()
```

- **The shell** is [just-bash](https://github.com/vercel-labs/just-bash): pipes, redirects, globs, `grep`, `sed`, `jq`,
  `find`, and `help` for the rest. The project is at `/project` (`~` in the prompt), with a `/tmp` of its own, and
  `cd` and `export` carry from line to line. It runs in a worker of its own in the session page, so a long command
  doesn't block your page.
- **The files are the session's**, the ones the dev server has. What the shell writes reaches the dev server's
  watcher and `session.fs.watch`, which is how a page saves it, and what the dev server writes, the shell reads.
  `.git` is out of reach.
- **The runtime's commands** (`node`, `npm`, `npx`, `pnpm`, `yarn`, `bun`, a package's command) run as `exec` runs
  them: each one is a process of its own, any number at once. Ctrl+C ends that process only. `npm run dev` says the
  session's dev server is already running instead of starting another. Their output goes straight to the terminal,
  so it can't be piped (`node a.js | grep` doesn't work yet).
- **It needs the session's files shared** (`sharedFiles`, in a cross-origin isolated page). Elsewhere
  `openTerminal()` fails with `unsupported-operation`.
- **Not yet:** input to a running command (stdin), so `npm init`, `create-*` prompts and REPLs don't work; Node's
  flags other than `-e` and `-p` (`node --watch`); full-screen programs (vim, top).

## What the origin serves

Each session frames the runtime's session page, hidden, on `origin`, and a Service Worker there serves the whole
origin from the session, so one session runs per origin at a time. The origin serves:

- `/__repogo/node/runtime/`: the shipped runtime (`Sources/WebRuntime/Runtime/node`), with
  `Service-Worker-Allowed: /` on `sw.js`;
- NodeFS routes for whatever a session reads from them (`dependencies`, or `fs`);
- with `outbound`, `POST /__repogo/node/fetch` (below).

### Requests to other sites: `outbound`

The app's server code runs in the browser, so its `fetch` and `http.request` to other sites are held to CORS, which
most sites refuse (Google Fonts refuses `next/font`, and so do most APIs). With `outbound`, the runtime posts each
such request to `/__repogo/node/fetch` on the session's origin, and your server makes it, as RepoGo's app does
with URLSession on the iPhone (the same protocol). Without it, only sites that allow CORS answer, such as the npm
registry the installer reads.

```ts
boot({ origin: 'https://preview-1.example.com', outbound: true })          // a random token per session
boot({ origin: 'https://preview-1.example.com', outbound: { token } })     // one your server issued, to check
```

On the origin's server, any that takes a Fetch API `Request`:

```ts
import { createFetchHandler, FETCH_PATH } from '@repogo/runtime/server'

const outbound = createFetchHandler({
  // Required: who may use the route, for which site. The token is in `x-repogo-fetch-token`; your cookies come too.
  authorize: async (request, url) => (await userFrom(request)) !== null,
})

// Hono, say; with Bun.serve, `if (new URL(request.url).pathname === FETCH_PATH) return outbound(request)`.
app.post(FETCH_PATH, (c) => outbound(c.req.raw))
```

In Next.js, a folder named `__repogo` is private to the App Router, so route it from `proxy.ts` or a catch-all, as
the demo does (`apps/demo/lib/outbound.ts`).

What it does, since the route is public:

- **Refuses addresses inside your network**, before asking and again at each redirect: localhost, private and
  link-local ranges (cloud metadata at 169.254.169.254), `.local` and `.internal` names, by the addresses a
  hostname resolves to (`node:dns`, or `lookup`). A name that resolves differently between the check and the
  request isn't caught; run it where the network has nothing to reach if that matters.
- **Sends only what the app's code set**: the headers its request had, never the cookies or `Authorization` of the
  request that reached your server. `Authorization` is dropped at a redirect to another origin, as fetch does.
- **Adds your secrets, not the app's:** `headers({ url, headers, request })` returns headers to set on a request
  for the site it's going to, replacing the app's of the same names, so an API key stays on your server and the
  app sends a placeholder. It's asked again at each redirect, so a key for one site doesn't follow a redirect to
  another. Limit `authorize` to the hosts you add keys for, or anyone with the page spends them.
- **Takes a body up to `maxBodyBytes`** (10 MB) and streams the answer back. A platform's own limits still apply
  (4.5 MB on a Vercel Function).
- `authorize: () => true` makes it a proxy anyone can use for any public site: limit the hosts (`url.hostname`)
  or check the user instead.

## What runs

A documented subset, not a shell:

- `npm|pnpm|yarn|bun install` (`i`, `npm ci`, bare `yarn`): installs exactly what `package-lock.json` (v2, v3) or
  `bun.lock` lists, from the npm registry, into the session's files: tarballs checked against the lockfile's
  integrity and cached in the browser (Cache API). Packages for one OS or CPU are skipped (native binaries), and
  the WebAssembly builds the runtime loads in place of native code are added (lightningcss-wasm, Next's SWC).
  Install scripts don't run; a dependency that has one makes the install exit 1, naming it. Without a lockfile
  (or with only a yarn.lock), versions are resolved from package.json's ranges and the registry, as `npm install`
  does. Anything package.json asks for that the lockfile doesn't list is resolved from the registry the same way.
- `npm install <name[@range]>…` (`i`, `add`), `pnpm|yarn|bun add <name>…`, with `-D` (`--save-dev`, `--dev`) for
  devDependencies: registry packages added to package.json (at `^` their latest version without a range), then
  installed as above. A project's own code may run these too: `child_process.spawn` of `npm`, `npx`, `pnpm`, `yarn`
  or `bun` runs the command as listed here (Next's `npm install --save-dev typescript @types/react`, for a
  tsconfig.json without TypeScript); in RepoGo's app, whose files are on disk, its installer (NodePackages) installs.
- `node <file> [args]`: a Node script, TypeScript included (an Express or Hono server, say). `server-ready` reports
  the port of the first server it starts listening; `exited` is its exit code (`process.exit`, or 1 for an error
  nothing caught).
- `next dev [--webpack] [-p|--port <n>] [-H|--hostname <host>]`: Next's dev server, which the runtime starts itself
  (webpack, SWC's WebAssembly build), so `--turbopack` is dropped, with a note in the output saying so.
- `<bin> [args]`, also through `npx`: an installed package's command, from the package of the same name's `bin`,
  run with Node; the command is found in the package of that name or any the project depends on directly, as
  `node_modules/.bin` would have it. Vite 7 runs this way (`"dev": "vite"`), and frameworks on it: React Router 8
  (`react-router dev`, which relaunches itself with `--conditions=development`) and TanStack Router. Vite 8 (and
  SvelteKit 3 on it) runs in a cross-origin isolated page only: its Rolldown is WebAssembly in threads that share
  memory (SharedArrayBuffer). There a session given files whose package.json asks for Vite 8 or Rolldown gets real
  `worker_threads` threads, over files a worker of their own holds; elsewhere a Worker runs on the session's thread.
- `npm|pnpm|yarn|bun run <script>`: package.json's script, when it's one of the above.

Shell syntax, Node's own flags and other package-manager commands fail with `RuntimeError` code
`unsupported-command` before anything runs. A session runs one process at a time (install, then dev); `kill()`
ends the session's worker.

`stdin` isn't read yet. The `log` event gives every console line, including the runtime's `lifecycle` metrics,
which `stdout` leaves out.

## Files: `session.fs`

The project's files, named as Node's `fs/promises` names them. Paths are project-relative (a leading `/` is fine).
Every edit reaches the dev server's watcher before it resolves, and the preview updates (below).

```ts
const page = await session.fs.readFile('app/page.tsx', 'utf8')   // without 'utf8': bytes (Uint8Array)
await session.fs.writeFile('app/page.tsx', page.replace('Hello', 'Hi'))  // folders above it are made
await session.fs.writeFile('public/logo.png', pngBytes)

const pkg = await session.fs.readJSON<{ scripts: Record<string, string> }>('package.json')
await session.fs.writeJSON('tsconfig.json', { ...config, strict: true })   // 2-space, trailing newline

await session.fs.mkdir('app/settings')
await session.fs.rename('app/old.tsx', 'app/settings/page.tsx')
await session.fs.rm('app/legacy', { recursive: true })   // a folder with files needs `recursive`

const entries = await session.fs.readdir('app', { recursive: true })   // [{ kind, name, path }], no node_modules or .next
const { kind, size, modified } = await session.fs.stat('app/page.tsx')
if (await session.fs.exists('bun.lock')) { /* never throws */ }
```

`watch()` hears every change under a path ("" for the whole project), whoever made it: `session.fs`, or the app's
own processes (generated files). Installed packages and `.next` aren't reported. It answers a function that stops it.

```ts
const stop = session.fs.watch('', ({ kind, path }) => fileTree.update(kind, path))   // 'created' | 'modified' | 'deleted'
```

A refusal is an `FSError` with Node's `code` and the `path` it was given: `ENOENT`, `EEXIST`, `ENOTDIR`, `EISDIR`,
`ENOTEMPTY`, or `EACCES` for a path outside the project.

```ts
import { FSError } from '@repogo/runtime'

try {
  await session.fs.readFile('missing.ts')
} catch (error) {
  if (error instanceof FSError && error.code === 'ENOENT') console.log(`${error.path} doesn't exist`)
}
```

A session on NodeFS routes (`{ fs }`) reads through `session.fs`, but its files change on disk: edits are refused
(`unsupported-operation`), and `session.changed(paths)` tells the session they changed, so the dev server and the
preview pick them up.

## The preview: `session.preview`

The running app in a frame the SDK makes. It shows once its page has content, and a reload keeps the old page on
screen until the new one has content, so the preview never goes blank. Until then the element holds the runtime's
loader, the same page RepoGo's app shows on the iPhone: its icon, and what `bootstrap()` is doing ("Installing
packages", "Starting bun run dev", "Compiling /"), or why it failed. It's an `<iframe>` too, marked
`data-repogo-loader`, so select the app's own frame with `#preview iframe:not([data-repogo-loader])`.

```ts
const { preview } = session
preview.attach('#preview', { path: '/', title: 'My app' })   // shows the loader, then the app; bootstrap() does this

// An address bar
preview.on('navigate', ({ url, title }) => {
  address.value = url
  document.title = title
  back.disabled = !preview.canGoBack
  forward.disabled = !preview.canGoForward
})
address.form.onsubmit = (event) => { event.preventDefault(); preview.go(address.value) }   // a path, or a URL on the app's origin
back.onclick = () => preview.back()
forward.onclick = () => preview.forward()
reload.onclick = () => preview.reload()

// A loader until the first page has content
preview.on('status', ({ status }) => { loader.hidden = status === 'ready' })   // 'idle' | 'loading' | 'ready'
```

`url`, `title`, `canGoBack`, `canGoForward`, `status` and `frame` (the `<iframe>`, once made) are there to read at
any time. `go()` to another origin fails with `unsupported-operation`. `detach()` removes the frame.

**After an edit** through `session.fs` (or `changed()`), the preview updates itself, and `update` says how:

```ts
preview.on('update', ({ kind }) => console.log(kind === 'hmr' ? 'updated in place' : 'loaded again'))
```

- A page with HMR (Next's, Vite's) updates in place and keeps its state.
- A page still hydrating hasn't opened its HMR socket yet, and Next doesn't apply a rebuild that finished before
  then: once it connects, the preview asks it to apply the edit.
- A page without HMR (an Express server's, say) loads again. A Node server has no watcher, though: to run an edit to
  its code, dispose the session and create another.

## Events and errors

```ts
session.on('server-ready', ({ processId, port, url }) => {})   // a process started listening
session.on('log', ({ line }) => {})   // every console line, `level: text`, with the runtime's `lifecycle {json}` metrics
```

Each `on()` answers a function that unsubscribes. Every error is a `RuntimeError` with a `code`:

| Code | When |
|---|---|
| `unsupported-command` | `spawn()` was given a command the runtime doesn't run (below), or a process is already running |
| `install-failed`, `process-crashed` | `bootstrap()`: the install exited non-zero, or the dev server exited before it listened |
| `unsupported-operation` | An edit to files on NodeFS routes, `go()` to another origin, reading stdin, `exec()` or `openTerminal()` without shared files |
| `path-outside-project` | `create()`'s `files` or `cwd` name a path outside the project |
| `session-unavailable` | The session page didn't load, or couldn't mount the files |
| `disposed` | A call after `dispose()` |
| `ENOENT`, `EEXIST`, … | `session.fs` (an `FSError`) |

## React

The demo's hook (`apps/demo/app/examples/[name]/use-session.ts`) is the pattern: create the session in an effect,
hand `bootstrap()` the element the preview goes in, keep the preview's state in React, and dispose on cleanup.

```tsx
import { boot, type Session } from '@repogo/runtime'
import { useEffect, useState } from 'react'

// `files` should keep its identity between renders (state, or useMemo): a new object starts a new session.
function Preview({ origin, files }: { origin: string; files: Record<string, string> }) {
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  const [status, setStatus] = useState('Starting…')
  useEffect(() => {
    if (!element) return
    let session: Session | undefined
    let ended = false
    boot({ origin }).create({ files }).then(async (created) => {
      if (ended) return created.dispose()
      session = created
      await created.bootstrap({ preview: element, onStatus: ({ detail }) => setStatus(detail) })
    }).catch((error) => setStatus(error.message))
    return () => { ended = true; session?.dispose() }
  }, [element, origin, files])
  return <><p role="status">{status}</p><div ref={setElement} className="preview" /></>
}
```

## One page API with RepoGo's app

The session page runs the runtime's `host.js`, which RepoGo's app runs in its own web view, driven from Swift
(`NodeSiteHosts`). Both use the same page functions: `repogoSpawn` runs a command (resolved in the worker, by this
package's `commands.ts`), `repogoStreamOpen`/`Read`/`Cancel` answer requests, `repogoSocket*` relay WebSockets,
`repogoChanged` and `repogoStop`. Their events (`log`, `spawn`, `exit`, `socket`, `change`) reach a page's
`window.repogoOn` and Swift's `node<Event>` handlers alike. A session alone mounts the files it hands over
(`repogoMount`) and works on them (`repogoFS`). It also runs processes beside its own (`repogoExec`) and opens
terminals (`repogoTerminalOpen`/`Input`/`Resize`/`Close`, with the `terminalOutput` and `terminalExit` events). The
app's terminals are `NodeSiteHosts.terminals`, on NodeFS: they read the project, refuse writes (`EROFS`) and run
installs through the app; a command that needs a process of its own can't start there yet
([plans/terminal.md](../../plans/terminal.md)).

## Develop

```sh
bun run check   # types
bun test        # commands, paths, session: spawn, fs, bootstrap (no browser)
bun run build   # dist/, which apps/demo loads
```

The demo's Playwright tests (`bun run test:demo` at the repo root) run sessions in Chrome; `tests/preview.spec.ts`
(HMR, the hydration catch-up, back and forward) in WebKit too.
