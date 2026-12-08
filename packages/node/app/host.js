// The runtime's page script, for the app's hidden web view (host.html, driven by Swift's NodeSiteHosts) and for a
// session's page (session.html, driven by @repogo/runtime through session.js). Both use the same functions: run a
// command (repogoSpawn), answer each request for the site (repogoStream*), relay its WebSockets (repogoSocket*), say
// files changed (repogoChanged), stop (repogoStop). A session also mounts files it hands over (repogoMount) and
// works on them (repogoFS), runs processes beside its own (repogoExec) and opens terminals (repogoTerminal*); the
// app's files are on disk.
// Events leave through one emitter (`emit`), the same for both: to `window.repogoOn[event]` when a page sets it,
// otherwise to the app's `node<Event>` message handler, since nothing shows a hidden page's console.
import { runsRolldown } from './rolldown.js'

const hostStarted = performance.now()
const worker = new Worker('/__repogo/node/runtime/worker.js', { type: 'module' })
const waiting = new Map() // id → { resolve, reject }
let nextId = 0
let started
let failed
window.repogoReady = new Promise((resolve, reject) => {
  started = resolve
  failed = reject
})
// The events: `ready` (the functions exist), `log` (a console line), `spawn` ({ kind }, a command resolved and
// running), `exit` (a process's code), `socket` ({ socket, bytes } or { socket, closed }), `change` ([{ kind,
// path }], files the session's processes changed), and `processOutput`, `processExit`, `terminalOutput` and
// `terminalExit` (repogoExec's and repogoTerminalOpen's, below). Socket bytes reach the app as base64 (`data`):
// WebKit's bridge carries no bytes.
function emit(event, detail) {
  const page = window.repogoOn?.[event]
  if (page) return page(detail)
  const handler = window.webkit?.messageHandlers?.[`node${event[0].toUpperCase()}${event.slice(1)}`]
  handler?.postMessage(event === 'socket' && detail.bytes ? { socket: detail.socket, data: base64(detail.bytes) } : detail)
}
const log = (text) => emit('log', String(text))

// Threads share memory only on a cross-origin isolated page (the app serves this one with COOP and COEP).
log(`crossOriginIsolated: ${self.crossOriginIsolated === true}`)

