// Node's built-in modules for the runtime's `require`. Those with a real implementation are Node's own path
// and querystring (vendor/node-lib.js), ports of Node's own (buffer, events, punycode), or from this folder:
// fs, process, http (http.js), zlib over pako (zlib.js), crypto's random functions, hashes and HMACs
// (crypto.js), child_process running Node scripts in a child runtime (child-process.js), net's servers and
// connections within the runtime (net.js), vm (vm.js) and the timers (timers.js). util, async_hooks, os, url, tty, constants and module cover what packages commonly use
// at load; stream is the readable-stream port. Any other built-in, or member, is a stand-in that loads and
// throws a clear error only when used, so a package that merely imports it still runs; `touched` records what
// was used.
import { createBlockList } from './net-blocklist.js'
import './browser-process.js'
import { captureCallSites, getCallSites } from './stack.js'
import { createNodeTest } from './node-test.js'
import { StringDecoder } from './string-decoder.js'
import { createNodeInternals } from './node-internals.js'
import { SIGNALS } from './process.js'
import { createConsole } from './console.js'
import { registerNodeInternals } from './node-registry.js'
import { Buffer, bufferModule } from './buffer.js'
import EventEmitter from './events.js'
import { createNodePath, createNodeQuerystring } from './vendor/node-lib.js'
import { createZlib } from './zlib.js'
import { createVM } from './vm.js'
import { createChildProcess } from './child-process.js'
import { createWorkerThreads } from './worker-threads.js'
import { createWASI } from './wasi.js'
import { createCrypto } from './crypto.js'
import { clearImmediate, createTimersPromises, NODE_TIMERS, setImmediate } from './timers.js'
import { clientFor } from './http.js'
import { createNet } from './net.js'
import punycode from 'punycode/punycode.js'
// Node's shape: `require('stream')` is the legacy Stream, with Readable and the rest on it. browser.js, browserify's,
// is Readable itself, so readable-stream 2 and 3 (which subclass `require('stream')` and call it as their Stream from
// Readable's constructor) got a core Readable's state in place of their own: Firestore's gRPC streams then failed in
// pipe(), `Cannot set property pipesCount of #<ReadableState> which has only a getter`.
import stream from 'readable-stream/lib/stream.js'
import { AbortError } from 'readable-stream/lib/ours/errors.js'
import streamPromises from 'readable-stream/lib/stream/promises.js'

// Node 22's `require('module').builtinModules`, without the internal `_` ones.
export const BUILTIN_NAMES = [
  'assert', 'assert/strict', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto',
  'dgram', 'diagnostics_channel', 'dns', 'dns/promises', 'domain', 'events', 'fs', 'fs/promises', 'http', 'http2',
  'https', 'inspector', 'inspector/promises', 'module', 'net', 'os', 'path', 'path/posix', 'path/win32',
  'perf_hooks', 'process', 'punycode', 'querystring', 'readline', 'readline/promises', 'repl', 'stream',
  'stream/consumers', 'stream/promises', 'stream/web', 'string_decoder', 'sys', 'timers', 'timers/promises',
  'tls', 'trace_events', 'tty', 'url', 'util', 'util/types', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib',
]
// Built-ins that exist only with the `node:` prefix.
const PREFIX_ONLY = new Set(['sea', 'sqlite', 'test', 'test/reporters'])
// Node's old names for the stream classes, which require() still finds, though builtinModules doesn't list them.
const LEGACY = { _stream_readable: 'Readable', _stream_writable: 'Writable', _stream_duplex: 'Duplex',
  _stream_transform: 'Transform', _stream_passthrough: 'PassThrough' }

// The built-in a request names, or null: `fs`, `node:fs`, and `node:test`, which needs its prefix.
export function builtinName(request) {
  if (request.startsWith('node:')) {
    const name = request.slice('node:'.length)
    return BUILTIN_NAMES.includes(name) || PREFIX_ONLY.has(name) ? name : null
  }
  return BUILTIN_NAMES.includes(request) || Object.hasOwn(LEGACY, request) ? request : null
}

