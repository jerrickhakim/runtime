# Plan: a terminal in the runtime, for the SDK and for RepoGo

Status: the web half is built (2026-10-08): the terminal in the runtime's page, the SDK's `openTerminal()` and
`@repogo/runtime/xterm`, and the demo on them. The Swift half came off hold on 2026-10-12 (0.1.69): see "Swift,
2026-10-12" below. The rest of this plan is the design as reviewed by Codex (at the end).

## Swift, 2026-10-12 (0.1.69)

Where it differs from steps 1–5 below, this wins:

- **No new view in RepoGo.** Its terminal screen already speaks `terminals.*` to LocalRPC's `LocalTerminals`, which
  ran `Shell.swift`. A session in a project that runs on the Node runtime is now the runtime's terminal; anything
  else, or a terminal that doesn't open, stays on `Shell.swift`.
- **The Swift API is `NodeSiteHosts.terminals`** (`NodeSiteTerminals`: `open(site, id, size, output, ended)`,
  `input`, `resize`, `close`), passed to `NodeSites(terminals:)` as `sockets` is, rather than a `NodeTerminal` class.
  `open` starts the site's page if it isn't running (not its server). `ended` gets nil when the page goes away
  (it restarts after an install changes the packages); `LocalTerminals` then opens the terminal again and says so.
- **On NodeFS, without step 2 or 3:** the terminal worker reads the project through NodeFS's routes (`loopback`) and
  refuses writes with EROFS. A runtime command goes to the session's worker (`terminal-command`): package managers'
  installs run there and through the app's `nodeInstall` (NodePackages), as a project's own `npm install` does since
  0.1.68 (the step 4 handler is that one, not `nodeTerminalInstall`). `node <file>` and package commands say they
  can't start yet.
- Checked in Chromium and WebKit against `nodefs-serve` (ls, cat, a refused touch, `npm install -D` planned and
  handed to the app). The phone's run is recorded in TIMELINE.md.

Next: step 2 (writes) and step 3 (processes) on NodeFS.

## Built (2026-10-08)

Where it differs from the design below, the code wins:

- **The shell runs in a worker of its own** (`packages/node/src/terminal/worker.js`, shipped as `terminal.js`), not
  on the page's thread. The held files can only be read synchronously (`port-files.js`, `Atomics.wait`), which a
  page's main thread may not do. A worker can, as the session's threads do, and a long `grep` no longer blocks the
  page either.
- **One process path.** host.js's `startProcess` runs both `repogoExec`'s processes and a terminal's, so
  terminals never touch `repogoSpawn` or `repogoStop`. `repogoExecKill(id, code)` takes a code (130 for Ctrl+C).
- **The page API** is `repogoTerminalOpen(id, { cols, rows, env, fetchToken })`, `repogoTerminalInput(id, data)`,
  `repogoTerminalResize(id, cols, rows)`, `repogoTerminalClose(id)`, and the events `terminalOutput` ({ id, data })
  and `terminalExit` ({ id, code }). It's additive. **It has no Swift side yet**, an exception to AGENTS.md's
  rule that host.js's API ships with `NodeSiteHosts`. Swift doesn't call these functions, so nothing in RepoGo changes.
