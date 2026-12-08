// The Node runtime for a site's worker: fs over a transport, process, the built-ins and CommonJS require.
// Module code gets the runtime's process, Buffer and Node's timers through its wrapper; `installGlobals` also
// puts them on the worker's global scope, for code that reaches them as `globalThis.process`, and gives
// engines without it V8's stack trace API (stack.js).
import { Buffer } from './buffer.js'
import { BUILTIN_NAMES, createBuiltins } from './builtins.js'
import { clearImmediate, clearNodeInterval, clearNodeTimeout, NODE_TIMERS, setImmediate, setNodeInterval, setNodeTimeout } from './timers.js'
import { createFS } from './fs.js'
import { createHTTP } from './http.js'
import { createModules, ENGINE_FUNCTION } from './module.js'
export { nextAtRoot } from './module.js'
import { createSubstitutes } from './natives.js'
import { counted, countWebAssembly, pageBusy } from './page-work.js'
import { createProcess, FINISH } from './process.js'
import { createConsole } from './console.js'
import { installStackTraceAPI } from './stack.js'
import { isOtherSite, outbound } from './outbound.js'

export { cached } from './cached.js'
export { confined, files } from './files.js'
export { addToPackageJSON, install } from './install.js'
export { mountAt } from './mount.js'
export { memory } from './memory.js'
export { disableNativeFS, loopback, nativeFSPort, transportStats, useNativeFS } from './loopback.js'
import { holdWhileListening, sameThreadWorkers } from './worker-threads.js'
export { webWorkerThreads } from './worker-threads.js'
export { heldFiles, portFiles, serveFiles } from './port-files.js'
export { syncChildOutput, syncChildren } from './sync-children.js'
export { attachNextWS } from './next-ws.js'

