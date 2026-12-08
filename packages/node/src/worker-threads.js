import EventEmitter from './events.js'
import { isPooled } from './buffer.js'
import { nativeFSPort } from './loopback.js'

// A transfer list without Buffer's pool (buffer.js), which is copied instead: transferring it would detach every other
// small Buffer on it. (Node's pool can't be transferred either.)
const transferable = (transfer) => {
  if (Array.isArray(transfer)) return transfer.filter((item) => !isPooled(item))
  if (Array.isArray(transfer?.transfer)) return { ...transfer, transfer: transfer.transfer.filter((item) => !isPooled(item)) }
  return transfer
}

// Node's MessagePort (a NodeEventTarget): the browser's, with an EventEmitter's methods on top. A listener for 'message'
// or 'messageerror' gets the value, as Node's does; one for an emitted event gets what was emitted. close() ends both
// ends, each emitting 'close' (the other end hears of it through a last message nothing else sees).
const WATCHING_CLOSE = Symbol.for('repogo.portWatchingClose')
// The marker in that last message: a string key, since cloning drops symbol ones.
const CLOSED = '__repogoPortClosed'
const listening = new WeakMap() // port → Map(listener → [type, the browser listener])
function installNodePorts(Port) {
  if (!Port || Port.prototype.on) return
  const valueOf = (type, event) => (type === 'message' || type === 'messageerror' ? event.data : event.detail)
  const add = (port, type, listener, once) => {
    const wrapped = (event) => {
      if (event.data?.[CLOSED]) return
      if (once) port.off(type, listener)
      listener.call(port, valueOf(type, event))
    }
    if (!listening.has(port)) listening.set(port, new Map())
    listening.get(port).set(listener, [type, wrapped])
    port.addEventListener(type, wrapped)
    if (type === 'message') port.start()
    if (type === 'close') watchClose(port)
    return port
  }
  // The other end's close arrives as a message; this end then closes too and says so.
  const watchClose = (port) => {
    if (port[WATCHING_CLOSE]) return
    port[WATCHING_CLOSE] = (event) => {
      if (!event.data?.[CLOSED]) return
      Port.prototype.close.call(port)
      port.dispatchEvent(new Event('close'))
    }
    port.addEventListener('message', port[WATCHING_CLOSE])
    port.start()
  }
  const close = Port.prototype.close
  Object.assign(Port.prototype, {
    on(type, listener) {
      return add(this, type, listener, false)
    },
    addListener(type, listener) {
      return add(this, type, listener, false)
    },
    once(type, listener) {
      return add(this, type, listener, true)
    },
    off(type, listener) {
      const entry = listening.get(this)?.get(listener)
      if (entry) {
        listening.get(this).delete(listener)
        this.removeEventListener(entry[0], entry[1])
      }
      return this
    },
    removeListener(type, listener) {
      return this.off(type, listener)
    },
    emit(type, value) {
      return this.dispatchEvent(new CustomEvent(type, { detail: value }))
    },
    close(callback) {
      if (typeof callback === 'function') this.once('close', callback)
      try {
        this.postMessage({ [CLOSED]: true })
      } catch {}
      close.call(this)
      queueMicrotask(() => this.dispatchEvent(new Event('close')))
    },
    ref() {
      return this
    },
    unref() {
      return this
    },
    hasRef: () => false,
  })
}
installNodePorts(globalThis.MessagePort)
// Node's BroadcastChannel can be unref'd, as its ports can (Nuxt's dev server unrefs one); the browser's has no such thing.
if (globalThis.BroadcastChannel && !BroadcastChannel.prototype.unref) {
  Object.assign(BroadcastChannel.prototype, { ref() { return this }, unref() { return this } })
}

