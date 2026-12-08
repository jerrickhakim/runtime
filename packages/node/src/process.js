// Node's `process` for the runtime: what packages read when they load (env, platform, versions, cwd) and
// the timing calls (nextTick, hrtime). It reports Darwin on arm64, as iOS is, and Node 22, the version the
// parity tests run against. stdout and stderr go to the console.
import EventEmitter from './events.js'
import { Buffer } from './buffer.js'
import streams from 'readable-stream/lib/ours/browser.js'
import { resolve } from './fs.js'
import { FS_CONSTANTS } from './builtins.js'
import shim from './process-shim.cjs'

const NODE_VERSION = '22.19.0'

// Thrown by process.exit, so the caller sees the code and the code after exit doesn't run. `process` is the one
// that exited: a child runtime's ends that child, not the session.
export class ProcessExit extends Error {
  constructor(code, process) {
    super(`process.exit(${code})`)
    this.code = code
    this.process = process
  }
}

// process[FINISH](code?): Node's end of the process, 'exit' and its code (below). Whoever runs a script calls it when
// the script ends without process.exit: it ran out of work (endWhenIdle, runtime.js), or threw.
export const FINISH = Symbol.for('repogo.finish')
// process[UNCAUGHT](error, origin): an error nothing caught, as Node takes it (lib/internal/process/execution.js):
// 'uncaughtExceptionMonitor' hears of it, then 'uncaughtException' listeners take it and the process runs on. Answers
// whether one did; if none, it's the caller's to end the process. A listener that throws ends it, with 7.
export const UNCAUGHT = Symbol.for('repogo.uncaught')
// process.exitCode as the code the process ends with: Node takes a number or a string of one.
const exitStatus = (code) => (code === undefined || code === null ? 0 : Number(code) | 0)