// `stdout` and `stderr` take what the process writes (the console by default); `argv` follows the script's path;
// `ipc`, for a forked child, sends to the parent. `conditions` and `execArgv` are a child's from its node flags;
// `http`, a parent's, so a server the child starts is the session's to serve.
// `threads` and `thread` are worker_threads' (worker-threads.js): how a Worker starts a real thread, and this
// runtime's place when it runs in one.
// `transforms` keeps what the loader's source rewrites made, across runs: { get(key), set(key, code) } (module.js).
// `readAhead` is the transport's (cached.js), when it fetches ahead: { active(), send(groups) } (module.js readAhead).
// `childrenAhead` answers a `node` child process from a run of it made ahead (worker.js, app/process.js).
// `idle` counts what keeps the process alive, as a child's is counted (liveness below): the runtime's `liveness` then
// says when it has run out of work (`idle()`), and counts more (`counting(fn)`, the page's fetch, say).
// `children` runs a child process its parent waits for, blocked (sync-children.js), where the session can.
// `commands(name, args, { cwd, env, stdout, stderr })` runs a package manager a child process names (`npm install -D
// typescript`): it resolves with { code } once done, or { node: argv } for a script or package command to run as `node`.
export function createRuntime({ send, sendAsync, changes, cwd = '/', env = {}, argv = [], stdout, stderr, ipc, conditions = [],
  execArgv = [], http: parentHTTP = null, timers = NODE_TIMERS, threads = null, thread = null, transforms = null, ownGlobal = false,
  idle = false, readAhead = null, childrenAhead = null, children = null, stdin = null, commands = null }) {
  // stdout and stderr go to the console as it is now, not as code later makes it: Node writes them to their file
  // descriptors, so a library that sends console.log to process.stdout (consola's wrapConsole, in Nuxt's CLI) would
  // otherwise send each line around that circle forever.
  const { log, error } = console
  const process = createProcess({ cwd, env, argv, execArgv, stdout: stdout ?? ((text) => log(text.replace(/\n$/, ''))),
    stderr: stderr ?? ((text) => error(text.replace(/\n$/, ''))), send: ipc, stdin })
  const http = parentHTTP ?? createHTTP({ beforeRequest: () => builtins.resetAsyncStores() })
  const alive = idle ? liveness(http) : null
  if (alive) timers = alive.timers
  // A forked child's channel to its parent keeps it alive while it listens for messages, until it disconnects.
  if (alive && ipc) {
    const channel = holdWhileListening(process, ['message', 'disconnect'], alive.hold)
    const { disconnect } = process
    process.disconnect = () => (channel.close(), disconnect())
    process.channel = { ref: channel.ref, unref: channel.unref }
  }
  const fs = createFS({ send, sendAsync: alive ? alive.counting(sendAsync) : sendAsync, changes, cwd: () => process.cwd(), hold: alive?.hold })
  // The transport's read ahead, for the loader (module.js): what a module's requests will read, fetched while it runs.
  if (readAhead) Object.defineProperty(fs, Symbol.for('repogo.readAhead'), { value: readAhead })
  let modules = null
  // `node [flags] <script> ...args` from child_process: the script in a runtime of its own, on the same files and
  // servers. Answers the child's process once the script has run (a forked child's keeps listening for messages).
  const runNode = (argv, options) => {
    const { runtime: child, run } = nodeProcess(argv, { send, sendAsync, changes, cwd: options.cwd, env: options.env,
      stdout: options.stdout, stderr: options.stderr, ipc: options.ipc, conditions, http, threads, transforms, ownGlobal: true,
      readAhead, children, commands })
    run()
    child.process[Symbol.for('repogo.idle')] = child.ended()
    // Ended from outside (kill()): it stops looking for idle, which a listening channel would hold off for ever.
    child.process[Symbol.for('repogo.stop')] = () => child.liveness?.stop()
    return child.process
  }
  // A child that its parent waits for, blocked (spawnSync), when this session can run one: `children.run(argv, options)`.
  runNode.sync = children ? (argv, options) => children.run(argv, options) : null
  // Child processes started ahead on threads of their own (worker.js): { take(argv, cwd) → Promise or null }.
  runNode.ahead = childrenAhead
  runNode.command = commands
  // Without real threads, a Worker runs on this thread, in a runtime of its own on the same files and servers.
  const workers = threads ?? sameThreadWorkers((options, place) => createRuntime({ send, sendAsync, changes,
    cwd: options.cwd, env: options.env, argv: [options.filename, ...options.argv], execArgv: options.execArgv, conditions,
    http, timers, transforms, thread: place, readAhead, idle: true }))
  const builtins = createBuiltins({ fs, process, http, runNode, threads: workers, thread, hold: alive?.hold, timers,
    modules: { moduleBuiltin: () => modules.moduleBuiltin() } })
  pageGlobals ??= new Set(Reflect.ownKeys(globalThis))
  // A child process has its own global, and its own console, which writes to its own stdout and stderr.
  const ownConsole = ownGlobal ? createConsole(process, () => builtins.get('util')) : null
  // Its global's timers are the ones module code has, as Node's are (globalThis.setTimeout === setTimeout), so a timer
  // set through the global keeps the process alive too.
  const global = ownGlobal ? processGlobal({ process, Buffer, console: ownConsole, ...(alive ? timers : {}) }) : globalThis
  modules = createModules({ fs, builtins, conditions, transforms, substitutes: createSubstitutes({ fs, realThreads: threads !== null }), globals: { process, Buffer, global,
    ...(ownGlobal ? { globalThis: global, console: ownConsole } : {}), setImmediate, clearImmediate, ...timers } })
  return {
    fs,
    process,
    builtins,
    modules,
    // The servers code has started, by port, and `dispatch(server, request)` to serve one request.
    http,
    // `require` from the folder `process.cwd()` names, as a script there would have it.
    require: modules.createRequire(`${cwd === '/' ? '' : cwd}/`),
    createRequire: modules.createRequire,
    liveness: alive,
    // Once the process has run out of work and ended, with its code (endWhenIdle); a runtime made with `idle` only.
    ended: () => endWhenIdle(process, alive),
    // Code as Node's [eval] runs it (node -e, an eval Worker): evaluateScript below.
    evaluate(body, options) {
      return evaluateScript(this, body, options)
    },
  }
}