- **Ctrl+C ends the whole line**, as bash does (`node a.js; echo after` doesn't run the echo).
- **The demo: every runtime project runs cross-origin isolated** (`project-workspace.tsx` reloads into
  `?isolated=1`), so its session shares its files and terminals can open. The first draft of this plan said the demo
  was isolated "where it matters", which was wrong: only Vite 8, Rolldown and Astro 7 projects were. The demo's
  fallback (a separate session on a copy of the files) is gone.
- **Bundler projects have no terminal.** Their frames don't send COEP (`app/home/library.tsx`), so their page can't
  be isolated. Their terminal tab says the terminal runs on the Node runtime.
- **The demo saves the session's changes** to the project's LightningFS store through `session.fs.watch`
  (`apps/demo/lib/session-saver.ts`), skipping files that are already the same. That includes what the dev server
  writes into the project.
- **just-bash's browser build** imports `node:zlib` for gzip. The bundle gives it a stub that throws (`scripts/bundle.mjs`). The terminal
  bundle is 1.29 MB minified, 369 KB gzipped, loaded only when a terminal opens.
- `THIRD_PARTY_NOTICES.md` now lists just-bash and every production dependency it has, which is more than its
  browser build contains. `scripts/notices.mjs` uses a package's `package.json` license when it ships no license
  file (`@nodable/entities`).

- **`@repogo/runtime/xterm` comes with xterm.** `@xterm/xterm` and `@xterm/addon-fit` are dependencies of the SDK,
  not optional peers. `attachXterm` adds xterm's stylesheet itself (`src/xterm-css.ts`, which
  `scripts/xterm-css.mjs` writes from the installed xterm at build), and follows the page's light or dark scheme
  unless given a theme. A page needs only the one import.

Tests: `packages/node/test/terminal.test.mjs` (11, under Node), `packages/runtime/src/session.test.ts` (3 new), and
`apps/demo/tests/terminal.spec.ts` rewritten (passes in Chromium and WebKit).

Next: the Swift half, steps 2–5 below, when it comes off hold.

## Goal

A developer adds a working terminal to a project in a few lines, on the web or in a Swift app, and every host gets
the same shell: the same commands, the same output, the same line editing, the same errors.

```ts
// Web, with @repogo/runtime
const terminal = await session.openTerminal()
attachXterm(terminal, document.querySelector('#terminal'))   // @repogo/runtime/xterm
```

```swift
// RepoGo, with WebRuntime: a site whose host is running
let terminal = try await hosts.openTerminal(port: port)
terminalView.attach(terminal)                                  // SwiftTerm, in RepoGo
```

## Where things are today

- The page API is `packages/node/app/host.js`: `window.repogo*` functions plus events. Swift calls them with
  `callAsyncJavaScript` and hears events through `node<Event>` message handlers (`NodeSiteHosts.swift`). The SDK
  calls the same functions over a MessagePort (`session.js` ↔ `channel.ts`). **That is the one contract both hosts
  share.**
- The terminal is only in the demo:
  - `lib/shell/shell.ts`: just-bash, with the project at `/project`, `HOME=/project` and an in-memory `/tmp`. It
    carries `cd` and `export` between lines.
  - `lib/shell/runtime-commands.ts`: `node`, the package managers and package bins. It uses `session.exec` when the
    session shares its files, and otherwise a separate session started from the saved files, whose writes it copies
    back (`FileSaver`, through `session.fs.watch`).
  - `lib/shell/project-fs.ts`: LightningFS as a just-bash file system. It blocks `.git` by path, lexically.
  - `components/terminal/line-editor.ts` and `terminal.tsx`: xterm.
- So RepoGo can't use any of it, and an SDK user would have to copy it.

Facts the plan depends on:

