// The session API: an editor in a browser runs a Node project with it. RepoGo's app drives the same runtime page
// from Swift (NodeSiteHosts), through the same page functions (host.js); only where the files come from differs
// (`CreateOptions`).

/** A file's contents: a string is written as UTF-8. */
export type FileContents = string | Uint8Array

/** Project-relative paths ("app/page.tsx") to contents. Folders follow from the paths. */
export type FileTree = Record<string, FileContents>

/** NodeFS routes: `url` is where they're served, such as "/__repogo/node/fs/" (RepoGo's own). Another origin must allow CORS. */
export interface NodeFSRoutes {
  url: string
}

/**
 * Where a session's files come from.
 * - `files`: handed over whole and kept in memory. For editors and browser-only sessions. Installed packages
 *   aren't files to hand over: `dependencies` reads them from NodeFS routes, under /node_modules only.
 *   `sharedFiles` has a worker of their own hold them, so every process and thread in the session reads and writes
 *   the same files and hears the others' changes: it needs a cross-origin isolated page, and is ignored elsewhere.
 *   A project on Rolldown (Vite 8) has them held so anyway.
 * - `fs`: read as needed from NodeFS routes on disk, as RepoGo serves them, and `nodefs-serve` on a desktop. They
 *   change on disk, not through `session.fs`; `changed()` says when.
 */
export type FileSource =
  | { files: FileTree; dependencies?: NodeFSRoutes; sharedFiles?: boolean }
  | { fs: NodeFSRoutes }

export type CreateOptions = FileSource & {
  /** The variables every process in the session starts with. Nothing is taken from the host. */
  env?: Record<string, string>
  /** The project's folder inside the session, "/" by default. */
  cwd?: string
}

export interface SpawnOptions {
  cwd?: string
  /** Added to the session's variables. */
  env?: Record<string, string>
}

export interface Process {
  readonly id: number
  readonly stdout: ReadableStream<string>
  readonly stderr: ReadableStream<string>
  readonly stdin: WritableStream<string>
  /** The exit code, once the process ends: 1 when it fails to start, 143 when killed. A dev server runs until then. */
  readonly exited: Promise<number>
  /** Ends the worker running it; the session can't run another process after. */
  kill(): void
}

/** A process in the session started listening; `url` shows what it serves. */
export interface ServerReady {
  processId: number
  port: number
  url: string
}

export interface SessionEvents {
  'server-ready': ServerReady
  /**
   * Every line of the runtime's console as it comes, `level: text`, including the `lifecycle {json}` metrics
   * (counts, bytes and times, never paths or contents) that a process's stdout leaves out.
   */
  log: { line: string }
}

// MARK: bootstrap

/** A command and its arguments, as a terminal takes them: `['pnpm', 'install']`. */
export type Command = readonly [command: string, ...args: string[]]

/** `detail` is the command, then each line of its output, then the app's URL once it listens. */
export type BootstrapStatus =
  | { status: 'installing'; detail: string }
  | { status: 'starting'; detail: string }
  | { status: 'ready'; detail: string }

export interface BootstrapOptions {
  /**
   * The install: `<pm> install` by default, the package manager the lockfile names (bun.lock → bun,
   * pnpm-lock.yaml → pnpm, yarn.lock → yarn, else npm), skipped when node_modules exists. `false` skips it, a
   * command replaces it.
   */
  install?: boolean | Command
  /** The dev server: by default `<pm> run` package.json's `dev` script, else `develop`, else `start` (devScript). */
  dev?: Command
  /** Where to show the app once it listens: `preview.attach(preview, previewOptions)`. */
  preview?: Element | string
  previewOptions?: PreviewOptions
  onStatus?: (status: BootstrapStatus) => void
}

export interface Bootstrapped {
  /** null when the install was skipped. */
  install: Process | null
  dev: Process
  /** Where the dev server's app is. */
  url: string
}

// MARK: fs

export type EntryKind = 'file' | 'directory'

/** A folder's entry; `path` is project-relative ("app/page.tsx"). */
export interface Entry {
  kind: EntryKind
  name: string
  path: string
}

export interface Stat {
  kind: EntryKind
  size: number
  modified: Date
}

/** A change to the project's files, by `session.fs` or by the session's processes. `path` is project-relative. */
export interface Change {
  kind: 'created' | 'modified' | 'deleted'
  path: string
}

/**
 * The project's files, named as Node's `fs/promises` names them, with Node's error codes (`FSError`). Paths are
 * project-relative strings; a leading "/" is fine, and one outside the project fails with `EACCES`. Every edit
 * reaches the dev server's watcher before it resolves, so HMR has it. A session on NodeFS routes (`{ fs }`) reads
 * through these; its edits are made on disk, so these refuse them (`unsupported-operation`).
 */
export interface FileSystem {
  readFile(path: string): Promise<Uint8Array>
  readFile(path: string, encoding: 'utf8'): Promise<string>
  readJSON<T = unknown>(path: string): Promise<T>
  /** Folders above it are made. */
  writeFile(path: string, contents: FileContents): Promise<void>
  /** Two-space indented, with a trailing newline. */
  writeJSON(path: string, value: unknown): Promise<void>
  rename(from: string, to: string): Promise<void>
  /** A folder that isn't empty needs `recursive`. */
  rm(path: string, options?: { recursive?: boolean }): Promise<void>
  /** Folders above it are made. */
  mkdir(path: string): Promise<void>
  /** `recursive` walks folders, leaving out node_modules and .next. */
  readdir(path: string, options?: { recursive?: boolean }): Promise<Entry[]>
  stat(path: string): Promise<Stat>
  /** Never throws. */
  exists(path: string): Promise<boolean>
  /**
   * Changes to `path` and anything under it ("" or "/" for the whole project), whoever made them: `session.fs`,
   * or the app's own processes (generated files). Installed packages and .next aren't reported. Answers a function
   * that stops it. Files on NodeFS routes change on disk, and aren't reported here.
   */
  watch(path: string, listener: (change: Change) => void): () => void
}