// A child process's `global` (and `globalThis`): Node gives each process its own, and code tells a parent from its
// child by what it set there. Next 13's render workers call `global._nextDeleteCache` when they have one, which only
// Next's parent process sets; sharing the page's global, they called the parent's, which messaged them again, until
// the page ran out of memory. A child sees the page's own globals (`pageGlobals`, from before app code ran) and what
// it set itself, not what other runtimes added. Its writes still go to the page's global, so its bare names
// (`typeof AsyncLocalStorage`) find them. The browser's own functions are called on the page's global, as they must
// be (fetch, setTimeout).
let pageGlobals = null
function processGlobal(own) {
  // Its own process, Buffer and console aren't enumerable, as on Node's global (Node's tests check what's enumerable).
  for (const key of Object.keys(own)) Object.defineProperty(own, key, { enumerable: false })
  const written = new Set()
  const visible = (key) => written.has(key) || !pageGlobals || pageGlobals.has(key)
  const natives = new WeakMap() // a page function → what the child gets: bound to the page's global if it's native
  const page = (key) => {
    const value = globalThis[key]
    if (typeof value !== 'function') return value
    if (!natives.has(value)) {
      const native = !Object.hasOwn(value, 'prototype') && /\[native code\]\s*\}$/.test(Function.prototype.toString.call(value))
      natives.set(value, native ? Object.defineProperties(value.bind(globalThis), { name: { value: value.name }, length: { value: value.length } }) : value)
    }
    return natives.get(value)
  }
  const scope = new Proxy(own, {
    get: (target, key) => (key === 'global' || key === 'globalThis' ? scope
      : Object.hasOwn(target, key) ? target[key] : visible(key) ? page(key) : undefined),
    has: (target, key) => Object.hasOwn(target, key) || (visible(key) && key in globalThis),
    set: (target, key, value) => {
      if (Object.hasOwn(target, key)) target[key] = value
      else {
        globalThis[key] = value
        written.add(key)
      }
      return true
    },
    // Defined properties stay the child's: the page's global can't take every descriptor a child may give.
    defineProperty: (target, key, descriptor) => {
      written.add(key)
      return Reflect.defineProperty(target, key, descriptor)
    },
    deleteProperty: (target, key) => (Object.hasOwn(target, key) ? delete target[key] : !visible(key) || delete globalThis[key]),
    getOwnPropertyDescriptor: (target, key) => {
      if (Object.hasOwn(target, key)) return Reflect.getOwnPropertyDescriptor(target, key)
      const descriptor = visible(key) ? Reflect.getOwnPropertyDescriptor(globalThis, key) : undefined
      return descriptor && { ...descriptor, configurable: true }
    },
    ownKeys: (target) => [...new Set([...Reflect.ownKeys(globalThis).filter(visible), ...Reflect.ownKeys(target)])],
  })
  return scope
}

// What keeps a child runtime's process alive, as Node's event loop would: each piece of pending work holds a token
// (`hold()`) until it's done: its timers, child processes, async file operations under way, and servers it started
// listening; and any other promise its owner counts (`counting(fn)` wraps an async function). A token's unref() lets
// the process end without it, as Node's handles do. Work on the page no token counts (a WebAssembly compile, an esbuild
// call, a fetch: page-work.js) holds every process while it's under way. `idle()` resolves once nothing has held it for
// IDLE_QUIET_MS; a child that runs a dev server lives on, one that only ran a script ends. The quiet was 3 s while
// WebAssembly and esbuild went uncounted: at 300 ms they ended React Router's relaunched Vite while it started.
const IDLE_QUIET_MS = 300
const IDLE_LOOK_MS = 100
function liveness(http) {
  let held = 0
  let stopped = false
  countWebAssembly()
  const before = new Set(http.servers.values())
  const busy = () => Boolean(held || pageBusy() || [...http.servers.values()].some((server) => !before.has(server) && server.listening && !server._unref))
  // A token: held from now until release(), while referenced. Each call is safe to repeat.
  const hold = () => {
    let referenced = true
    let released = false
    held++
    return {
      ref() { if (!referenced && !released) { referenced = true; held++ } },
      unref() { if (referenced && !released) { referenced = false; held-- } },
      release() { if (!released) { released = true; if (referenced) held-- } },
      hasRef: () => referenced && !released,
    }
  }
  // A timer's handle, its ref() and unref() on its token too.
  const track = (handle) => {
    const token = hold()
    const { ref, unref } = handle
    handle.unref = () => (token.unref(), unref.call(handle))
    handle.ref = () => (token.ref(), ref.call(handle))
    handle.hasRef = token.hasRef
    tokens.set(handle, token)
    return handle
  }
  const tokens = new WeakMap()
  return {
    timers: {
      setTimeout(callback, delay, ...args) {
        const handle = setNodeTimeout((...given) => { tokens.get(handle).release(); callback(...given) }, delay, ...args)
        return track(handle)
      },
      clearTimeout(handle) {
        tokens.get(handle)?.release()
        clearNodeTimeout(handle)
      },
      setInterval(callback, delay, ...args) {
        return track(setNodeInterval(callback, delay, ...args))
      },
      clearInterval(handle) {
        tokens.get(handle)?.release()
        clearNodeInterval(handle)
      },
    },
    hold,
    counting: (fn) => async (...args) => {
      const token = hold()
      try {
        return await fn(...args)
      } finally {
        token.release()
      }
    },
    idle: () => new Promise((resolve) => {
      let quiet = 0
      const look = () => {
        if (stopped) return
        quiet = busy() ? 0 : quiet + 1
        if (quiet * IDLE_LOOK_MS >= IDLE_QUIET_MS) resolve()
        else setTimeout(look, IDLE_LOOK_MS)
      }
      setTimeout(look, IDLE_LOOK_MS)
    }),
    busy,
    // A process ended from outside (a terminated Worker): it stops looking, and never ends on its own.
    stop: () => (stopped = true),
  }
}