// node:worker_threads. With `threads` (the page's worker passes it), a Worker is a real thread: a nested Web Worker
// running a runtime of its own on the same files (app/thread.js), so threads can share memory (SharedArrayBuffer,
// a shared WebAssembly.Memory) on a cross-origin isolated page, as Rolldown's WebAssembly needs. `thread` is this
// runtime's own place when it is one: its parentPort, workerData and threadId. Without real threads, `threads` is
// sameThreadWorkers below, and a Worker runs on this thread. Without `threads`, a Worker can't start, and says so.
//   threads.start({ filename, workerData, env, argv, execArgv, cwd }) → { thread: Worker, port: MessagePort }
// `hold()` is the process's liveness (runtime.js): a Worker keeps its parent alive until it exits, unless unref'd, and
// a thread's parentPort keeps the thread alive while something listens for its messages, as Node's do.
export function createWorkerThreads({ process, threads, thread, hold }) {
  class Worker extends EventEmitter {
    constructor(filename, options = {}) {
      super()
      if (!threads) {
        throw Object.assign(new Error('node:worker_threads Worker needs a project read from NodeFS in the iPhone runtime'),
          { code: 'ERR_NOT_AVAILABLE_ON_IPHONE' })
      }
      // With `eval`, `filename` is the code itself, run as Node runs an eval Worker's ([worker eval], as node -e).
      const path = options.eval ? '[worker eval]' : String(filename instanceof URL ? decodeURIComponent(filename.pathname) : filename)
      const started = threads.start({
        filename: path.startsWith('/') || options.eval ? path : `${process.cwd().replace(/\/$/, '')}/${path}`,
        ...(options.eval && { eval: String(filename) }),
        workerData: options.workerData,
        env: options.env && typeof options.env === 'object' ? { ...options.env } : { ...process.env },
        argv: (options.argv ?? []).map(String),
        execArgv: options.execArgv ?? [],
        cwd: process.cwd(),
      })
      this.threadId = started.threadId
      this.resourceLimits = {}
      this.port = started.port
      this.thread = started.thread
      this.exited = false
      this.token = hold()
      // What the thread's script sends through parentPort, as Node gives it: the value itself.
      this.port.onmessage = ({ data }) => this.emit('message', data)
      // The thread's own channel says when it exits or fails; its console goes through the page's.
      this.thread.addEventListener('message', ({ data }) => {
        if (data?.type === 'exit') this.finish(data.code)
        if (data?.type === 'error') this.emit('error', Object.assign(new Error(data.message), { stack: data.stack }))
      })
      this.thread.addEventListener('error', (event) => {
        event.preventDefault()
        this.emit('error', new Error(event.message || 'The worker thread failed'))
        this.finish(1)
      })
      queueMicrotask(() => this.emit('online'))
    }

    postMessage(value, transfer) {
      this.port.postMessage(value, transferable(transfer))
    }

    terminate() {
      this.thread.terminate()
      this.finish(1)
      return Promise.resolve(1)
    }

    finish(code) {
      if (this.exited) return
      this.exited = true
      this.token.release()
      this.port.close()
      queueMicrotask(() => this.emit('exit', code))
    }

    ref() {
      this.token.ref()
    }

    unref() {
      this.token.unref()
    }
  }

  return {
    isMainThread: !thread,
    parentPort: thread ? parentPortFor(thread.port, thread.exit, hold) : null,
    workerData: thread?.workerData ?? null,
    threadId: thread?.threadId ?? 0,
    resourceLimits: {},
    Worker,
    SHARE_ENV: Symbol.for('nodejs.worker_threads.SHARE_ENV'),
    MessageChannel,
    MessagePort,
    BroadcastChannel,
    markAsUncloneable: () => {},
    markAsUntransferable: () => {},
    isMarkedAsUntransferable: (value) => isPooled(value),
    receiveMessageOnPort: () => undefined,
    getEnvironmentData: () => undefined,
    setEnvironmentData: () => {},
  }
}

// A thread's parentPort: Node's MessagePort shape (an EventEmitter whose 'message' gives the value) over the
// MessagePort the parent handed over. A thread on the page's own thread has `exit`: process.exit from a message
// ends the thread there, where nothing else would catch it. While it has a 'message' listener and isn't unref'd, it
// holds the thread alive (a token from `hold`).
function parentPortFor(port, exit, hold) {
  const parentPort = new EventEmitter()
  const listened = holdWhileListening(parentPort, ['message'], hold)
  port.onmessage = ({ data }) => {
    try {
      parentPort.emit('message', data)
    } catch (error) {
      if (!exit || error?.constructor?.name !== 'ProcessExit') throw error
      exit(error.code)
    }
  }
  parentPort.postMessage = (value, transfer) => port.postMessage(value, transferable(transfer))
  parentPort.close = () => {
    listened.close()
    port.close()
  }
  parentPort.start = () => port.start()
  parentPort.ref = listened.ref
  parentPort.unref = listened.unref
  return parentPort
}

// A channel's hold on its process, as Node's MessagePort and a forked child's IPC channel have: a token from `hold`
// while `emitter` has a listener for one of `types`, until unref() or close().
export function holdWhileListening(emitter, types, hold) {
  let referenced = true
  let token = null
  const update = () => {
    const wanted = referenced && types.some((type) => emitter.listenerCount(type) > 0)
    if (wanted && !token) token = hold()
    if (!wanted && token) token = (token.release(), null)
  }
  // 'newListener' comes before the listener is added.
  emitter.on('newListener', (type) => types.includes(type) && queueMicrotask(update))
  emitter.on('removeListener', (type) => types.includes(type) && update())
  const set = (value) => () => {
    referenced = value
    update()
  }
  return { ref: set(true), unref: set(false), close: set(false) }
}