// A process nobody waits on to end (the page's own) counts nothing.
const UNCOUNTED = () => ({ ref() {}, unref() {}, release() {}, hasRef: () => true })

// `http` is the runtime's createHTTP(), whose module is the built-in and whose dispatch serves requests.
// `runNode(argv, { cwd, env, stdout, stderr })` runs a Node script in a child runtime (child_process).
// `threads` starts a real thread for a Worker, and `thread` is this runtime's place when it is one
// (worker-threads.js); without `threads`, a Worker can't start.
// `hold()` is the process's liveness (runtime.js): a token for pending work, held until released, while referenced;
// `timers` its setTimeout and setInterval, which hold one each.
export function createBuiltins({ fs, process, modules, http, runNode, threads = null, thread = null, hold = UNCOUNTED, timers = NODE_TIMERS }) {
  const touched = new Set()
  const made = new Map()
  const asyncHooks = createAsyncHooks()
  const factories = {
    // Node's own assert and util (node-internals.js), with what they use.
    assert: () => nodeInternals().require('assert'),
    'assert/strict': () => nodeInternals().require('assert/strict'),
    test: () => createNodeTest({ process, assert: builtin('assert') }),
    buffer: () => bufferModule,
    events: () => EventEmitter,
    fs: () => fs,
    'fs/promises': () => fs.promises,
    querystring: () => createNodeQuerystring({ Buffer }),
    path: () => createNodePath({ cwd: () => process.cwd() }),
    // The same objects as path.posix and path.win32, as Node's are.
    'path/posix': () => builtin('path').posix,
    'path/win32': () => builtin('path').win32,
    process: () => process,
    util: () => nodeInternals().require('util'),
    'util/types': () => nodeInternals().require('internal/util/types'),
    sys: () => builtin('util'),
    async_hooks: () => asyncHooks,
    os: () => createOS(process),
    url: () => nodeInternals().require('url'),
    module: () => modules.moduleBuiltin(),
    string_decoder: () => ({ StringDecoder }),
    'timers/promises': () => createTimersPromises(timers),
    timers: () => ({ ...timers, setImmediate, clearImmediate }),
    // The page's console, with Node's Console class: new Console(stdout, stderr) writes to those streams.
    console: () => {
      console.Console ??= createConsole(process, () => builtin('util')).Console
      return console
    },
    ...Object.fromEntries(Object.entries(LEGACY).map(([name, member]) => [name, () => builtin('stream')[member]])),
    punycode: () => punycode,
    tty: () => createTTY(),
    constants: () => ({ ...FS_CONSTANTS }),
    crypto: () => partial('crypto', createCrypto(), touched),
    stream: () => {
      const module = withWebStreams(stream)
      // Node 22.6's duplexPair: Node's own (internal/streams/duplexpair.js), on these streams.
      module.duplexPair ??= (options) => nodeInternals().require('internal/streams/duplexpair')(options)
      // Node 22's Writable[Symbol.asyncDispose] (lib/internal/streams/writable.js), which readable-stream predates:
      // destroyed with an AbortError if it hadn't finished, settled once it has closed.
      module.Writable.prototype[Symbol.asyncDispose] ??= async function () {
        let error
        if (!this.destroyed) {
          error = this.writableFinished ? null : new AbortError()
          this.destroy(error)
        }
        await new Promise((resolve, reject) =>
          module.finished(this, (err) => (err && err.name !== 'AbortError' ? reject(err) : resolve(null))))
      }
      return module
    },
    'stream/promises': () => streamPromises,
    'stream/web': () => ({ ReadableStream, ReadableStreamDefaultReader, ReadableStreamBYOBReader,
      ReadableStreamDefaultController, ReadableByteStreamController, ReadableStreamBYOBRequest,
      WritableStream, WritableStreamDefaultWriter, WritableStreamDefaultController,
      TransformStream, TransformStreamDefaultController, TextEncoderStream, TextDecoderStream,
      ByteLengthQueuingStrategy, CountQueuingStrategy, CompressionStream, DecompressionStream }),
    vm: () => partial('vm', createVM(), touched),
    diagnostics_channel: () => createDiagnosticsChannel(),
    child_process: () => partial('child_process', createChildProcess({ process, runNode, hold }), touched),
    zlib: () => partial('zlib', createZlib(), touched),
    dns: () => partial('dns', createDNS(), touched),
    net: () => partial('net', { ...createNet({ http, fs, isIP, hold }), BlockList: createBlockList(isIP) }, touched),
    'dns/promises': () => partial('dns/promises', createDNS().promises, touched),
    // No debugger can attach: url() is undefined, as Node answers when none is listening.
    inspector: () => partial('inspector', {
      url: () => undefined,
      open: () => {},
      close: () => {},
      waitForDebugger: () => {},
      console: globalThis.console,
      Session: class Session extends EventEmitter {
        connect() {}
        connectToMainThread() {}
        post(method, params, done) {
          ;(typeof params === 'function' ? params : done)?.(null, {})
        }
        disconnect() {}
      },
    }, touched),
    worker_threads: () => createWorkerThreads({ process, threads, thread, hold }),
    wasi: () => createWASI({ fs }),
    perf_hooks: () => partial('perf_hooks', {
      performance: globalThis.performance,
      PerformanceObserver: class PerformanceObserver {
        observe() {}
        disconnect() {}
        static supportedEntryTypes = []
      },
      monitorEventLoopDelay: () => ({ enable() {}, disable() {}, reset() {}, percentile: () => 0, min: 0, max: 0, mean: 0, stddev: 0 }),
      constants: {},
    }, touched),
    // Heap numbers aren't visible from a worker; code reads them to size caches, so they're plausible ones.
    v8: () => partial('v8', {
      getHeapStatistics: () => ({ total_heap_size: 0, used_heap_size: 0, heap_size_limit: 4 * 1024 ** 3, total_available_size: 4 * 1024 ** 3 }),
      getHeapSpaceStatistics: () => [],
      setFlagsFromString: () => {},
      cachedDataVersionTag: () => 0,
    }, touched),
    http: () => partial('http', http.module, touched),
    https: () => partial('https', { Server: http.module.Server, createServer: http.module.createServer, Agent: http.module.Agent,
      globalAgent: new http.module.Agent({ keepAlive: true }), ...clientFor('https:') }, touched),
    // No HTTP/2 server here, but its request and response classes, so `res instanceof Http2ServerResponse` is false
    // (Astro's dev server asks of every response) instead of throwing.
    http2: () => partial('http2', { Http2ServerRequest: class Http2ServerRequest {}, Http2ServerResponse: class Http2ServerResponse {} }, touched),
  }

  // Node's own lib files, made once something requires one.
  let internals = null
  const nodeInternals = () => (internals ??= createNodeInternals({ builtin, isBuiltin: (id) => builtinName(id) !== null,
    process, signals: SIGNALS, fsConstants: FS_CONSTANTS, getCallSites, captureCallSites }))
  registerNodeInternals(nodeInternals)

  // Node's warnings (internal/process/warning.js): process.emitWarning emits 'warning' on the next tick, and the
  // listener Node starts with writes it to stderr, unless warnings are off. Its code loads with the first warning.
  const warnings = () => nodeInternals().require('internal/process/warning')
  process.emitWarning = function emitWarning(...args) {
    return warnings().emitWarning(...args)
  }
  if (process.env.NODE_NO_WARNINGS !== '1' && !process.execArgv.includes('--no-warnings')) {
    process.on('warning', function onWarning(warning) {
      warnings().onWarning(warning)
    })
  }

  function builtin(name) {
    if (!made.has(name)) made.set(name, factories[name] ? factories[name]() : standIn(name, touched))
    return made.get(name)
  }

  return {
    touched,
    resetAsyncStores: asyncHooks.reset,
    get: builtin,
  }
}