// `node [flags] <script> ...args` (or `-e`/`-p <code> ...args`) as a process of its own: its runtime, made with
// `options` (createRuntime's), counting what keeps it alive, and `run()`, which starts it. Ends with `runtime.ended()`.
export function nodeProcess(argv, { cwd = '/', conditions = [], ...options }) {
  const { flags, added, preload, script, args, evaluate, print } = nodeArguments(argv)
  // `node -e <code> a b` has a, b as its arguments after node's path, with no script.
  const runtime = createRuntime({ ...options, cwd, argv: evaluate === undefined ? [script, ...args] : args,
    conditions: [...conditions, ...added], execArgv: flags, idle: true })
  const run = () => {
    const fromCwd = runtime.createRequire(`${cwd === '/' ? '' : cwd}/`)
    for (const specifier of preload) fromCwd(specifier)
    return evaluate !== undefined ? runtime.evaluate(evaluate, { print })
      : runtime.require(script.startsWith('/') ? script : `${cwd === '/' ? '' : cwd}/${script}`)
  }
  return { runtime, run }
}

// Node's own flags before the script: `--conditions` (`-C`) adds resolution conditions; `--require` (`-r`) and
// `--import` load modules first; `--loader` isn't run here, so it's refused; the rest change nothing the runtime
// does, and are kept as execArgv only. A value Node refuses is refused here too (`exitCode` 9, as Node's): Node's test
// of --unhandled-rejections=foobar spawns itself, and taken, would do so without end.
const UNHANDLED_REJECTIONS = new Set(['strict', 'warn', 'none', 'throw', 'warn-with-error-code'])
function nodeArguments(argv) {
  const flags = []
  const added = []
  const preload = []
  let index = 0
  let evaluate
  let print = false
  for (; index < argv.length && argv[index].startsWith('-'); index++) {
    const flag = argv[index]
    const [name, inline] = flag.includes('=') ? [flag.slice(0, flag.indexOf('=')), flag.slice(flag.indexOf('=') + 1)] : [flag, undefined]
    if (['--loader', '--experimental-loader'].includes(name)) {
      throw Object.assign(new Error(`node ${name} isn't supported by the runtime`), { code: 'ERR_NOT_AVAILABLE_ON_IPHONE' })
    }
    // -e/--eval and -p/--print (-pe too) take the code; what follows is the arguments.
    if (['-e', '--eval', '-p', '--print', '-pe', '-ep'].includes(name)) {
      print ||= name !== '-e' && name !== '--eval'
      evaluate = inline ?? argv[++index] ?? ''
      return { flags, added, preload, script: undefined, args: argv.slice(index + 1), evaluate, print }
    }
    flags.push(flag)
    // Flags that take a value, given after them or with `=`.
    const value = () => {
      if (inline !== undefined) return inline
      flags.push(argv[++index])
      return argv[index]
    }
    if (name === '--conditions' || name === '-C') added.push(value())
    // Modules to load before the script, as Node does (tsx starts its child with its loaders so).
    if (name === '--require' || name === '-r' || name === '--import') preload.push(value())
    if (name === '--unhandled-rejections' && !UNHANDLED_REJECTIONS.has(value())) {
      throw Object.assign(new Error(`invalid value for ${name}`), { code: 'ERR_BAD_OPTION', exitCode: 9 })
    }
  }
  return { flags, added, preload, script: argv[index], args: argv.slice(index + 1), evaluate, print }
}