// The worker's synchronous NodeFS calls, relayed to the app's `nodeFS` script message handler (NodeFSMessages.swift)
// when it has one: the worker (loopback.js) registers a SharedArrayBuffer, then posts each call and waits on it with
// Atomics.wait while this answers into it: control [state, status, length, call], state 1 answered, 2 not taken
// (the worker asks by XHR). A worker it starts connects one of its own through its port (`connect`). Bytes cross
// WebKit's bridge as base64.
const nativeFS = self.crossOriginIsolated ? window.webkit?.messageHandlers?.nodeFS : null
function relayNodeFS(port) {
  let control = null
  let data = null
  port.onmessage = async ({ data: message }) => {
    if (message.type === 'connect') return relayNodeFS(message.port)
    if (message.type === 'register') {
      control = new Int32Array(message.shared, 0, 4)
      data = new Uint8Array(message.shared, 16)
      return
    }
    if (message.type !== 'fs' || !control) return
    let reply = null
    try {
      const body = message.body == null ? null : base64(typeof message.body === 'string' ? encoder.encode(message.body) : message.body)
      reply = await nativeFS.postMessage({ method: message.method, target: message.target, body })
    } catch {}
    // The worker gave up on this call (and asks by XHR now): its buffer isn't this call's any more.
    if (Atomics.load(control, 3) !== message.call) return
    const bytes = reply && !reply.fallback ? fromBase64(reply.body ?? '') : null
    if (bytes && bytes.byteLength <= data.byteLength) {
      data.set(bytes)
      control[1] = reply.status
      control[2] = bytes.byteLength
      Atomics.store(control, 0, 1)
    } else Atomics.store(control, 0, 2)
    Atomics.notify(control, 0)
  }
}
const encoder = new TextEncoder()
if (nativeFS) {
  const channel = new MessageChannel()
  relayNodeFS(channel.port1)
  worker.postMessage({ type: 'native-fs', port: channel.port2 }, [channel.port2])
}
// The worker's SWC transforms, relayed to the app's `nodeSWC` script message handler when it has one (Runtime Lab,
// experiments/next-swc): { source, options } in, { json } or { error } and the compile's `ms` back; `failed` when the
// call didn't reach it. The worker uses it
// only when the site's environment sets REPOGO_NATIVE_SWC=1.
const nativeSWC = window.webkit?.messageHandlers?.nodeSWC
if (nativeSWC) {
  const channel = new MessageChannel()
  // Each hop is stamped in wall-clock milliseconds (`at`), for swc-pool.js's per-stage report.
  const at = () => performance.timeOrigin + performance.now()
  channel.port1.onmessage = async ({ data: call }) => {
    const pageIn = at()
    let reply
    try {
      reply = await nativeSWC.postMessage({ source: call.source, options: call.options })
    } catch (error) {
      reply = { failed: String(error?.message ?? error) }
    }
    channel.port1.postMessage({ id: call.id, ...reply, pageIn, pageOut: at() })
  }
  worker.postMessage({ type: 'native-swc', port: channel.port2 }, [channel.port2])
}
let stoppedError
// The worker is gone (stopped, or failed to start): every call fails, now and later.
function failCalls(error) {
  stoppedError = error
  rejectWaiting(error)
}
// The process exited, but its worker is still there: the calls waiting on it fail, and later ones (its files, which
// a page reads after a CLI run) still go through.
function rejectWaiting(error) {
  for (const call of waiting.values()) call.reject(error)
  waiting.clear()
}
worker.onerror = (event) => {
  const error = new Error(event.message || 'the runtime worker failed to start')
  failed(error)
  failCalls(error)
}
worker.onmessage = ({ data }) => {
  if (data.type === 'log') return log(data.text)
  if (data.type === 'exited') {
    serverIs(false)
    log(`The process exited with ${data.code}`)
    rejectWaiting(new Error(`The process exited with ${data.code}`))
    return emit('exit', data.code)
  }
  if (data.type === 'started') {
    if (data.port) window.repogoPort = data.port
    log(`lifecycle ${JSON.stringify({phase:'host-worker-ready', hostMS:Math.round(performance.now()-hostStarted), workerMS:Math.round((data.seconds || 0)*1000)})}`)
    log(data.error ? `The server didn't start: ${data.error}` : `The server started in ${data.seconds.toFixed(1)} s`)
    if (!data.error) serverIs(true)
    return data.error ? failed(new Error(data.error)) : started(data.seconds)
  }
  if (data.type === 'socket-data') return emit('socket', { socket: data.socket, bytes: data.bytes })
  if (data.type === 'socket-closed') return emit('socket', { socket: data.socket, closed: true })
  if (data.type === 'fs-change') return emit('change', data.changes)
  if (data.type === 'terminal-command-output') return sessionCommands.get(data.id)?.line(data.stream, data.text)
  if (data.type === 'terminal-command-exit') return sessionCommands.get(data.id)?.exit(data.code)
  if (data.type === 'install') {
    return installOnDisk(data).then((answer) => worker.postMessage({ type: 'installed', id: data.id, ...answer }))
  }
  if (data.type === 'response' || data.type === 'changed' || data.type === 'reply') {
    waiting.get(data.id)?.resolve(data.type === 'response' ? data.response : data)
    waiting.delete(data.id)
  }
}

// A message the worker answers by id; `transfer` moves ports or buffers with it.
function call(message, signal, transfer = []) {
  return new Promise((resolve, reject) => {
    if (stoppedError) return reject(stoppedError)
    const id = nextId++
    if (signal?.aborted) return reject(new Error('Request cancelled'))
    const abort = () => {
      worker.postMessage({ type: 'stream-cancel', stream: id })
      waiting.delete(id)
      reject(new Error('Request cancelled'))
    }
    const cleanup = () => signal?.removeEventListener('abort', abort)
    waiting.set(id, { resolve: (value) => { cleanup(); resolve(value) }, reject: (error) => { cleanup(); reject(error) } })
    signal?.addEventListener('abort', abort, { once: true })
    worker.postMessage({ ...message, id }, transfer)
  })
}

// Where the files come from:
// - by default, NodeFS routes: this site's /__repogo/node/fs, or `fs: { url }`;
// - `files: { path: string or bytes }`, handed over and kept in memory; `dependencies: { url }` (or `true` for this
//   site's routes) reads the packages from NodeFS, under /node_modules only.
//   `shared: true` asks for them to be held by a worker of their own (below), as a project on Rolldown always has them.
const sourceMessage = ({ files, fs, dependencies } = {}) => ({ files, fs, dependencies: dependencies === true ? {} : dependencies })