- `session.spawn`'s process `kill()` calls `repogoStop` (`session.ts`, `new SessionProcess(…, () =>
  channel.call('stop'))`). That ends the main worker, every `exec` process and the held files. **A terminal must
  never use it.**
- `repogoExec` runs only when the files are held by a files worker (`connectFiles()`). Held files exist only for
  handed-over files in a cross-origin isolated page. RepoGo's files come from NodeFS, so `repogoExec` fails there
  today.
- For a NodeFS session, the worker refuses writes in JavaScript (`worker.js`, `EROFS` before any route is
  called). NodeFS does accept writes, but only to `persist/` paths (package cache, Next's static output, build
  caches), not the project.
- The command resolver takes `node <file>` only, with no Node flags (`commands.ts`).
- `NodePackages.install` is private. It logs through the logger given at `init`, and marks a finished install so
  `NodeSites` restarts Next (`installedSinceAsked`).

## The decision: the shell runs in the runtime's page and speaks text

Put the shell **inside the runtime's page**, next to host.js, and give it a terminal-shaped contract: **keystrokes
in, ANSI text out**, which is what a PTY carries. Every terminal UI already speaks this. xterm.js on the web and
SwiftTerm on iOS both turn the user's keys into input and render output. So:

- The shell, line editor, history, Ctrl+C, prompt and colours are written **once**, in JavaScript, in the runtime.
- A host only moves text between its view and the page.
- The shell ships with the runtime's tag, as host.js does, so RepoGo gets a fix by bumping the pin.

What was rejected:

- **The shell in the SDK (TypeScript, in the developer's page).** RepoGo has no SDK and no developer page. It would
  need a second shell in Swift, and the two would drift.
- **A line-based API (`run(line)` → stdout) as the terminal.** A dev server never ends, so its output has to stream,
  and Ctrl+C, history and prompts would all be rebuilt in every host. A `run()` for agents may come later (end of
  plan), and wouldn't change this contract.
- **A visible WKWebView running xterm in RepoGo.** It's possible with this contract, but SwiftTerm is native,
  handles the iPhone keyboard properly, and costs no extra web process. The choice is RepoGo's.

## Every command the terminal starts is the terminal's own process

This is the rule that keeps the design simple:

- The shell runs each runtime command (`node`, a package bin, an install) as **an `exec` process, by id**. That
  means a worker of its own on the session's files, never `repogoSpawn`. Ctrl+C is `repogoExecKill(id)`, which ends
  only that process, with 130 shown (Node's code for SIGINT; `repogoExecKill(id)` always uses 143 today, for SIGTERM,
  so it gains an optional code: `repogoExecKill(id, 130)`). Closing the terminal kills its processes.
- **The session's dev server isn't the terminal's.** `npm run dev` typed while the session's server runs prints
  `The dev server is already running at <url>` and exits 0. The terminal doesn't start, stop or replace the
  preview's server. Taking over the session's server from a terminal is out of scope.
- **Where `exec` can't run, runtime commands fail with one clear line**, and the shell itself (built-ins, `ls`,
  `cat`, `grep`, `sed`, pipes, file edits) still works:

  ```
  node: running a command beside the dev server needs the session's files shared: create it with sharedFiles,
  in a cross-origin isolated page
  ```

  This drops the demo's fallback (a separate session on a copy of the files, written back by `FileSaver`). That
  fallback is the most complex part of the demo's code. (This draft said the demo runs isolated where it matters;
  it didn't, so the demo now isolates every runtime project: see "Built".)
  If non-isolated pages need runtime commands later, the fallback can come back in the runtime as an `exec` mode,
  without changing this API.

Which processes can run, per host:

| | SDK, files shared (cross-origin isolated) | SDK, otherwise | RepoGo (NodeFS) |
|---|---|---|---|
| Shell built-ins, file commands, pipes | ✓ | ✓ | ✓, writes from step 2 |
| `node <file>`, package bins | `exec` | clear error | `exec` from step 3 |
| `npm install` and the others | `exec` | clear error | the app's installer, from step 4 |

## The page API (host.js): the contract

Four functions and two events, named like the existing ones. `id` is the caller's, so the caller hears output
before `open` resolves, as with `repogoExec`.

```js
// Opens a terminal: a shell in the project folder, with a prompt. Resolves once the prompt is shown. Throws
// `unsupported-operation` when the page has no project mounted.
window.repogoTerminalOpen(id, { cols = 80, rows = 24, env = {} } = {})
// Keystrokes and pastes, as the view produced them: "\r" for Enter, "\x03" for Ctrl+C, escape sequences for the
// arrow keys. An escape sequence may be split across calls.
window.repogoTerminalInput(id, data)
window.repogoTerminalResize(id, cols, rows)
// Ends the terminal and kills its processes. Resolves once `terminalExit` was sent.
window.repogoTerminalClose(id)

