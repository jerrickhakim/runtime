// A session over a session page's channel (channel.ts): its files (fs.ts), the one process it runs, the server it
// reports, the preview showing it (preview.ts), and its terminals (terminal.ts). Commands go to the page as typed (repogoSpawn), which resolves
// them, as it does for RepoGo's app. Framing the page is runtime.ts's; everything here works on any channel, so
// tests drive it directly.
import { CallError, type Channel } from './channel.js'
import { devScript } from './commands.js'
import { RuntimeError, type RuntimeErrorCode } from './errors.js'
import { createFileSystem } from './fs.js'
import { SessionPreview } from './preview.js'
import { SessionTerminal } from './terminal.js'
import type { Bootstrapped, BootstrapOptions, Command, Process, Session, SessionEvents, SpawnOptions, Terminal, TerminalOptions } from './types.js'

export interface SessionSetup {
  /** The session's origin, where its server is reached. */
  origin: string
  env: Record<string, string>
  cwd: string
  /** Sends the runtime's requests to other sites through the origin's /__repogo/node/fetch (server.ts), or null. */
  fetchToken?: string | null
  /** Ends what holds the session page, once the session is disposed. */
  release: () => void
}

// Lines queued beyond this, unread, are dropped rather than kept without bound.
const STREAM_LIMIT = 1000