// Mounts the project without starting anything, so its files can be read first.
let mounting = null // the mount under way or done, which repogoExec waits for
let handedOver = false // whether the files were handed over (not NodeFS's)
let routes = '/__repogo/node/fs/' // the session's NodeFS routes, when its files are on NodeFS
window.repogoMount = (source = {}) => (mounting = mount(source))
async function mount(source) {
  const message = sourceMessage(source)
  handedOver = Boolean(message.files)
  if (!message.files) routes = message.fs?.url ?? routes
  const transfer = []
  if (message.files && self.crossOriginIsolated && (source.shared === true || runsRolldown(message.files))) {
    await holdFiles(message.files, message.dependencies)
    message.files = undefined
    message.held = connectFiles()
    transfer.push(message.held)
  }
  const answer = await call({ type: 'mount', ...message }, null, transfer)
  if (answer.error) throw new Error(answer.error)
}

// Handed-over files in a cross-origin isolated page can be held by a worker of their own (files-worker.js), made
// here so it outlives any one process: the session's worker, its threads and any other worker read and write them
// through a port each (port-files.js), synchronously, and hear each other's changes. It runs no project code, so
// it's free to answer while any of them is blocked. Its `change` events (the files' changes, every client's) are
// the page's, gathered for 50 ms since a compile writes many files at once.
let holder = null // { worker, port }: the page's own port is how it gives out others
async function holdFiles(files, dependencies) {
  const filesWorker = new Worker('/__repogo/node/runtime/files-worker.js', { type: 'module', name: 'files' })
  const channel = new MessageChannel()
  const ready = new Promise((resolve, reject) => {
    filesWorker.onmessage = ({ data }) => {
      if (data.type === 'change') reportChanges(data.changes)
      if (data.type === 'ready') data.error ? reject(new Error(data.error)) : resolve()
    }
    filesWorker.onerror = (event) => reject(new Error(event.message || 'The files worker failed to start'))
  })
  filesWorker.postMessage({ type: 'files', files, dependencies, port: channel.port2 }, [channel.port2])
  await ready
  holder = { worker: filesWorker, port: channel.port1 }
}

// A port of its own to the files' holder, for another worker to read and write them with (port-files.js
// heldFiles); null when the files aren't held by one.
function connectFiles() {
  if (!holder) return null
  const channel = new MessageChannel()
  holder.port.postMessage({ type: 'connect', port: channel.port2 }, [channel.port2])
  return channel.port1
}

let unreported = []
let reportTimer = null
function reportChanges(changes) {
  unreported.push(...changes)
  reportTimer ??= setTimeout(() => {
    reportTimer = null
    emit('change', unreported.splice(0))
  }, 50)
}

// An install a process of the session's asked for (`npm install -D typescript`, worker.js packageManagers), when the app
// keeps its files on disk: the app's `nodeInstall` handler (NodeSiteHosts.swift) writes `packageJSON`, if there is one,
// into `directory`, installs the project's packages (NodePackages) and answers the code.
async function installOnDisk({ directory, packageJSON }) {
  const handler = window.webkit?.messageHandlers?.nodeInstall
  if (!handler) return { code: 1, error: "This session's packages are installed by the app, which can't be asked to here" }
  try {
    return { code: await handler.postMessage({ directory, packageJSON }) }
  } catch (error) {
    return { code: 1, error: String(error?.message ?? error) }
  }
}

// Runs a command as a terminal would, `('npm', ['run', 'dev'])`: the worker resolves it against the project's
// package.json (@repogo/runtime's commands.ts), so a command it can't run fails with the reason and its `code`.
// An install resolves once it's done, with { code }; a server once it listens, with { seconds, port }, and a
// process that exits later says so through the `exit` event. One server per page.
window.repogoSpawn = async (name, args = [], env = {}, directory = '/', fetchToken = null) => {
  const answer = await call({ type: 'spawn', command: { name, args }, env, directory, fetchToken })
  if (answer.error) throw Object.assign(new Error(answer.error), { code: answer.code })
  emit('spawn', { kind: answer.kind })
  if (answer.kind === 'install') return { code: answer.code }
  const seconds = await window.repogoReady
  return { seconds, port: window.repogoPort }
}