// Events, through emit() like all of host.js's: window.repogoOn[event] on a page, node<Event> in the app.
terminalOutput  { id, data }   // ANSI text to write to the view
terminalExit    { id, code }   // `exit` typed, close(), or the page ended
```

`session.js` forwards them (`calls` and `repogoOn`), as it does for `exec`.

Rules the contract keeps:

- **Text, not bytes.** Data is a JavaScript string both ways. WebKit's bridge doesn't carry bytes, and a terminal is
  text, so nothing needs base64.
- **Output is batched and bounded.** There's at most one `terminalOutput` per 16 ms per terminal. Pending output is
  capped (256 KB): past the cap the oldest is dropped and replaced by one `[… output dropped …]` line. Pending
  output is always flushed before `terminalExit`.
- **Errors are text in the terminal**, as a shell's are. Only `open` throws, with a `code`. `input`, `resize` and
  `close` on an unknown or ended `id` do nothing: by then `terminalExit` has been sent.

## Inside the runtime page: `packages/node/app/terminal/`

This is loaded **lazily, on the first `repogoTerminalOpen`**, so a host that never opens a terminal never downloads
just-bash. Its cost is measured in step 1: its `dist` is 13 MB across every build, and the browser chunk is what
counts.

| From the demo | To the runtime | Changes |
|---|---|---|
| `lib/shell/shell.ts` | `terminal/shell.js` | Same layout: project at `/project`, `HOME=/project`, in-memory `/tmp` |
| `lib/shell/runtime-commands.ts` | `terminal/commands.js` | Runs processes with `repogoExec` and `repogoExecKill`, by id, in this page. No separate session and no `FileSaver` |
| `lib/shell/project-fs.ts` | `terminal/files.js` | Backed by the page's own file calls (`repogoFS`), not LightningFS. Paths are mapped from `/project/…` to the runtime's `/…` |
| `components/terminal/line-editor.ts` | `terminal/line.js` | Writes to a callback, not an xterm `Terminal`, and is hardened (below) |

`terminal/index.js` puts them together: a `Terminal` class with `input`, `resize` and `close`, emitting through
host.js's `emit`.

The line editor, hardened. The demo's isn't a general input parser yet:

- It buffers escape sequences split across `input` calls.
- It edits by code point (or grapheme), not UTF-16 unit, so Backspace on an emoji deletes the emoji.
- A multi-line paste runs line by line, instead of being cut at the first newline.
- It redraws a long line correctly after it wraps and after a resize.

The files the shell sees follow one rule: **the shell sees what the dev server sees.**

- **SDK:** the session's mounted files, through `repogoFS`. Writes reach the dev server's watcher, and
  `session.fs.watch` reports them, which is how the demo saves them to its project (below).
- **RepoGo (NodeFS):** reads work today. Writes need step 2.
- **`.git`, and anything outside the project, is refused.** That's checked by path in `files.js`, and again in
  NodeFS by real path (resolving symlinks), so a symlink can't reach `.git` or leave the project.

## The SDK side (`packages/runtime`)

```ts
interface Session {
  /** A terminal on the session's project: a shell, with the runtime's commands. */
  openTerminal(options?: { cols?: number; rows?: number; env?: Record<string, string> }): Promise<Terminal>
}