// MARK: preview

export type PreviewStatus = 'idle' | 'loading' | 'ready'

export interface PreviewEvents {
  /** The app's page changed: a load, its router, back or forward. */
  navigate: { url: string; title: string }
  /** A file changed and the page shows it: in place through the dev server's HMR, or by loading the page again. */
  update: { kind: 'hmr' | 'reload' }
  status: { status: PreviewStatus }
  /**
   * The first page hasn't shown after `stallAfter` (the loader says so, and offers to load it again). `path` is the
   * page asked for; `seconds`, how long it has waited. The page may still come: this is a diagnosis, not a failure.
   */
  stalled: { path: string; seconds: number }
}

export interface PreviewOptions {
  /** Where the first page opens, "/" by default: a restarted session can come back where the app was. */
  path?: string
  /** The frame's `title`, for assistive technology. */
  title?: string
  /** The frame's `sandbox`; "allow-scripts allow-same-origin allow-forms allow-modals" by default. */
  sandbox?: string
  /**
   * How long the first page may take to show, in ms, before the loader says it's stuck and offers a reload, and
   * `stalled` fires: 45 s by default; 0 never.
   */
  stallAfter?: number
}

/**
 * The running app, in a frame the SDK makes. It shows once the page has content, and a reload keeps the page on
 * screen until the new one has content, so nothing goes blank. After an edit through `session.fs` it updates
 * itself: HMR when the page has it (a page still hydrating catches up once it connects), otherwise a reload.
 */
export interface Preview {
  /** Makes the frame in `target` (an element, or a selector), once the dev server listens. */
  attach(target: Element | string, options?: PreviewOptions): void
  detach(): void
  /** The frame showing the app, null before it's made. */
  readonly frame: HTMLIFrameElement | null
  /** Where the app is, client-side routing included; null before it listens. */
  readonly url: string | null
  readonly title: string
  readonly canGoBack: boolean
  readonly canGoForward: boolean
  readonly status: PreviewStatus
  /** An address bar's go: a path, or a URL on the app's origin (another origin fails with `unsupported-operation`). */
  go(path: string): void
  back(): void
  forward(): void
  /** Loads the page again, where the app is. */
  reload(): void
  on<E extends keyof PreviewEvents>(event: E, listener: (detail: PreviewEvents[E]) => void): () => void
}

// MARK: session

export interface Session {
  /** Where the session's app is served. */
  readonly origin: string
  readonly fs: FileSystem
  readonly preview: Preview
  /**
   * Runs a command from a documented subset, not a shell: `npm|pnpm|yarn|bun install` (from the lockfile),
   * `node <file>`, `next dev`, an installed package's command, or `npm|pnpm|yarn|bun run <script>` naming one of
   * those. Others fail with `unsupported-command`. One process at a time.
   */
  spawn(command: string, args?: string[], options?: SpawnOptions): Promise<Process>
  /**
   * Runs a command beside `spawn`'s, as a terminal does: the same commands, each in a worker of its own on the same
   * files, any number at once. A script's process ends when it calls process.exit or runs out of work. Needs the
   * session's files shared (`sharedFiles`, in a cross-origin isolated page); fails with `unsupported-operation`
   * otherwise. A server it starts isn't the one the session's origin serves (`spawn`'s is).
   */
  exec(command: string, args?: string[], options?: SpawnOptions): Promise<Process>
  /** The install, then the dev server, as a terminal would run them; resolves once the server listens. */
  bootstrap(options?: BootstrapOptions): Promise<Bootstrapped>
  /**
   * A terminal on the session's files: a shell (pipes, globs, grep, sed, jq) whose `node`, package managers and
   * packages' commands run beside the dev server, as `exec` does. Show it with `attachXterm` from
   * `@repogo/runtime/xterm`, or any view that speaks text (keys in, ANSI out). Needs the session's files shared
   * (`sharedFiles`, in a cross-origin isolated page); fails with `unsupported-operation` otherwise.
   */
  openTerminal(options?: TerminalOptions): Promise<Terminal>
  /** The files changed somewhere else, such as on RepoGo's disk: the session reads them again. */
  changed(paths: string[]): void
  /** Answers a function that unsubscribes. */
  on<E extends keyof SessionEvents>(event: E, listener: (detail: SessionEvents[E]) => void): () => void
  /** Ends the session's processes, workers and pending requests, and removes its frames. Calling it again does nothing. */
  dispose(): Promise<void>
}

export interface Runtime {
  create(options: CreateOptions): Promise<Session>
}

// MARK: terminal

export interface TerminalOptions {
  /** Its size in characters, 80 × 24 by default; `resize` changes it. */
  cols?: number
  rows?: number
  /** Variables its commands have, beside the session's own. */
  env?: Record<string, string>
}

/**
 * A terminal, as a PTY carries one: keys in (`write`), ANSI text out (`output`), newlines as "\r\n". It runs until
 * `exit` is typed, `close()`, or the session is disposed.
 */
export interface Terminal {
  /** What to show, as it comes. Ends when the terminal does. */
  readonly output: ReadableStream<string>
  /** Keys and pastes, as a view gives them: "\r" for Enter, "\x03" for Ctrl+C. Does nothing once it ended. */
  write(data: string): void
  /** Does nothing once it ended. */
  resize(cols: number, rows: number): void
  /** The code it ended with: `exit`'s, 0 for close(), 1 when the session was disposed. */
  readonly exited: Promise<number>
  /** Ends it, and what it runs; resolves once it has. */
  close(): Promise<void>
}