// The mounted files, as Node's fs/promises names the calls: `readFile` (bytes), `writeFile` ({ contents }),
// `mkdir`, `rm` ({ recursive }), `rename` ({ to }), `readdir` ({ recursive }: [{ name, path, kind }]) and `stat`
// ({ kind, size, modified }). An edit resolves once the dev server's watcher has it. A failure has Node's `code`
// (ENOENT, EACCES for a path outside the project, EROFS for files read from NodeFS, which change on disk).
window.repogoFS = async (op, path, options = {}) => {
  const answer = await call({ type: 'fs', op, path, options })
  if (answer.error) throw Object.assign(new Error(answer.error), { code: answer.code })
  return answer.value
}

// The phone saved a project file: resolves once Next's watcher has it, with { count, ms }.
window.repogoChanged = async () => {
  await window.repogoReady
  return call({ type: 'changed' })
}

// A request for the site: `request` is { method, url, headers: { name: value }, body }, and the answer
// { status, statusText, headers: [[name, value]], stream }, whose body is then read a chunk at a time (at most
// 64 KB) until `done`. Bodies are base64 for the app, which passes strings to and from Swift, and bytes with
// `binary` (a page).
window.repogoStreamOpen = async (request, { binary = false, signal } = {}) => {
  await window.repogoReady
  const answer = await call({ type: 'request', request, binary, stream: true }, signal)
  if (answer.error) throw new Error(answer.error)
  return answer
}
window.repogoStreamRead = async (stream, { binary = false } = {}) => {
  const answer = await call({ type: 'stream-read', stream, binary })
  if (answer.error) throw new Error(answer.error)
  return answer
}
window.repogoStreamCancel = (stream) => call({ type: 'stream-cancel', stream })

// A WebSocket upgrade for the server (Next's and Vite's HMR, a project's own): `request` as repogoStreamOpen takes
// it, without a body. Resolves whether the server took it; its bytes then go both ways, base64 from the app or bytes
// from a page: repogoSocketSend in, the `socket` event out, until repogoSocketClose or a `closed` one.
window.repogoSocketOpen = async (socket, request) => {
  await window.repogoReady
  const answer = await call({ type: 'socket-open', socket, request })
  return answer.opened === true
}
window.repogoSocketSend = (socket, data) => worker.postMessage({ type: 'socket-data', socket,
  bytes: typeof data === 'string' ? fromBase64(data) : data })
window.repogoSocketClose = (socket) => worker.postMessage({ type: 'socket-close', socket })

// Through the engine's own toBase64 / fromBase64 where it has them (Chromium 140, Safari 18.2): the loops cost ~1 ms per
// 64 KB (benchmarks/LOG.md, bridge-base64), the engine's 3 µs.
function base64(bytes) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64()
  let text = ''
  for (let index = 0; index < bytes.length; index += 0x8000) text += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  return btoa(text)
}
function fromBase64(text) {
  if (typeof Uint8Array.fromBase64 === 'function') {
    try {
      return Uint8Array.fromBase64(text)
    } catch {}
  }
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
}

// Ends the worker: its server and every pending call. The worker first closes its OPFS store (a handle locks its
// file until then), for at most a second.
window.repogoStop = async () => {
  if (!stoppedError) await Promise.race([call({ type: 'stop' }).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 1000))])
  worker.terminate()
  for (const id of [...terminals.keys()]) endTerminal(id, 1)
  for (const id of [...processes.keys()]) window.repogoExecKill(id)
  holder?.worker.terminate()
  const error = new Error('The runtime was stopped')
  failed(error)
  failCalls(error)
}

// More processes beside the session's own, on the same files: each is a runtime worker of its own (worker.js) on a
// port to the files' holder, so they read and write what the session's process does, hear each other's changes,
// and run at once, as a terminal's commands do. Only when the files are held (repogoMount's `shared`), waiting for
// a mount under way; `name` and `args` as repogoSpawn takes them. `id` is the caller's for the process (one of its
// own, so it can follow the process before this answers), or the next free one. Resolves with the process's id once
// its command is resolved and running, or throws the reason it can't run, with its `code`: a process that ends
// before then (its worker failed to load, say) throws too, and sends no `processExit`. Its console lines come as
// `processOutput` ({ id, line }, `line` as the `log` event's: "warn: …" goes to stderr), its end as `processExit`
// ({ id, code }): process.exit, an install's result, an error nothing caught, running out of work (worker.js
// runNode `exitWhenIdle`), or repogoExecKill.
const processes = new Map() // id → its end(code)
let nextProcess = 1
window.repogoExec = async (name, args = [], env = {}, directory = '/', fetchToken = null, id = null) => {
  await mounting?.catch(() => {})
  if (id === null) while (processes.has(nextProcess)) nextProcess++
  id ??= nextProcess++
  const { kind } = await startProcess(id, { name, args, env, directory, fetchToken }, {
    onLine: (line) => emit('processOutput', { id, line }),
    onExit: (code) => emit('processExit', { id, code }),
  })
  return { id, kind }
}