interface Terminal {
  /** What to show: ANSI text, as it comes. Ends when the terminal does. */
  readonly output: ReadableStream<string>
  /** Keystrokes and pastes, as the view produced them. Does nothing once the terminal ended. */
  write(data: string): void
  /** Does nothing once the terminal ended. */
  resize(cols: number, rows: number): void
  /** The code it ended with: `exit` typed, close(), or the session disposed (1). */
  readonly exited: Promise<number>
  /** Ends it and kills what it runs. */
  close(): Promise<void>
}
```

- `src/terminal.ts`: the `Terminal` class over the channel. `terminalOutput` goes to `output`, and `write` to
  `repogoTerminalInput`. `session.dispose()` ends every open terminal.
- `src/xterm.ts`, exported as `@repogo/runtime/xterm`, with `@xterm/xterm` and `@xterm/addon-fit` as optional
  peer dependencies:

  ```ts
  /** Shows a terminal in an element, with xterm. `detach()` removes the view; it doesn't close the terminal. */
  export function attachXterm(terminal: Terminal, element: HTMLElement, options?: ITerminalOptions): { detach(): void }
  ```

- **The demo becomes the first user** and stays the proof that the DX works. Its terminal panel uses
  `openTerminal` and `attachXterm`, and saves what the terminal writes through `session.fs.watch`, as `FileSaver`
  does today: deletions, the editor updating, and `node_modules` and `.next` ignored. Then `lib/shell/` and
  `line-editor.ts` are deleted from the demo.
- README: a "Terminal" section with the snippet at the top of this plan, the table of what runs where, and what
  doesn't work (below).

## The Swift side (`Sources/WebRuntime`)

```swift
public final class NodeTerminal {
  /// What to show: ANSI text, as it comes. Finishes when the terminal ends.
  public let output: AsyncStream<String>
  /// Keystrokes and pastes, as the view produced them. Does nothing once the terminal ended.
  public func write(_ data: String)
  public func resize(cols: Int, rows: Int)
  /// Ends it and kills what it runs.
  public func close() async
  /// The code it ended with.
  public var exited: Int { get async }
}