// `node -e <code>` (and -p, which prints what it comes to) and an eval Worker: Node's [eval], CommonJS in the working folder, where every
// built-in is a global that loads when it's first named (`url.parse`, as in Node's REPL). Names the code defines, and
// real globals (process, console), come first. -p prints its completion value as console.log would.
const EVAL_SCOPE = Symbol.for('repogo.evalScope')
const EVAL_RESULT = Symbol.for('repogo.evalResult')
const EVAL_LAZY = new Set(BUILTIN_NAMES.filter((name) => !name.includes('/')))
const EVAL_OWN = new Set(['module', 'exports', 'require', '__filename', '__dirname'])
// `name` is Node's for the code: [eval] for -e and -p, [worker eval] for an eval Worker's.
function evaluateScript(runtime, body, { print = false, name = '[eval]' } = {}) {
  const cwd = runtime.process.cwd()
  const filename = `${cwd === '/' ? '' : cwd}/${name}`
  const Module = runtime.modules.moduleBuiltin()
  const module = new Module(filename, null)
  module.filename = filename
  module[EVAL_SCOPE] = new Proxy({}, {
    has: (_, key) => typeof key === 'string' && EVAL_LAZY.has(key) && !EVAL_OWN.has(key) && !(key in globalThis),
    get: (_, key) => (typeof key === 'string' ? module.require(key) : undefined),
  })
  // A sloppy-mode `with` over the built-ins, and a direct eval in it, for the code's completion value.
  module._compile(`with (module[Symbol.for('repogo.evalScope')]) { module[Symbol.for('repogo.evalResult')] = eval(${JSON.stringify(body)}) }`, filename)
  if (print) {
    const result = module[EVAL_RESULT]
    runtime.process.stdout.write(`${typeof result === 'string' ? result : module.require('util').inspect(result)}\n`)
  }
}

// `new Function(…, body)` whose body has import(): the engine's import() can't resolve a package name, so a short
// body's import() calls go to this runtime's (module.js importFrom), from the working folder. Packages write it to
// keep a native dynamic import in CommonJS builds; long generated bodies are left as they are.
function installFunctionImports(runtime) {
  const engine = globalThis.Function
  if (engine[ENGINE_FUNCTION]) return
  const make = (args) => functionWithImports(args, () => runtime.modules.importFrom(runtime.process.cwd()), engine)
  globalThis.Function = new Proxy(engine, {
    construct: (target, args, newTarget) => make(args) ?? Reflect.construct(target, args, newTarget),
    apply: (target, self, args) => make(args) ?? Reflect.apply(target, self, args),
    get: (target, key) => (key === ENGINE_FUNCTION ? target : Reflect.get(target, key)),
  })
}