// Ends a process repogoExec started, as a signal would: 143 by default, Node's code for SIGTERM (130 for Ctrl+C).
window.repogoExecKill = (id, code = 143) => processes.get(id)?.(code)

// A process beside the session's own, by `id` (any key not running already): repogoExec's, or a terminal's. Its
// console lines go to `onLine`, its end to `onExit` once it was running; resolves with what its command resolved to.
async function startProcess(id, { name, args, env, directory, fetchToken }, { onLine, onExit }) {
  if (processes.has(id)) throw Object.assign(new Error(`Process ${id} is running already`), { code: 'unsupported-operation' })
  const files = connectFiles()
  if (!files) {
    throw Object.assign(new Error("The session's files aren't shared: create it with sharedFiles, in a cross-origin isolated page"),
      { code: 'unsupported-operation' })
  }
  const process = new Worker('/__repogo/node/runtime/worker.js', { type: 'module', name: `process ${id}` })
  const replies = new Map()
  let nextReply = 0
  let running = false
  const ask = (message, transfer = []) => new Promise((resolve) => {
    const reply = nextReply++
    replies.set(reply, resolve)
    process.postMessage({ ...message, id: reply }, transfer)
  })
  const end = (code, reason = `The process exited with ${code}`) => {
    if (!processes.delete(id)) return
    process.terminate()
    if (running) return onExit(code)
    for (const resolve of replies.values()) resolve({ error: reason, code: 'process-crashed' })
    replies.clear()
  }
  processes.set(id, end)
  process.onmessage = ({ data }) => {
    if (data.type === 'log') onLine(data.text)
    else if (data.type === 'exited') end(data.code)
    else if (data.type === 'reply') {
      replies.get(data.id)?.(data)
      replies.delete(data.id)
    }
  }
  process.onerror = (event) => {
    event.preventDefault()
    const reason = event.message || 'The process worker failed'
    if (running) onLine(`error: ${reason}`)
    end(1, reason)
  }
  const mounted = await ask({ type: 'mount', held: files }, [files])
  const spawned = mounted.error ? mounted
    : await ask({ type: 'spawn', command: { name, args }, env, directory, fetchToken, exitWhenIdle: true })
  if (spawned.error) {
    end(1)
    throw Object.assign(new Error(spawned.error), { code: spawned.code })
  }
  running = true
  // An install answers once it's done, with its code.
  if (spawned.kind === 'install') queueMicrotask(() => end(spawned.code))
  return { kind: spawned.kind }
}