// net.isIP: 4, 6, or 0 for anything else, as Node answers (an IPv6 address may carry a zone, fe80::1%en0).
function isIP(input) {
  const text = String(input)
  const v4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
  if (v4.test(text)) return 4
  const [address, zone] = text.split('%')
  if (zone === '' || !address.includes(':')) return 0
  const tail = address.includes('.') ? address.slice(address.lastIndexOf(':') + 1) : null
  if (tail !== null && !v4.test(tail)) return 0
  const head = tail === null ? address : address.slice(0, address.lastIndexOf(':') + 1) + '0:0'
  const halves = head.split('::')
  if (halves.length > 2) return 0
  const groups = halves.map((half) => (half ? half.split(':') : []))
  if (groups.flat().some((group) => !/^[0-9a-f]{1,4}$/i.test(group))) return 0
  const count = groups.flat().length
  return (halves.length === 2 ? count < 8 : count === 8) ? 6 : 0
}

// dns, for the names a page can answer without asking anyone: a dev server resolves localhost before it listens
// (Vite does). Any other name is ENOTFOUND: lookups go through no resolver here.
function createDNS() {
  const loopback = { localhost: [['127.0.0.1', 4], ['::1', 6]], '127.0.0.1': [['127.0.0.1', 4]], '::1': [['::1', 6]] }
  const resolve = (hostname, options = {}) => {
    const family = typeof options === 'number' ? options : options.family ?? 0
    const found = (loopback[String(hostname).toLowerCase()] ?? []).filter(([, one]) => !family || one === family)
      .map(([address, one]) => ({ address, family: one }))
    if (!found.length) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND', hostname, syscall: 'getaddrinfo' })
    return options.all ? found : found[0]
  }
  const promises = { lookup: async (hostname, options) => resolve(hostname, options) }
  return {
    promises,
    lookup(hostname, options, callback) {
      if (typeof options === 'function') [options, callback] = [{}, options]
      queueMicrotask(() => {
        try {
          const answer = resolve(hostname, options)
          options?.all ? callback(null, answer) : callback(null, answer.address, answer.family)
        } catch (error) {
          callback(error)
        }
      })
    },
  }
}