// `stdout` and `stderr` take what the process writes; by default it goes to the console.
// `send`, given to a forked child, is its IPC channel to the parent: process.send and process.connected.
// `stdin`, bytes, is what process.stdin gives before it ends (spawnSync's `input`).
export function createProcess({ cwd = '/', env = {}, argv = [], execArgv = [], stdout = (text) => console.log(text), stderr = (text) => console.error(text), send,
  stdin = null } = {}) {
  const process = new EventEmitter()
  let directory = cwd
  const started = performance.now()

  const hrtime = (previous) => {
    const now = performance.now() * 1e6
    const seconds = Math.floor(now / 1e9)
    const nanoseconds = Math.floor(now % 1e9)
    if (!previous) return [seconds, nanoseconds]
    const delta = (seconds - previous[0]) * 1e9 + (nanoseconds - previous[1])
    return [Math.floor(delta / 1e9), delta % 1e9]
  }
  hrtime.bigint = () => BigInt(Math.floor(performance.now() * 1e6))

  // stdout and stderr are Writables, as Node's are: code pipes into them (Next pipes its workers' output).
  const stream = (write, fd) =>
    Object.assign(new streams.Writable({
      decodeStrings: false,
      write(chunk, _, done) {
        write(String(chunk))
        done()
      },
    }), { fd, isTTY: false, columns: 80, rows: 24 })

  Object.assign(process, {
    title: 'node',
    version: `v${NODE_VERSION}`,
    // OpenSSL's as Node 22.19 has it: code (Node's tests among it) reads it to know there's a crypto module, as there
    // is. No v8: buffer.js reads that to tell Node itself from the runtime.
    versions: { node: NODE_VERSION, openssl: '3.0.17' },
    release: { name: 'node' },
    platform: 'darwin',
    arch: 'arm64',
    argv: ['/usr/local/bin/node', ...argv],
    argv0: 'node',
    execArgv,
    execPath: '/usr/local/bin/node',
    env,
    pid: 1,
    ppid: 0,
    exitCode: undefined,
    config: { variables: {} },
    // Node 22.18 strips TypeScript types itself; the runtime's require does the same (module.js).
    features: { typescript: 'strip' },
    // Node's switch for mapping stack traces through source maps: the setting is kept, and changes nothing here
    // (express-api-starter-ts's dev server turns it on).
    sourceMapsEnabled: false,
    setSourceMapsEnabled(enabled) {
      this.sourceMapsEnabled = Boolean(enabled)
    },
    // Node's diagnostic report, as code reads it: detect-libc (sharp's, in fuwari's Astro) asks it for the C library,
    // which Darwin's report doesn't name.
    report: { compact: false, directory: '', filename: '', excludeNetwork: false, reportOnFatalError: false, reportOnSignal: false,
      reportOnUncaughtException: false, signal: 'SIGUSR2', writeReport: () => '',
      getReport: () => ({ header: { reportVersion: 3, nodejsVersion: `v${NODE_VERSION}`, osName: 'Darwin', arch: 'arm64', platform: 'darwin' },
        javascriptStack: {}, sharedObjects: [] }) },
    cwd: () => directory,
    chdir: (folder) => {
      directory = resolve(directory, folder)
    },
    umask: () => 0o022,
    // The ids of the first user on a Mac (uid 501, group staff), as a project run there would see; there's no other
    // user to be, so the setters aren't here.
    getuid: () => 501,
    geteuid: () => 501,
    getgid: () => 20,
    getegid: () => 20,
    getgroups: () => [20],
    nextTick: shim.nextTick,
    hrtime,
    uptime: () => (performance.now() - started) / 1000,
    memoryUsage: () => ({ rss: 0, heapTotal: 0, heapUsed: 0, external: 0, arrayBuffers: 0 }),
    cpuUsage: () => ({ user: 0, system: 0 }),
    emitWarning: (warning) => console.warn(String(warning?.message ?? warning)),
    // Node's deprecated internal bindings: only `constants`, which Emscripten's Node file system reads (sharp's
    // WebAssembly build); any other is missing, as Node says of one it doesn't have.
    binding(name) {
      if (name === 'constants') return { fs: { ...FS_CONSTANTS }, os: { signals: {}, errno: {} }, crypto: {}, zlib: {}, trace: {} }
      throw new Error(`No such module: ${name}`)
    },
    // kill: only this process exists here. Signal 0 checks it's alive; a signal it listens for is emitted, as
    // Node delivers it; any other ends it as the signal would. Another pid is no process (ESRCH).
    kill(pid, signal = 'SIGTERM') {
      if (Number(pid) !== process.pid) {
        throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH', errno: -3, syscall: 'kill' })
      }
      if (signal === 0) return true
      const name = typeof signal === 'number' ? Object.keys(SIGNALS).find((key) => SIGNALS[key] === signal) : signal
      if (process.listenerCount(name) > 0) {
        queueMicrotask(() => process.emit(name, name))
        return true
      }
      process.exit(128 + (SIGNALS[name] ?? 15))
    },
    // Node ends the process here, even when the caller catches what's thrown below: Claude Code exits with
    // `try { process.exit(code) } catch { process.kill(process.pid, 'SIGKILL') }` in a promise whose rejection it
    // ignores. So whoever ran the script hears of it now (repogo.onExit), and the throw stops the code that called it.
    [UNCAUGHT](error, origin = 'uncaughtException') {
      try {
        process.emit('uncaughtExceptionMonitor', error, origin)
        return process.emit('uncaughtException', error, origin)
      } catch (thrown) {
        if (thrown instanceof ProcessExit) throw thrown
        process.stderr.write(`${thrown?.stack ?? thrown}\n`)
        process.exit(7)
      }
    },
    // 'exit' goes out first, as Node's does, with the code; a listener may change process.exitCode, which wins.
    exit(code) {
      if (code !== undefined) process.exitCode = code
      const final = process[FINISH]()
      process[Symbol.for('repogo.onExit')]?.(final)
      throw new ProcessExit(final, process)
    },
    // Node's end of a process, however it ends (process.exit, nothing left to do, an uncaught error): 'exit' once,
    // with the code, then process.exitCode as it is after. A listener that throws makes it 1 (Node prints it, as
    // common.mustCall's check at exit does); one that calls process.exit ends it there, with its code.
    [FINISH](code) {
      if (code !== undefined) process.exitCode = code
      if (!process._exiting) {
        process._exiting = true
        try {
          process.emit('exit', exitStatus(process.exitCode))
        } catch (error) {
          if (!(error instanceof ProcessExit)) {
            process.stderr.write(`${error?.stack ?? error}\n`)
            process.exitCode = 1
          }
        }
      }
      return exitStatus(process.exitCode)
    },
    stdout: stream(stdout, 1),
    stderr: stream(stderr, 2),
    // stdin is a Readable with `stdin` in it, or nothing, as `node script < /dev/null` has: it ends once read. ref
    // and unref are there for code that holds the event loop open on it.
    stdin: Object.assign(new streams.Readable({ read() {
      if (stdin?.length) this.push(Buffer.from(stdin.buffer, stdin.byteOffset, stdin.byteLength))
      stdin = null
      this.push(null)
    } }), { fd: 0, isTTY: false, ref() { return this }, unref() { return this } }),
  })
  if (send) {
    process.connected = true
    process.send = (message, ...rest) => {
      send(message)
      rest.find((item) => typeof item === 'function')?.(null)
      return true
    }
    process.disconnect = () => {
      process.connected = false
      process.emit('disconnect')
    }
  }
  return process
}

export const SIGNALS = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGUSR1: 10, SIGUSR2: 12, SIGTERM: 15, SIGCONT: 18, SIGSTOP: 19, SIGTSTP: 20 }
