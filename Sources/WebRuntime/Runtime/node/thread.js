// A worker_threads Worker's thread (src/worker-threads.js): a nested Web Worker running a runtime of its own on the
// project's files, read from NodeFS routes as the page's worker reads them, or from the worker that holds files
// handed over (app/files-worker.js, through port-files.js), and seen at /project as there (mount.js).
// The first message says what to run and hands over the MessagePort that is the script's parentPort; everything the
// script exchanges with its parent goes through that port, so its own onmessage and postMessage (Rolldown's
// wasi-worker.mjs sets both) never see this file's. On this thread's own channel go its console (`log`), an uncaught
// error (`error`) and its exit (`exit`), which the parent's Worker turns into its events.
import { cached, createRuntime, installGlobals, loopback, memory, mountAt, portFiles, syncChildren, useNativeFS, webWorkerThreads } from './runtime.js'

const control = self.postMessage.bind(self)
// A Node thread's globals are ordinary properties; a Web Worker's `self` is read-only, and Rolldown's thread script
// sets it (Object.assign(globalThis, { self, … })), which throws in a module's strict code.
Object.defineProperty(globalThis, 'self', { value: globalThis, writable: true, configurable: true, enumerable: true })
// A Node thread has no global postMessage either: Emscripten's thread script (sharp's) wires its messages to
// parentPort only when there is none, and would otherwise talk to this file's channel instead of its parent.
Object.defineProperty(globalThis, 'postMessage', { value: undefined, writable: true, configurable: true, enumerable: true })
for (const level of ['log', 'info', 'warn', 'error']) {
  console[level] = (...args) => control({ type: 'log', text: `${level}: ${args.map(describe).join(' ')}` })
}

function describe(arg) {
  if (typeof arg === 'string') return arg
  if (arg instanceof Error) return arg.stack?.startsWith(`${arg.name}: `) ? arg.stack : `${arg.name}: ${arg.message}\n${arg.stack ?? ''}`
  try {
    return JSON.stringify(arg)
  } catch {
    return String(arg)
  }
}

let runtime = null
let ended = false
function exit(code) {
  if (ended) return
  ended = true
  control({ type: 'exit', code })
}

addEventListener('message', function begin({ data }) {
  if (data?.type !== 'thread') return
  removeEventListener('message', begin)
  const shared = data.files ? portFiles(data.files) : null
  useNativeFS(data.nativeFS)
  const link = shared ? null : loopback(data.fs?.url)
  const project = mountAt(shared ?? memory(cached(link), { persist: link.persist }))
  runtime = createRuntime({ send: project.send, sendAsync: project.sendAsync, changes: project.changes, cwd: data.cwd,
    env: data.env, argv: [data.filename, ...data.argv], execArgv: data.execArgv, idle: true,
    thread: { port: data.port, workerData: data.workerData, threadId: data.threadId },
    threads: webWorkerThreads({ fs: data.fs, held: shared, fetchToken: data.fetchToken,
      log: (text) => control({ type: 'log', text }) }),
    children: shared ? syncChildren(shared, { fetchToken: data.fetchToken }) : null })
  installGlobals(runtime, { fetchToken: data.fetchToken })
  try {
    // An eval Worker's code, or its file.
    if (data.eval !== undefined) runtime.evaluate(data.eval, { name: '[worker eval]' })
    else runtime.require(data.filename)
    // A thread with nothing left to do ends, as Node's does (its parentPort, listened to, keeps it).
    runtime.ended().then(exit)
  } catch (error) {
    failed(error)
  }
})

// process.exit ends the thread with its code; anything else uncaught is the Worker's 'error', then exit 1, as Node's.
function failed(error) {
  if (error?.constructor?.name === 'ProcessExit') return exit(error.code)
  control({ type: 'error', message: error?.message ?? String(error), stack: error?.stack ?? '' })
  exit(1)
}
for (const event of ['error', 'unhandledrejection']) {
  addEventListener(event, (caught) => {
    if (!runtime) return
    caught.preventDefault()
    failed(caught.error ?? caught.reason)
  })
}