// The function `new Function(...args)` makes when its body has import(), with those calls going to `importer()`'s
// import; null for any other body, which the engine makes as it is.
export function functionWithImports(args, importer, engine = Function) {
  const body = String(args.at(-1) ?? '')
  if (body.length > 2000 || !/\bimport\s*\(/.test(body)) return null
  const parameters = args.slice(0, -1).map(String).join(', ')
  const rewritten = body.replace(/\bimport\s*\(/g, '__repogoImport(')
  return engine('__repogoImport', `return function (${parameters}) {${rewritten}\n}`)(importer())
}

// `fetchToken`, from the app, sends requests to other sites through it (outbound.js); without one they go
// through WebKit, under CORS.
// WebKit's ReadableStream can't be read with `for await` yet, and Node's can: Next reads its rendered pages that
// way (streamToString). The standard's iterator, over a reader: `return` (a loop left early) cancels the stream
// unless `preventCancel`, as the standard says.
export function installStreamIteration(prototype = globalThis.ReadableStream?.prototype) {
  if (!prototype || prototype[Symbol.asyncIterator]) return
  function values({ preventCancel = false } = {}) {
    const reader = this.getReader()
    return {
      async next() {
        const result = await reader.read()
        if (result.done) reader.releaseLock()
        return result
      },
      async return(value) {
        const cancelled = preventCancel ? undefined : reader.cancel(value)
        reader.releaseLock()
        await cancelled
        return { done: true, value }
      },
      [Symbol.asyncIterator]() {
        return this
      },
    }
  }
  for (const name of ['values', Symbol.asyncIterator]) {
    Object.defineProperty(prototype, name, { value: values, writable: true, configurable: true })
  }
}

// Node's Request and Response (undici's) take any async iterable as a body, and Next hands its route handlers a
// Request whose body is the IncomingMessage itself. WebKit's and Chrome's take only what the standard lists and make
// anything else text: a POST's JSON arrived as "[object Object]". An iterable body becomes a ReadableStream here.
export function installIterableBodies(scope = globalThis) {
  const iterable = (body) => body !== null && typeof body === 'object' && typeof body[Symbol.asyncIterator] === 'function'
    && !(body instanceof ReadableStream)
  const stream = (body) => {
    const iterator = body[Symbol.asyncIterator]()
    return new ReadableStream({
      async pull(controller) {
        const { done, value } = await iterator.next()
        if (done) return controller.close()
        controller.enqueue(typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength))
      },
      cancel: (reason) => iterator.return?.(reason),
    })
  }
  // A Proxy, not a subclass: what fetch and Response.json make stays `instanceof Response`, and a class that extends
  // one (NextRequest) still does.
  const fix = {
    Request: ([input, init]) => [input, init && iterable(init.body) ? { ...init, body: stream(init.body), duplex: 'half' } : init],
    Response: ([body, init]) => [iterable(body) ? stream(body) : body, init],
  }
  for (const name of ['Request', 'Response']) {
    const Native = scope[name]
    if (!Native || Native[Symbol.for('repogo.iterableBodies')]) continue
    scope[name] = new Proxy(Native, {
      construct: (target, args, newTarget) => Reflect.construct(target, fix[name](args), newTarget),
      get: (target, key, receiver) => key === Symbol.for('repogo.iterableBodies') ? true : Reflect.get(target, key, receiver),
    })
  }
}

export function installGlobals(runtime, { fetchToken } = {}) {
  installStackTraceAPI()
  installFunctionImports(runtime)
  installStreamIteration()
  installIterableBodies()
  // Node's fetch fails a request it couldn't make with TypeError('fetch failed'), the cause inside; WebKit's
  // says 'Load failed'. Code shows the message (the Next sample does), so it reads as Node's.
  const fetch = globalThis.fetch
  const throughApp = fetchToken ? outbound(fetch, fetchToken) : null
  // Counted until its response (page-work.js), as Node's socket holds its process.
  const answer = async (input, init) => {
    try {
      return throughApp && isOtherSite(input) ? await throughApp(input, init) : await fetch(input, init)
    } catch (error) {
      if (error instanceof TypeError) throw new TypeError('fetch failed', { cause: error })
      throw error
    }
  }
  globalThis.fetch = (input, init) => counted(answer(input, init))
  Object.assign(globalThis, {
    global: globalThis,
    setImmediate,
    clearImmediate,
  })
  // The page's console is the process's, with Node's Console class on it as Node's has (Gatsby's reporter makes one).
  if (typeof console.Console !== 'function') {
    Object.defineProperty(console, 'Console', { value: runtime.builtins.get('console').Console, writable: true, configurable: true })
  }
  // Not enumerable, as Node's aren't: code that copies or checks the global's keys (Node's test/common, at exit)
  // doesn't find them.
  for (const [name, value] of [['process', runtime.process], ['Buffer', Buffer]]) {
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true, enumerable: false })
  }
  // Node has no WorkerGlobalScope, and code that finds one takes itself for a browser's worker, whatever process
  // says: Shiki 0.14 (Nextra's highlighter) then fetches its WebAssembly and grammars from the page's URL instead of
  // reading node_modules. The runtime's own code doesn't use it; `self` stays, which threads' WebAssembly uses.
  delete globalThis.WorkerGlobalScope
  // These are the page's own globals now, which a child process sees too.
  pageGlobals = new Set(Reflect.ownKeys(globalThis))
}

// A process that ran out of work ends as Node's does: 'beforeExit' first, and if a listener started more work, it
// runs on until it's idle again; then 'exit' (process[FINISH]). Resolves with the code it ends with. `alive` is the
// process's liveness; a process.exit meanwhile ends it there (its own onExit has said so).
export async function endWhenIdle(process, alive) {
  for (;;) {
    await alive.idle()
    if (process._exiting) return process.exitCode ?? 0
    if (process.listenerCount('beforeExit') === 0) break
    try {
      process.emit('beforeExit', Number(process.exitCode ?? 0) | 0)
    } catch (error) {
      if (error?.constructor?.name === 'ProcessExit') return error.code
      process.stderr.write(`${error?.stack ?? error}\n`)
      return process[FINISH](1)
    }
    // A listener's own promise jobs run before this looks.
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (!alive.busy()) break
  }
  return process[FINISH]()
}