// Terminals on the session's files: a shell in a worker of its own (terminal.js, from src/terminal/), whose runtime
// commands are processes as repogoExec's are, so they run beside the session's own and Ctrl+C ends only theirs.
// It speaks as a PTY does, text both ways: keys in (repogoTerminalInput, "\r" for Enter, "\x03" for Ctrl+C, escape
// sequences for the arrows), ANSI out (`terminalOutput` { id, data }, batched), and `terminalExit` ({ id, code })
// once it ends: `exit` typed, repogoTerminalClose, or repogoStop. `id` is the caller's. When the files are held, as for
// repogoExec; or on NodeFS (the app's sites, files on disk), where the shell reads through the routes, can't write
// yet (EROFS), and its runtime commands go to the session's worker (sessionCommand): installs run, a process of
// their own can't start yet. Not on files handed over and kept in the session's memory. `env` is every command's;
// `fetchToken` as repogoSpawn takes it.
const terminals = new Map() // id → { worker, processes: Set of process ids, fetchToken, closed }
let serverRunning = false
window.repogoTerminalOpen = async (id, { cols = 80, rows = 24, env = {}, fetchToken = null } = {}) => {
  await mounting?.catch(() => {})
  if (terminals.has(id)) throw Object.assign(new Error(`Terminal ${id} is open already`), { code: 'unsupported-operation' })
  const files = connectFiles()
  if (!files && handedOver) {
    throw Object.assign(new Error("A terminal needs the session's files shared: create it with sharedFiles, in a cross-origin isolated page"),
      { code: 'unsupported-operation' })
  }
  const worker = new Worker('/__repogo/node/runtime/terminal.js', { type: 'module', name: `terminal ${id}` })
  const terminal = { worker, processes: new Set(), fetchToken, closed: null }
  terminals.set(id, terminal)
  let opened
  const ready = new Promise((resolve, reject) => { opened = { resolve, reject } })
  worker.onmessage = ({ data }) => {
    if (data.type === 'ready') opened.resolve()
    else if (data.type === 'output') emit('terminalOutput', { id, data: data.data })
    else if (data.type === 'exit') endTerminal(id, data.code)
    else if (data.type === 'exec') runForTerminal(id, data)
    else if (data.type === 'kill') processes.get(`terminal ${id}: ${data.process}`)?.(data.code)
  }
  worker.onerror = (event) => {
    event.preventDefault()
    const reason = event.message || 'The terminal worker failed'
    opened.reject(Object.assign(new Error(reason), { code: 'process-crashed' }))
    emit('terminalOutput', { id, data: `\r\n${reason}\r\n` })
    endTerminal(id, 1)
  }
  worker.postMessage({ type: 'open', files, routes: files ? null : routes, cols, rows, env, serverRunning }, files ? [files] : [])
  await ready
}
window.repogoTerminalInput = (id, data) => terminals.get(id)?.worker.postMessage({ type: 'input', data })
window.repogoTerminalResize = (id, cols, rows) => terminals.get(id)?.worker.postMessage({ type: 'resize', cols, rows })
// Ends it once its output is out, at most a second from now; what it runs is killed.
window.repogoTerminalClose = async (id) => {
  const terminal = terminals.get(id)
  if (!terminal) return
  const closed = new Promise((resolve) => { terminal.closed = resolve })
  terminal.worker.postMessage({ type: 'close', code: 0 })
  await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 1000))])
  endTerminal(id, 0)
}

function endTerminal(id, code) {
  const terminal = terminals.get(id)
  if (!terminal) return
  terminals.delete(id)
  for (const process of terminal.processes) processes.get(process)?.(143)
  terminal.worker.terminate()
  emit('terminalExit', { id, code })
  terminal.closed?.()
}

// A terminal's runtime command, as a process of its own, its lines and end sent back to the terminal's worker.
// A terminal's runtime command where the files aren't held (NodeFS): the session's worker runs it (worker.js
// terminalCommand), its output going to the terminal as a process's lines. Ctrl+C stops the terminal waiting for it.
const sessionCommands = new Map() // id → { line(stream, text), exit(code) }
let nextSessionCommand = 0
function sessionCommand(key, { name, args, directory }, tell, done) {
  const id = nextSessionCommand++
  const end = (code) => {
    if (!sessionCommands.delete(id)) return
    processes.delete(key)
    done()
    tell({ type: 'process-exit', code })
  }
  sessionCommands.set(id, {
    line: (stream, text) => {
      for (const line of text.replace(/\n$/, '').split('\n')) tell({ type: 'process-output', line: `${stream === 'stderr' ? 'warn' : 'log'}: ${line}` })
    },
    exit: end,
  })
  processes.set(key, end)
  worker.postMessage({ type: 'terminal-command', id, name, args, directory })
  tell({ type: 'process-started' })
}

async function runForTerminal(id, { process, name, args, env, directory }) {
  const terminal = terminals.get(id)
  if (!terminal) return
  const key = `terminal ${id}: ${process}`
  const tell = (message) => terminals.get(id)?.worker.postMessage({ ...message, process })
  terminal.processes.add(key)
  if (!holder) return sessionCommand(key, { name, args, directory }, tell, () => terminal.processes.delete(key))
  try {
    await startProcess(key, { name, args, env, directory, fetchToken: terminal.fetchToken }, {
      onLine: (line) => tell({ type: 'process-output', line }),
      onExit: (code) => {
        terminal.processes.delete(key)
        tell({ type: 'process-exit', code })
      },
    })
    tell({ type: 'process-started' })
  } catch (error) {
    terminal.processes.delete(key)
    tell({ type: 'process-failed', message: error.message })
  }
}

// Tells each terminal whether the session's own server is up, so `npm run dev` there doesn't start a second.
function serverIs(running) {
  serverRunning = running
  for (const { worker } of terminals.values()) worker.postMessage({ type: 'server', running })
}

// Tells the app the functions above exist, which a finished load alone doesn't promise (after a crash, WebKit
// can report the page loaded before this script has run).
emit('ready', 'ready')