extension NodeSiteHosts {
  /// A terminal on a running site's project. Throws `NodeTerminalError.notStarted` when the port has no host: the
  /// app starts a site (serve) before it opens a terminal on it.
  public func openTerminal(port: Int, cols: Int = 80, rows: Int = 24) async throws -> NodeTerminal
}
```

- `NodeTerminal.swift` is new. It holds the `id` and calls `repogoTerminal*` through `callAsyncJavaScript`, fed by
  the `nodeTerminalOutput` and `nodeTerminalExit` handlers that `NodeSiteHosts` routes by name.
- `NodeSiteHosts` ends a site's terminals when its host stops, restarts or loses its web process. Each one gets a
  last line saying why, and code 1.
- **RepoGo keeps only the view:** a SwiftTerm `TerminalView` whose delegate's `send` calls `terminal.write`, and a
  task writing `terminal.output` into it. Per AGENTS.md that's RepoGo's ("the window a web view goes in").
  WebRuntime gains no UI dependency.

## Steps

The page API and its Swift side ship together, in one commit and tag (AGENTS.md). So the first step includes
`NodeTerminal`, even though RepoGo's terminal can only read files until step 2.

1. **The terminal, the page API, the SDK and Swift.** This covers `terminal/*` (moved from the demo, with
   `shell.test.ts` and `project-fs.test.ts` moved too), the host.js functions, `session.js` forwarding, the
   `repogoExecKill` code, `openTerminal` and `@repogo/runtime/xterm`, the demo switched over and its copy
   deleted, and `NodeTerminal` with `NodeSiteHosts.openTerminal`. It also records the lazy chunk's size. Ship it as
   one tag.
2. **RepoGo's terminal can write the project.** NodeFS gets project write routes (`write`, `mkdir`, `rm`, `rename`
   under the project root, refusing `.git` and anything outside it by real path). `worker.js`, for a NodeFS
   session, sends `repogoFS` writes there instead of throwing `EROFS`, then tells the dev server, as
   `repogoChanged` does. Ship it as one tag.
3. **`exec` on NodeFS.** `repogoExec` without held files starts a process worker that mounts the same NodeFS source
   as the main worker, and writes through step 2's routes. Each process is a whole runtime worker, so check memory
   on the 14 Pro with the dev server running, and record it as a finding before relying on it.
4. **Installs in RepoGo.** Give `NodePackages` a public install for one call: its own output (an `AsyncStream` of
   lines), cancellation, one install per project at a time (a second waits or says so), and the Next restart left
   to `NodeSites` as today. The page asks for it with one message handler that replies
   (`WKScriptMessageHandlerWithReply`, `nodeTerminalInstall`). The SDK registers none, so its page runs installs
   with `exec`. **The rule: the host's installer when the host registered one, otherwise the runtime's.**
5. **RepoGo.** Pin each tag as it ships, then add the SwiftTerm view after step 1.

Each step runs `bun run ship`, `ship:check`, the demo's Playwright tests, **and WebKit** (the phone's engine).

## Tests that prove it

The runtime and the SDK, in Chromium and WebKit:

- `ls\r` lists the project and shows a new prompt.
- `cd src` then `pwd` prints `/project/src`.
- `cat package.json | grep name` prints the line.
- Ctrl+C during `node fixtures/forever.js` ends only that process (130), shows a prompt, and leaves the dev server
  answering. Then `node fixtures/hello.js` runs.
- `npm run dev` while the session's server runs says where it is, and starts nothing.
- Writing `.git/x`, or through a symlink into `.git` or out of the project, is refused.
- Input split mid-escape-sequence, a pasted three-line script, and Backspace on an emoji all behave.
- An install's output arrives in batches. A flood past the cap shows the dropped line, and the last output always
  arrives before `exited`.
- `exited` resolves with 3 on `exit 3`, and with 1 for every open terminal on `session.dispose()`.
- In a session without shared files, `node fixtures/hello.js` prints the error line, and `ls` still works.

Swift:

- A `NodeTerminal` round trip against `nodefs-serve`.
- From step 2, a write through the terminal lands on disk and reaches the dev server.

The phone (14 Pro, RepoGo Debug), after each RepoGo pin:

- `ls`, `cat package.json`, an edit from the terminal that reaches the preview (step 2), `node fixtures/hello.js`
  (step 3) and `npm install` (step 4).

## Out of scope (stated in the README)

- **stdin for processes.** Keys typed while a command runs are dropped, except Ctrl+C. `npm init`, `create-*`
  prompts and REPLs don't work.
- **Piping a runtime command's output** (`node a.js | grep`), as in the demo today. Its output goes straight to
  the view.
- **Node's flags** (`node -e`, `node --inspect`). The resolver runs `node <file>`.
- **Full-screen programs** (vim, top).
- **Starting, stopping or replacing the session's dev server from the terminal.**
- **`session.run(line)` for agents.** It may come later on the same shell, with completion-only semantics (it
  resolves when the line ends, and is cancelled through its signal by id). It isn't in this plan.

## Codex's review (2026-10-08) and what changed

Codex (codex-cli 0.160.0, read-only) checked the first draft against the code. Each point was verified in the
source before it was taken:

- **Process ownership.** Killing a `spawn` process calls `repogoStop` and ends the whole session, and calling
  `repogoSpawn` directly would bypass `session.js`'s service worker registration. → Every terminal command is an
  `exec` process with its own kill. The terminal never touches the session's server.
- **`EROFS` is enforced in `worker.js`**, so Swift routes alone wouldn't make writes work. NodeFS already persists
  more than the package cache. → Step 2 changes both, and the facts section is corrected.
- **`node -e` isn't supported** by the resolver. → Tests use fixture scripts, and the README states it.
- **The shell's layout isn't `/`.** It's `/project`, with `HOME` and `/tmp`. → Kept as the demo has it.
- **The native install hook needs a real API** (it's private, logs through `init`, and owns restarts). → It's
  step 4, with its API specified.
- **Naming and DX.** → `openTerminal()`. `detach()` only removes the view. `write` and `resize` on an ended terminal
  do nothing. `openTerminal(port:)` requires a running host.
- **`run()` returning an exit code once a server starts was misleading.** → Cut from this plan.
- **Persistence for the demo**, **line-editor robustness**, **bounded output** and **symlink escapes** were
  missing. → Each is specified above, with tests.
- **"Each step shippable on its own" broke the rule that host.js ships with its Swift side.** → Step 1 includes
  `NodeTerminal`, and line-count estimates are removed.