export function createSession(channel: Channel, setup: SessionSetup): Session {
  const listeners: { [E in keyof SessionEvents]: Set<(detail: SessionEvents[E]) => void> } = { 'server-ready': new Set(), log: new Set() }
  channel.on('log', (line) => emit('log', { line }))
  let disposed = false
  let running: SessionProcess | null = null
  let nextProcessId = 1
  const preview = new SessionPreview(setup.origin)

  const gone = () => new RuntimeError('disposed', 'The session was disposed')
  const live = () => {
    if (disposed) throw gone()
  }
  const fs = createFileSystem(channel, { live, edited: () => void preview.edited() })

  function emit<E extends keyof SessionEvents>(event: E, detail: SessionEvents[E]) {
    for (const listener of listeners[event]) listener(detail)
  }

  // The processes `exec` started, by id: the session chooses it and follows the process before the page answers, so
  // none of its lines is missed.
  const executing = new Map<number, SessionProcess>()
  channel.on('processOutput', ({ id, line }) => executing.get(id)?.log(line))
  channel.on('processExit', ({ id, code }) => {
    executing.get(id)?.exit(code, '')
    executing.delete(id)
  })

  // Its terminals, by id: each is followed before the page answers, so the first prompt isn't missed.
  const terminals = new Map<number, SessionTerminal>()
  let nextTerminalId = 1
  channel.on('terminalOutput', ({ id, data }) => terminals.get(id)?.received(data))
  channel.on('terminalExit', ({ id, code }) => {
    terminals.get(id)?.ended(code)
    terminals.delete(id)
  })

  async function openTerminal({ cols = 80, rows = 24, env = {} }: TerminalOptions = {}): Promise<Terminal> {
    live()
    const terminal = new SessionTerminal(nextTerminalId++, channel)
    terminals.set(terminal.id, terminal)
    try {
      await channel.call('terminalOpen', { terminal: terminal.id, options: { cols, rows, env: { ...setup.env, ...env }, fetchToken: setup.fetchToken ?? null } })
      return terminal
    } catch (error) {
      terminals.delete(terminal.id)
      terminal.ended(1)
      const code = error instanceof CallError && ['unsupported-operation', 'process-crashed'].includes(error.code ?? '')
        ? error.code as RuntimeErrorCode : 'session-unavailable'
      throw new RuntimeError(code, (error as Error).message, { cause: error })
    }
  }

  function directoryOf(options: SpawnOptions) {
    return options.cwd === undefined ? setup.cwd : options.cwd.startsWith('/') ? options.cwd : `${setup.cwd.replace(/\/$/, '')}/${options.cwd}`
  }

  async function exec(command: string, args: string[] = [], options: SpawnOptions = {}): Promise<Process> {
    live()
    const id = nextProcessId++
    const process = new SessionProcess(id, () => channel.call('kill', { process: id }))
    executing.set(id, process)
    try {
      const started = await channel.call<{ id: number; kind: string }>('exec', { name: command, args, env: { ...setup.env, ...options.env }, directory: directoryOf(options),
        fetchToken: setup.fetchToken ?? null, process: id })
      process.kind = started.kind
      return process
    } catch (error) {
      executing.delete(id)
      const known = ['unsupported-command', 'unsupported-operation', 'process-crashed']
      const code = error instanceof CallError && known.includes(error.code ?? '') ? error.code as RuntimeErrorCode : 'session-unavailable'
      throw new RuntimeError(code, (error as Error).message, { cause: error })
    }
  }

  async function spawn(command: string, args: string[] = [], options: SpawnOptions = {}): Promise<Process> {
    live()
    if (running && !running.done) throw new RuntimeError('unsupported-command', 'The session is running a process; it runs one at a time')
    if (running?.killed) throw new RuntimeError('unsupported-command', "The session's worker was ended by kill(); create another session")
    const directory = directoryOf(options)
    const process = new SessionProcess(nextProcessId++, () => channel.call('stop'))
    const stopLogs = channel.on('log', (line) => process.log(line))
    // The page says the command resolved (`spawn`) before it answers; a command it can't run fails first.
    let accept!: (kind: string) => void
    const accepted = new Promise<string>((resolve) => { accept = resolve })
    const stopAccepting = channel.on('spawn', ({ kind }) => accept(kind))
    const result = channel.call<{ code?: number; port?: number }>('spawn', { name: command, args, env: { ...setup.env, ...options.env }, directory, fetchToken: setup.fetchToken ?? null })
    let kind: string
    try {
      kind = await Promise.race([accepted, result.then(() => accepted)])
    } catch (error) {
      stopLogs()
      throw error instanceof CallError && error.code === 'unsupported-command'
        ? new RuntimeError('unsupported-command', error.message, { cause: error })
        : new RuntimeError('session-unavailable', (error as Error).message, { cause: error })
    } finally {
      stopAccepting()
    }
    running = process
    process.kind = kind
    if (kind === 'install') {
      result.then(({ code = 1 }) => process.exit(code, ''), (error: Error) => process.exit(1, `${error.message}\n`)).finally(stopLogs)
      return process
    }
    const stopExit = channel.on('exit', (code) => process.exit(code, ''))
    process.exited.then(() => { stopLogs(); stopExit() })
    result.then(
      ({ port = 3000 }) => {
        const url = `${setup.origin}/`
        emit('server-ready', { processId: process.id, port, url })
        preview.serverReady(url)
      },
      (error: Error) => process.exit(1, `${error.message}\n`),
    )
    return process
  }

  // The package manager a terminal would use here, from the lockfile.
  async function packageManager() {
    for (const [file, manager] of [['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn']] as const) {
      if (await fs.exists(file)) return manager
    }
    return 'npm'
  }

  // package.json's scripts, when it has any.
  async function manifestScripts(): Promise<Record<string, string> | undefined> {
    if (!(await fs.exists('package.json'))) return undefined
    try {
      return JSON.parse(await fs.readFile('package.json', 'utf8')).scripts
    } catch {
      return undefined
    }
  }

  // The steps, told to the preview's loader as well; one that fails says why there.
  async function bootstrap(options: BootstrapOptions = {}): Promise<Bootstrapped> {
    live()
    if (options.preview !== undefined) preview.attach(options.preview, options.previewOptions)
    try {
      return await run(options)
    } catch (error) {
      if (!disposed) preview.progress({ phase: 'failed', message: (error as Error).message })
      throw error
    }
  }

  async function run({ install, dev, onStatus }: BootstrapOptions): Promise<Bootstrapped> {
    const manager = await packageManager()
    const installCommand: Command | null = install === false ? null : Array.isArray(install) ? install as Command
      : install === true || !(await fs.exists('node_modules')) ? [manager, 'install'] : null
    let installed: SessionProcess | null = null
    if (installCommand) {
      const [name, ...args] = installCommand
      const described = installCommand.join(' ')
      onStatus?.({ status: 'installing', detail: described })
      preview.progress({ phase: 'installing' })
      installed = await spawn(name, args) as SessionProcess
      const output: string[] = []
      installed.onLine((line) => {
        output.push(line)
        if (output.length > 20) output.shift()
        onStatus?.({ status: 'installing', detail: line.trim() })
      })
      const code = await installed.exited
      if (code !== 0) {
        throw new RuntimeError('install-failed', `${described} exited with ${code}${output.length ? `:\n${output.join('').trim()}` : ''}`)
      }
    }
    const [name, ...args] = dev ?? [manager, 'run', devScript(await manifestScripts()) ?? 'dev']
    const command = [name, ...args].join(' ')
    onStatus?.({ status: 'starting', detail: command })
    let stopReady = () => {}
    let listening = false
    const ready = new Promise<string>((resolve) => { stopReady = session.on('server-ready', ({ url }) => resolve(url)) })
    const server = await spawn(name, args) as SessionProcess
    // Once it's resolved, so a Next.js app says so from the first.
    preview.progress({ phase: 'starting', command, next: server.kind === 'next-dev' })
    server.onLine((line) => {
      if (!listening && line.trim()) onStatus?.({ status: 'starting', detail: line.trim() })
    })
    try {
      const url = await Promise.race([ready, server.exited.then((code): never => {
        throw new RuntimeError('process-crashed', `${command} exited with ${code} before it listened`)
      })])
      listening = true
      onStatus?.({ status: 'ready', detail: url })
      return { install: installed, dev: server, url }
    } finally {
      stopReady()
    }
  }

  const session: Session = {
    origin: setup.origin,
    fs,
    preview,
    spawn,
    exec,
    bootstrap,
    openTerminal,

    changed(paths: string[]) {
      live()
      // The runtime looks at every project file's metadata, so the paths only say a look is due.
      void paths
      channel.call('changed').then(() => preview.edited(), () => {})
    },

    on(event, listener) {
      listeners[event].add(listener)
      return () => listeners[event].delete(listener)
    },

    async dispose() {
      if (disposed) return
      disposed = true
      preview.dispose()
      try {
        await channel.call('stop')
      } catch {
        // The page may be gone already; releasing it below ends the worker either way.
      }
      running?.exit(143, '')
      for (const process of executing.values()) process.exit(143, '')
      for (const terminal of terminals.values()) terminal.ended(1)
      channel.close(gone())
      setup.release()
      for (const set of Object.values(listeners)) set.clear()
    },
  }
  return session
}