// A built-in with some members here: those are real, any other is a stand-in.
function partial(name, members, touched) {
  const missing = standIn(name, touched)
  return new Proxy(members, { get: (target, key) => (key in target ? target[key] : missing[key]) })
}

// A built-in that isn't here yet: it loads, and any use throws ERR_NOT_AVAILABLE_ON_IPHONE.
function standIn(name, touched) {
  const fail = (member) => {
    touched.add(`${name}.${member}`)
    const error = new Error(`node:${name} ${member} is not available in the iPhone runtime yet`)
    error.code = 'ERR_NOT_AVAILABLE_ON_IPHONE'
    throw error
  }
  const member = (key) =>
    new Proxy(function () {}, {
      apply: () => fail(key),
      construct: () => fail(key),
      // Symbol lookups (instanceof's Symbol.hasInstance, iteration) find nothing, so checks don't count as uses.
      get: (_, inner) => {
        if (inner === Symbol.toPrimitive) return () => `[node:${name}.${key}]`
        return typeof inner === 'symbol' ? undefined : member(`${key}.${inner}`)
      },
    })
  return new Proxy(
    {},
    {
      get: (_, key) => {
        // Checks a loader or bundler makes on any module, which must not look like a use.
        if (key === '__esModule' || key === 'then' || key === 'default' || typeof key === 'symbol') return undefined
        return member(key)
      },
    },
  )
}