// The engine's Worker, as the runtime loads: packages' thread scripts put Node's in its place (Rolldown's
// wasi-worker.mjs and Emscripten's both set globalThis.Worker to worker_threads.Worker).
const WebWorker = globalThis.Worker

// `threads` for createRuntime over NodeFS routes (`fs.url`, the site's own by default), or over handed-over files in
// a cross-origin isolated session (`held`, port-files.js's portFiles or heldFiles on the worker that holds them,
// app/files-worker.js): each Worker is a nested Web Worker running app/thread.js with the options and a MessagePort
// for parentPort. Its console comes back as `{ type: 'log' }` on the thread's own channel, given to `log`.
// Over handed-over files the holder makes each thread, on a port it hands back: a Web Worker made by a worker doesn't
// start while its maker is blocked, and napi-rs WebAssembly (Rolldown) and Emscripten (sharp) block their thread from
// the moment they ask for a thread until it has started. The holder never blocks.
export function webWorkerThreads({ script = '/__repogo/node/runtime/thread.js', fs, held = null, fetchToken, log }) {
  let nextThreadId = 1
  return {
    start(options) {
      const threadId = nextThreadId++
      // Each real thread is a web worker with its own memory: how many a run starts says where its memory went.
      log(`lifecycle ${JSON.stringify({ phase: 'thread-start', threadId })}`)
      const channel = new MessageChannel()
      const filesPort = held?.connect()
      // A thread on NodeFS routes makes its synchronous calls through the page too (loopback.js), on a port of its own.
      const nativeFS = held ? null : nativeFSPort()
      const message = { type: 'thread', port: channel.port2, fs, files: filesPort, nativeFS, fetchToken, threadId, ...options }
      const transfer = [channel.port2, filesPort, nativeFS].filter(Boolean)
      const thread = held ? madeThread(held, message, transfer) : new WebWorker(script, { type: 'module', name: `thread ${threadId}` })
      thread.addEventListener('message', ({ data }) => {
        if (data?.type === 'log') log(`[thread ${threadId}] ${data.text}`)
      })
      if (!held) thread.postMessage(message, transfer)
      return { thread, port: channel.port1, threadId }
    },
  }
}

// A thread the holder makes (files-worker.js): what the Worker would be, on a port. Its own channel's messages come
// back on the port, its uncaught errors as `{ type: 'worker-error' }`, given as the Worker's `error` event.
function madeThread(held, message, transfer) {
  const control = new MessageChannel()
  held.makeThread(control.port2, message, transfer)
  const thread = new EventTarget()
  control.port1.onmessage = ({ data }) => {
    if (data?.type === 'worker-error') {
      const event = new Event('error')
      event.message = data.message
      thread.dispatchEvent(event)
    } else thread.dispatchEvent(new MessageEvent('message', { data }))
  }
  thread.terminate = () => {
    control.port1.postMessage({ type: 'terminate' })
    control.port1.close()
  }
  return thread
}

// `threads` without threads (a session given its files): a Worker's script runs here, after its constructor returns,
// in a runtime of its own on the same files and servers, as a child process does (`run(options, thread)`
// makes that runtime, `thread` its place). Its parentPort is a real MessageChannel's, so messages arrive later, as across threads. A
// server it starts is one its parent can reach, as Nitro's dev server reaches its worker's. What it can't do is
// block waiting for its parent (Atomics.wait), which would block both.
export function sameThreadWorkers(run) {
  let nextThreadId = 1
  return {
    start(options) {
      const threadId = nextThreadId++
      const channel = new MessageChannel()
      const thread = new EventTarget()
      let ended = false
      let runtime = null
      const tell = (data) => queueMicrotask(() => thread.dispatchEvent(new MessageEvent('message', { data })))
      const exit = (code) => {
        if (ended) return
        ended = true
        runtime?.liveness?.stop()
        channel.port2.close()
        tell({ type: 'exit', code })
      }
      thread.terminate = () => exit(1)
      queueMicrotask(() => {
        try {
          runtime = run(options, { port: channel.port2, workerData: options.workerData, threadId, exit })
          // process.exit later, from code the script started, ends the thread (the page's handler calls this).
          runtime.process[Symbol.for('repogo.onExit')] = exit
          // An eval Worker's code, or its file; then it ends once it has nothing left to do.
          if (options.eval !== undefined) runtime.evaluate(options.eval, { name: '[worker eval]' })
          else runtime.require(options.filename)
          runtime.ended().then(exit)
        } catch (error) {
          if (error?.constructor?.name === 'ProcessExit') return exit(error.code)
          tell({ type: 'error', message: error?.message ?? String(error), stack: error?.stack ?? '' })
          exit(1)
        }
      })
      return { thread, port: channel.port1, threadId }
    },
  }
}