class SessionProcess implements Process {
  readonly id: number
  /** What the command resolved to (commands.ts's plan): `install`, `next-dev`, `node`, `bin`. */
  kind = ''
  readonly stdout: ReadableStream<string>
  readonly stderr: ReadableStream<string>
  readonly stdin: WritableStream<string>
  readonly exited: Promise<number>
  #out!: ReadableStreamDefaultController<string>
  #err!: ReadableStreamDefaultController<string>
  #exit!: (code: number) => void
  #done = false
  #killed = false
  #stop: () => Promise<unknown>
  #lines = new Set<(line: string) => void>()

  constructor(id: number, stop: () => Promise<unknown>) {
    this.id = id
    this.#stop = stop
    this.stdout = new ReadableStream<string>({ start: (controller) => { this.#out = controller } })
    this.stderr = new ReadableStream<string>({ start: (controller) => { this.#err = controller } })
    this.stdin = new WritableStream<string>({
      write() {
        throw new RuntimeError('unsupported-operation', "The runtime's processes don't read stdin yet")
      },
    })
    this.exited = new Promise((resolve) => { this.#exit = resolve })
  }

  /** A line of the worker's console: warnings and errors to stderr, the rest to stdout; metrics aren't output. */
  log(line: string) {
    if (this.#done) return
    const match = /^(log|info|warn|error): ([\s\S]*)$/.exec(line)
    const text = match ? match[2]! : line
    if (text.startsWith('lifecycle ')) return
    for (const listener of this.#lines) listener(`${text}\n`)
    const controller = match && (match[1] === 'warn' || match[1] === 'error') ? this.#err : this.#out
    if ((controller.desiredSize ?? 0) > -STREAM_LIMIT) controller.enqueue(`${text}\n`)
  }

  /** Every output line, stdout's and stderr's, without reading the streams (bootstrap's status). */
  onLine(listener: (line: string) => void) {
    this.#lines.add(listener)
  }

  get done() {
    return this.#done
  }

  get killed() {
    return this.#killed
  }

  exit(code: number, message: string) {
    if (this.#done) return
    if (message) {
      for (const listener of this.#lines) listener(message)
      this.#err.enqueue(message)
    }
    this.#done = true
    this.#out.close()
    this.#err.close()
    this.#exit(code)
  }

  /** Ends the worker running it: the session can't run another process after. */
  kill() {
    if (this.#done) return
    this.#killed = true
    this.#stop().catch(() => {})
    this.exit(143, '')
  }
}