// AsyncLocalStorage without the engine's help. Browsers can't carry a store across a native `await`, so a
// store set by `run` stays current until the callback is done, including any promise it returns. After that
// it lingers: it's what getStore() answers when no run is going, because work the callback started (a
// stream React renders into, say) may still be running under it. That is right while one request runs at a
// time, which is why the runtime's http serves requests in turn and calls `reset` as each one starts; runs
// racing within a request may see each other's stores.
// Work a request leaves running after its response outlives that reset when it's in an async `run`: until the
// run settles, the stores of the other storages current as it began stay pinned. A pin answers getStore() when
// no run is going and nothing set since is lingering, so code a later request runs outside its own runs sees it. Next's dev validation runs that way (in its console
// storage's run, after the response finished, while the page's chunks are fetched) and reads its WorkStore.
function createAsyncHooks() {
  let clock = 0 // orders lingering stores and pins
  class AsyncLocalStorage {
    #frames = [] // { store }, oldest first; the last is current
    #lingering = undefined
    #lingeringAt = 0
    #pins = [] // { store, at }, from async runs of other storages still going
    constructor() {
      instances.add(this)
    }
    getStore() {
      if (this.#frames.length) return this.#frames.at(-1).store
      const pin = this.#pins.at(-1)
      return pin && (this.#lingering === undefined || pin.at > this.#lingeringAt) ? pin.store : this.#lingering
    }
    run(store, callback, ...args) {
      const frame = { store }
      const others = [...instances].filter((storage) => storage !== this)
      const current = others.map((storage) => storage.getStore())
      this.#frames.push(frame)
      const drop = () => {
        const index = this.#frames.lastIndexOf(frame)
        if (index >= 0) this.#frames.splice(index, 1)
        if (store !== undefined) this.enterWith(store)
      }
      let result
      try {
        result = callback(...args)
      } catch (error) {
        drop()
        throw error
      }
      if (result && typeof result.then === 'function') {
        const unpins = others.flatMap((storage, index) => (current[index] === undefined ? [] : [storage.#pinStore(current[index])]))
        const settled = () => {
          drop()
          unpins.forEach((unpin) => unpin())
        }
        result.then(settled, settled)
      } else {
        drop()
      }
      return result
    }
    // `store` pinned; answers a function that unpins it.
    #pinStore(store) {
      const pin = { store, at: ++clock }
      this.#pins.push(pin)
      return () => {
        const index = this.#pins.indexOf(pin)
        if (index >= 0) this.#pins.splice(index, 1)
      }
    }
    exit(callback, ...args) {
      return this.run(undefined, callback, ...args)
    }
    enterWith(store) {
      this.#lingering = store
      this.#lingeringAt = ++clock
    }
    disable() {
      this.#frames = []
      this.#lingering = undefined
    }
    // Every store current now, set again around `fn` when it's called later.
    static bind(fn) {
      return AsyncLocalStorage.snapshot().bind(null, fn)
    }
    static snapshot() {
      const stores = [...instances].map((storage) => [storage, storage.getStore()])
      return (fn, ...args) => {
        const runIn = (index) => (index === stores.length ? fn(...args) : stores[index][0].run(stores[index][1], () => runIn(index + 1)))
        return runIn(0)
      }
    }
  }
  const instances = new Set()
  class AsyncResource {
    constructor(type) {
      this.type = type
      this.snapshot = AsyncLocalStorage.snapshot()
    }
    runInAsyncScope(fn, thisArg, ...args) {
      return this.snapshot(() => fn.apply(thisArg, args))
    }
    bind(fn) {
      return (...args) => this.runInAsyncScope(fn, undefined, ...args)
    }
    emitDestroy() {
      return this
    }
    static bind(fn) {
      return new AsyncResource('bound').bind(fn)
    }
  }
  return {
    AsyncLocalStorage,
    AsyncResource,
    // Forgets every store, between requests.
    reset: () => instances.forEach((storage) => storage.disable()),
    createHook: () => ({ enable() { return this }, disable() { return this } }),
    executionAsyncId: () => 1,
    triggerAsyncId: () => 0,
    executionAsyncResource: () => ({}),
  }
}

// Node's bridges between its streams and web streams, which readable-stream leaves to Node's internals.
// toWeb pauses the Node stream while the web stream's queue is full.
function withWebStreams(module) {
  const { Readable, Writable } = module
  Readable.toWeb = (readable) =>
    new ReadableStream({
      start(controller) {
        readable.on('data', (chunk) => {
          controller.enqueue(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
          if (controller.desiredSize <= 0) readable.pause()
        })
        readable.on('end', () => controller.close())
        readable.on('error', (error) => controller.error(error))
      },
      pull() {
        readable.resume()
      },
      cancel(reason) {
        readable.destroy(reason)
      },
    })
  Readable.fromWeb = (webStream, options) => Readable.from(webStream, options)
  Writable.toWeb = (writable) =>
    new WritableStream({
      write: (chunk) => new Promise((resolve, reject) => writable.write(chunk, (error) => (error ? reject(error) : resolve()))),
      close: () => new Promise((resolve) => writable.end(resolve)),
      abort: (reason) => writable.destroy(reason),
    })
  Writable.fromWeb = (webStream) => {
    const writer = webStream.getWriter()
    return new Writable({
      write: (chunk, _, done) => writer.write(chunk).then(() => done(), done),
      final: (done) => writer.close().then(() => done(), done),
      destroy: (error, done) => writer.abort(error).then(() => done(error), done),
    })
  }
  return module
}

// diagnostics_channel: named channels code publishes to and subscribes on (Undici traces through them), and
// tracing channels, which run what they trace and publish around it.
function createDiagnosticsChannel() {
  const channels = new Map()
  class Channel {
    constructor(name) {
      this.name = name
      this.subscribers = new Set()
    }
    get hasSubscribers() {
      return this.subscribers.size > 0
    }
    publish(message) {
      for (const subscriber of this.subscribers) subscriber(message, this.name)
    }
    subscribe(subscriber) {
      this.subscribers.add(subscriber)
    }
    unsubscribe(subscriber) {
      return this.subscribers.delete(subscriber)
    }
    bindStore() {}
    unbindStore() {}
    runStores(message, fn, thisArg, ...args) {
      this.publish(message)
      return fn.apply(thisArg, args)
    }
  }
  const channel = (name) => {
    if (!channels.has(name)) channels.set(name, new Channel(name))
    return channels.get(name)
  }
  const tracingChannel = (name) => {
    const events = Object.fromEntries(['start', 'end', 'asyncStart', 'asyncEnd', 'error'].map((event) => [event, channel(`tracing:${name}:${event}`)]))
    return {
      ...events,
      get hasSubscribers() {
        return Object.values(events).some((one) => one.hasSubscribers)
      },
      subscribe: (handlers) => Object.entries(handlers).forEach(([event, handler]) => events[event]?.subscribe(handler)),
      unsubscribe: (handlers) => Object.entries(handlers).forEach(([event, handler]) => events[event]?.unsubscribe(handler)),
      traceSync(fn, context = {}, thisArg, ...args) {
        events.start.publish(context)
        try {
          return (context.result = fn.apply(thisArg, args))
        } catch (error) {
          context.error = error
          events.error.publish(context)
          throw error
        } finally {
          events.end.publish(context)
        }
      },
      tracePromise(fn, context = {}, thisArg, ...args) {
        events.start.publish(context)
        return Promise.resolve(fn.apply(thisArg, args)).then(
          (result) => {
            context.result = result
            events.asyncEnd.publish(context)
            return result
          },
          (error) => {
            context.error = error
            events.error.publish(context)
            throw error
          },
        )
      },
      traceCallback(fn, position = -1, context = {}, thisArg, ...args) {
        return fn.apply(thisArg, args)
      },
    }
  }
  return {
    channel,
    hasSubscribers: (name) => channels.get(name)?.hasSubscribers ?? false,
    subscribe: (name, subscriber) => channel(name).subscribe(subscriber),
    unsubscribe: (name, subscriber) => channel(name).unsubscribe(subscriber),
    tracingChannel,
    Channel,
  }
}

// homedir() is $HOME when it's set, as in Node, and otherwise / (nothing outside the project can be written).
function createOS(process) {
  return {
    EOL: '\n',
    platform: () => 'darwin',
    type: () => 'Darwin',
    arch: () => 'arm64',
    release: () => '25.0.0',
    hostname: () => 'iphone',
    homedir: () => process.env.HOME || '/',
    // As Node's: TMPDIR, TMP or TEMP, else /tmp (which a project mounted at /project doesn't have: the page's
    // worker gives TMPDIR a folder in the project).
    tmpdir: () => (process.env.TMPDIR || process.env.TMP || process.env.TEMP || '/tmp').replace(/(.)\/$/, '$1'),
    endianness: () => 'LE',
    // One CPU, as availableParallelism says: Node never gives none, and code sizes its work by the count
    // (Contentlayer's forEachParN(os.cpus().length) ran nothing with none, so its documents never generated).
    cpus: () => [{ model: 'RepoGo runtime', speed: 0, times: { user: 0, nice: 0, sys: 0, idle: 0, irq: 0 } }],
    availableParallelism: () => 1,
    totalmem: () => 0,
    freemem: () => 0,
    loadavg: () => [0, 0, 0],
    uptime: () => 0,
    networkInterfaces: () => ({}),
    userInfo: () => ({ username: 'mobile', uid: 501, gid: 501, shell: null, homedir: process.env.HOME || '/' }),
    constants: { signals: SIGNALS, errno: {} },
  }
}

// Darwin's values for fs and the `constants` module.
export const FS_CONSTANTS = {
  F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1,
  O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_APPEND: 8, O_CREAT: 512, O_TRUNC: 1024, O_EXCL: 2048, O_NOCTTY: 131072,
  O_NONBLOCK: 4, O_DIRECTORY: 1048576, O_NOFOLLOW: 256, O_SYNC: 128, O_DSYNC: 4194304, O_SYMLINK: 2097152,
  S_IFMT: 0o170000, S_IFREG: 0o100000, S_IFDIR: 0o040000, S_IFCHR: 0o020000, S_IFBLK: 0o060000,
  S_IFIFO: 0o010000, S_IFLNK: 0o120000, S_IFSOCK: 0o140000,
  S_IRWXU: 0o700, S_IRUSR: 0o400, S_IWUSR: 0o200, S_IXUSR: 0o100, S_IRWXG: 0o70, S_IRGRP: 0o40, S_IWGRP: 0o20,
  S_IXGRP: 0o10, S_IRWXO: 0o7, S_IROTH: 0o4, S_IWOTH: 0o2, S_IXOTH: 0o1,
  UV_FS_COPYFILE_EXCL: 1, COPYFILE_EXCL: 1, UV_FS_COPYFILE_FICLONE: 2, COPYFILE_FICLONE: 2,
  UV_FS_COPYFILE_FICLONE_FORCE: 4, COPYFILE_FICLONE_FORCE: 4, UV_FS_SYMLINK_DIR: 1, UV_FS_SYMLINK_JUNCTION: 2,
}

// No terminal: nothing is a TTY, and no stream has colors.
function createTTY() {
  class ReadStream {
    isRaw = false
    isTTY = true
    setRawMode() {
      return this
    }
  }
  class WriteStream {
    isTTY = true
    columns = 80
    rows = 24
    hasColors() {
      return false
    }
    getColorDepth() {
      return 1
    }
    getWindowSize() {
      return [this.columns, this.rows]
    }
  }
  return { isatty: () => false, ReadStream, WriteStream }
}
