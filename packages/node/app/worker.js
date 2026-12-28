// The runtime in the app's hidden web view (app/host.html): it starts `next dev` (webpack, SWC's WebAssembly build) on
// the site's project and serves each request host.html hands it. The project's files come one of two ways. By
// default they're read from NodeFS routes (`fs.url`, the site's own /__repogo/node/fs by default), the writes kept
// in memory; changes reach Next's watcher through fs.watch (watch.js): polled, and at once when the phone saves one
// (`changed`). Or the start message hands them over (`files`) and they live in memory (files.js), with the packages
// read from NodeFS routes under /node_modules only (`dependencies.url`, the same default); edits through `fs`
// reach the watcher at once, and every change to them is reported (`fs-change`).
// The console goes to the page, which gives it to the app.
// What runs is a `spawn` message's command (`{ name, args }`, `npm run dev`), resolved here against the project's
// package.json with @repogo/runtime's rules (commands.ts): an install of the handed-over files from the lockfile;
// a Node script, as `node` runs it, whose first server answers the site once it listens and whose exit code goes
// back as `exited`; or Next's dev server, started here with the adjustments it needs in this runtime.
import { addToPackageJSON, attachNextWS, cached, commandEnv, confined, createRuntime, disableNativeFS, endWhenIdle, files, install, installGlobals, loopback,
  memory, heldFiles, mountAt, nativeFSPort, nextAtRoot, resolveCommand, runPlan, syncChildren, transportStats, useNativeFS,
  webWorkerThreads } from './runtime.js'
import { installSWCPool } from './swc-pool.js'
import { lifecycle } from './lifecycle.js'
import { opfsStore } from './store.js'
import { bundlesWithRolldown } from './rolldown.js'

// A Node process's globals are ordinary properties; a Web Worker's `self` is read-only, and app code sets it (Nuxt's
// dev server, in vitesse-nuxt), which throws in strict code. As on a thread (thread.js); this file reads globalThis.
Object.defineProperty(globalThis, 'self', { value: globalThis, writable: true, configurable: true, enumerable: true })

// Next notes at every start that it skips its lockfile on WebAssembly bindings: always so here, so it's dropped.
const unsaid = /Skipping creating a lockfile at .* because we're using WASM bindings/
for (const level of ['log', 'info', 'warn', 'error']) {
  console[level] = (...args) => {
    const text = args.map(describe).join(' ')
    if (!unsaid.test(text)) postMessage({ type: 'log', text: `${level}: ${text}` })
  }
}

// An error as V8 prints it: WebKit's stack is the frames alone, so the name and message go first, then the
// causes Next wraps its errors around.
function describe(arg) {
  if (typeof arg === 'string') return arg
  if (!(arg instanceof Error)) {
    try {
      return JSON.stringify(arg)
    } catch {
      return String(arg)
    }
  }
  const head = `${arg.name}: ${arg.message}`
  const stack = arg.stack?.startsWith(head) ? arg.stack : `${head}\n${arg.stack ?? ''}`
  return arg.cause ? `${stack}\nCaused by: ${describe(arg.cause)}` : stack
}

const timing = lifecycle()
let transport = null
let supplied = null // the handed-over files, when there are some
// Handed-over files held by a worker of their own (files-worker.js), which the page makes (host.js) for a cross-origin
// isolated session of a project on Rolldown (Vite 8), or one that asks to share its files: the mount brings a port to
// it (`held`), so this worker, its threads and the session's other processes read and write the same files, and its
// threads can read them while this worker is blocked. Elsewhere they stay here, where reads are cheapest, and a
// Worker runs on this thread.
let filesHeld = false
// The same for a run on NodeFS routes that bundles with Rolldown, in an isolated session: files-worker.js holds the
// writable layer over the routes (memory.js) and makes the threads, so they read what the run writes (SvelteKit's
// generated tsconfig) and start while this worker is blocked. The routes' OPFS store and warm list stay out of it.
// Any other run's Workers run on this thread, as with handed-over files: they see its files, and a server one starts
// is one this thread can reach (Nitro's dev server forwards to its worker's).
let sharedRoutes = null

// The files read from NodeFS routes, which remember what a run fetched for the next run (cached.js `warm`).
// In node_modules, which projects already ignore, so the list never shows in the project's git changes.
let projectFiles = null
const WARM = '/node_modules/.cache/repogo/fetched.json'
// Installed packages' answers kept in OPFS for the next run (store.js), in front of NodeFS's routes.
const STORE = true
// What the loader is about to read, fetched in the background by the store's file worker while the runtime runs
// (store-worker.js `ahead`, cached.js `readAhead`): a first open waits for NodeFS far less.
const READ_AHEAD = true
// SWC's async transforms kept in the store too (swc-pool.js `cache`), so a reopen doesn't run them again.
const SWC_CACHE = true
const store = opfsStore({ log: console.log })
let storeLink = null // the routes the store's stamp is read from
// The loader's rewrites of big sources, kept in the store for the next run (module.js `transforms`): a status 204
// answer for "unchanged", 200 with the code otherwise. Nothing is kept until the store is open.
const transforms = STORE ? {
  get(key) {
    const kept = store.kept(key)
    if (!kept) return undefined
    return kept.status === 204 ? null : new TextDecoder().decode(kept.body)
  },
  set(key, code) {
    store.keep(key, code === null ? { status: 204, body: new Uint8Array(0) } : { status: 200, body: new TextEncoder().encode(code) })
  },
} : null
// The store opening: anything that reads the project waits for it, so the first reads (RepoGo mounts and reads
// before it starts) and the warm batch they send are answered from it, and kept in it.
let storeOpening = null
// The port to host.js's relay of SWC transforms to the app (Runtime Lab's `nodeSWC`), when the app has one; used
// only when the site's environment sets REPOGO_NATIVE_SWC=1 (swc-pool.js `native`).
let nativeSWC = null
let runtime = null
let server = null
let nodeRun = false // a `node` start: its uncaught errors end it, as Node's do
const sockets = new Map() // socket id → the upgraded connection (http.js), for WebSockets the app relays

// `files` (or `held`, a port to the worker holding them), `fs` and `dependencies` as the mount message gives them; none
// reads the site's own NodeFS routes.
let mounted = {}
function transportFor(data) {
  mounted = data
  if (data.held) {
    filesHeld = true
    supplied = heldFiles(data.held)
    return timing.transport(supplied, 'filesystem')
  }
  if (!data.files) {
    const link = loopback(data.fs?.url)
    const routes = timing.transport(link, 'loopback')
    storeLink = STORE ? link : null
    storeOpening = STORE ? store.open(link) : null
    projectFiles = cached(STORE ? timing.transport(store.wrap(routes), 'store') : routes, { warm: WARM })
    return timing.transport(memory(projectFiles, { persist: link.persist, persistBatch: link.persistBatch,
      copies: STORE && SKIP_SAME_COPIES ? diskCopies(link) : null }), 'filesystem')
  }
  const dependencies = data.dependencies ? cached(timing.transport(loopback(data.dependencies.url), 'loopback'), { root: '/node_modules' }) : null
  supplied = files(data.files, { dependencies, onChange: reportChanges })
  return timing.transport(supplied, 'filesystem')
}

// Changes to the handed-over files, the runtime's own included, for the page's `change` event: gathered for 50 ms,
// since a compile writes many at once.
let unreported = []
let reportTimer = null
function reportChanges(changes) {
  unreported.push(...changes)
  reportTimer ??= setTimeout(() => {
    reportTimer = null
    postMessage({ type: 'fs-change', changes: unreported.splice(0) })
  }, 50)
}

// Tells Next's watcher what changed: { count, ms } once it has it.
async function notify() {
  const start = performance.now()
  const count = runtime ? await runtime.require('fs')[Symbol.for('repogo.checkChanges')]() : 0
  // Webpack gathers watcher events for 5 ms before it starts rebuilding; the reload then waits for the build.
  await new Promise((resolve) => setTimeout(resolve, 50))
  return { count, ms: Math.round(performance.now() - start) }
}

// Next's copies to disk wait in a queue (memory.js `deferWrites`) and go as one request: before anything is answered,
// since the app serves the static files they write from disk and the page will ask for them.
const flushWrites = () => transport?.flush?.()

// What this run fetched, saved for the next run's warm batch (cached.js) once responses have stopped for 2 s: the
// save is a synchronous call to the app, and right after a page's response the browser asks for its chunks.
let warmTimer = null
function saveWarmSoon() {
  clearTimeout(warmTimer)
  warmTimer = setTimeout(() => projectFiles?.saveWarm(), 2000)
}

// The loader's side of a transport's read ahead (module.js): whether it's worth looking, and the requests to look up.
function readAheadOf(files) {
  return files.readAhead ? { active: () => files.readsAhead(), send: (groups) => files.readAhead(groups) } : null
}

// Next's big static chunks copied to disk, as the OPFS store remembers them: by path, size and time on disk, a hash of
// the bytes. Next deletes its static output at every start and writes it again, next-app's 12 MB main-app.js the same
// each time: a remembered chunk it deletes is moved into its cache folder instead, and moved back when the same bytes
// are written (memory.js `copies`), one rename for a 12 MB copy. One that isn't written again stays there, out of the
// way, until its path's next move replaces it.
const SKIP_SAME_COPIES = true
const ASIDE = '/.next/dev/cache/repogo-copies/'
function diskCopies(link) {
  const aside = new Map() // path → { size, hash } moved aside this run
  // The paths with a copy remembered, from the store's keys once: only those are looked at on disk when deleted.
  let remembered = null
  const isRemembered = (path) => (remembered ??= new Set(store.keysWith('disk-copy ').map((key) => key.slice('disk-copy '.length).replace(/ \S+ \S+$/, '')))).has(path)
  const stat = (path) => {
    try {
      const response = link.send('stat', path)
      return response.status === 200 ? JSON.parse(new TextDecoder().decode(response.body)) : null
    } catch {
      return null
    }
  }
  const key = (path, { size, mtimeMs }) => `disk-copy ${path} ${size} ${mtimeMs}`
  const asideOf = (path) => ASIDE + path.replace(/^\/+/, '').replaceAll('/', '__')
  return {
    aside(path) {
      if (!path.includes('/.next/dev/static/') || !isRemembered(path)) return null
      const now = stat(path)
      if (!now || (now.mode & 0o170000) !== 0o100000 || now.size < DISK_COPY_MIN) return null
      const kept = store.kept(key(path, now))
      if (!kept) return null
      aside.set(path, { size: now.size, hash: new TextDecoder().decode(kept.body) })
      return asideOf(path)
    },
    back(path, bytes) {
      const moved = aside.get(path)
      if (!moved) return null
      aside.delete(path)
      return moved.size === bytes.length && moved.hash === hashBytes(bytes) ? asideOf(path) : null
    },
    done(path, bytes) {
      if (bytes.length < DISK_COPY_MIN || !path.includes('/.next/dev/static/')) return
      const now = stat(path)
      if (now?.size === bytes.length) store.keep(key(path, now), { status: 200, body: new TextEncoder().encode(hashBytes(bytes)) })
    },
  }
}
// Smaller chunks cost less to copy than the stat that would spare it.
const DISK_COPY_MIN = 256 << 10

// Two 32-bit hashes of the bytes, word by word: enough, with the length, to tell a changed chunk from the same one.
function hashBytes(bytes) {
  let a = 0x811c9dc5
  let b = 0x01000193
  const words = bytes.byteOffset % 4 === 0 ? new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length >> 2) : null
  const whole = words ? words.length * 4 : 0
  if (words) {
    for (let i = 0; i < words.length; i++) {
      const word = words[i]
      a = Math.imul(a ^ word, 0x9e3779b1)
      b = Math.imul(b ^ word, 0x85ebca77) ^ (b >>> 15)
    }
  }
  for (let i = whole; i < bytes.length; i++) {
    a = Math.imul(a ^ bytes[i], 0x9e3779b1)
    b = Math.imul(b ^ bytes[i], 0x85ebca77) ^ (b >>> 15)
  }
  return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`
}

// Next 16.3 reads a project's TypeScript settings by running `tsc --showConfig` (experimental.useTypeScriptCli, on by
// default), and a child process runs on this thread: on an iPhone 14 Pro's first open that was 3.1 s of TypeScript's
// 6 MB compiler loading while Next waited. So the same command starts with Next, on a thread of its own (process.js),
// and the real spawn takes its output, unless this runtime has since written anything it looked at (then it runs here
// as before). Only for a run on NodeFS routes, which the child reads too. The thread has no OPFS store: it relies on
// import-verdicts.js to skip Sucrase's parse of TypeScript (without it, a 14 Pro restart's start went 1.1 → 3.3 s
// waiting for the thread).
const CHILDREN_AHEAD = true
function nextChildrenAhead(directory, env) {
  // Only ever a shortcut: anything going wrong here leaves the command to run as before.
  try {
    return startChildrenAhead(directory, env)
  } catch (error) {
    console.log(`lifecycle ${JSON.stringify({ phase: 'child-ahead', used: false, why: `not started: ${error?.message ?? error}` })}`)
    return null
  }
}
function startChildrenAhead(directory, env) {
  if (!projectFiles || typeof Worker === 'undefined') return null
  const base = directory === '/' ? '' : directory
  const tsconfig = `${base}/tsconfig.json`
  const json = (path) => {
    try {
      const response = transport.send('read', path)
      return response.status === 200 ? JSON.parse(new TextDecoder().decode(response.body)) : null
    } catch {
      return null
    }
  }
  if (transport.send('stat', tsconfig).status !== 200) return null
  // Where Next finds TypeScript (resolveFrom the project), and its bin as Next picks it: TypeScript 7's ES module bin
  // is run another way, so it's left alone.
  const folder = [`${base}/node_modules/typescript`, '/node_modules/typescript'].find((one) => json(`${one}/package.json`))
  const manifest = folder && json(`${folder}/package.json`)
  const bin = typeof manifest?.bin === 'string' ? manifest.bin : manifest?.bin?.tsc
  if (!bin || manifest.type === 'module') return null
  const argv = [`${folder}/${bin.replace(/^\.\//, '')}`, '--showConfig', '--project', tsconfig, '--pretty', 'false']
  const started = performance.now()
  const thread = new Worker(new URL('./process.js', import.meta.url), { type: 'module' })
  const result = new Promise((resolve) => {
    thread.onmessage = ({ data }) => data?.type === 'exit' && resolve(data)
    thread.onerror = () => resolve(null)
    setTimeout(() => resolve(null), 60_000)
  }).finally(() => thread.terminate())
  const nativeFS = nativeFSPort()
  thread.postMessage({ type: 'process', fs: mounted.fs, nativeFS, cwd: directory, env: { ...env, NODE_ENV: 'development' }, argv },
    nativeFS ? [nativeFS] : [])
  let taken = false
  return {
    take(args, cwd) {
      if (taken || cwd !== directory || args.length !== argv.length || args.some((arg, at) => arg !== argv[at])) return null
      taken = true
      const asked = performance.now()
      return result.then((done) => {
        const report = (used, why) => console.log(`lifecycle ${JSON.stringify({ phase: 'child-ahead', command: 'tsc --showConfig', used, why,
          childMS: done?.ms ?? null, readyAfterMS: Math.round(asked - started), waitedMS: Math.round(performance.now() - asked) })}`)
        if (!done || done.error) return report(false, 'failed'), null
        // What this runtime wrote since it started, against what the child looked at: a file it read, or a folder it
        // listed that gained or lost an entry. Next's own output in .next is let through: the include globs of Next's
        // tsconfig list it, so the output's `files` may predate it, and Next reads only compilerOptions.
        const written = runtime?.require('fs')[Symbol.for('repogo.fsWrites')]?.(0)
        if (!written) return report(false, 'writes unknown'), null
        const looked = new Set(done.looked)
        const parent = (path) => path.slice(0, path.lastIndexOf('/')) || '/'
        const output = `${base}/.next`
        for (const [, path, to] of written.writes) {
          for (const one of [path, to]) {
            if (!one || one === output || one.startsWith(`${output}/`)) continue
            if (looked.has(`path ${one}`) || looked.has(`readdir ${parent(one)}`)) return report(false, `wrote ${one}`), null
          }
        }
        report(true)
        return done
      })
    },
  }
}

// Pull-driven response bodies: one read in flight, at most 64 KB per bridge message.
const responses = new Map()

onmessage = async ({ data }) => {
  // The port to host.js's relay of NodeFS calls (loopback.js), the page's first message when the app answers them.
  if (data.type === 'native-fs') return useNativeFS(data.port)
  if (data.type === 'native-swc') return (nativeSWC = nativeSWCCalls(data.port))
  if (data.type === 'installed') return pageInstalls.get(data.id)?.(data)
  if (data.type === 'terminal-command') return terminalCommand(data)
  // The project's files, before anything runs: { files, fs, dependencies }. Without a mount, `spawn` reads the
  // site's own NodeFS routes, as the app's sites do.
  if (data.type === 'mount') {
    try {
      transport = transportFor(data)
      await storeOpening
      postMessage({ type: 'reply', id: data.id })
    } catch (error) {
      postMessage({ type: 'reply', id: data.id, error: error.message })
    }
  }
  if (data.type === 'fs') {
    try {
      postMessage({ type: 'reply', id: data.id, ...(await fsCall(data)) })
    } catch (error) {
      postMessage({ type: 'reply', id: data.id, error: error.message, code: error.code })
    }
  }
  // A command, resolved against the project's package.json: an install answers once it's done; a server once its
  // command is resolved, and says it listens with `started`.
  if (data.type === 'spawn') {
    try {
      // The page's relay of NodeFS calls (loopback.js), on unless the site's environment sets REPOGO_FS_RELAY=0: two
      // earlier builds' next-app cold starts were ~1 s slower with it in Lab, cause unknown
      // (performance/findings/message-handler-transport.md).
      if (data.env?.REPOGO_FS_RELAY === '0') disableNativeFS()
      if (!transport) transport = transportFor({})
      await storeOpening
      data.run = await planFor(data.command, data.directory || '/')
    } catch (error) {
      return postMessage({ type: 'reply', id: data.id, error: error.message, code: error.code })
    }
    const command = [data.command.name, ...data.command.args].join(' ')
    if (data.run.kind === 'install') {
      try {
        const code = await installFor(data.run, data.directory || '/', {
          stdout: (text) => console.log(text.replace(/\n$/, '')), stderr: (text) => console.warn(text.replace(/\n$/, '')) })
        postMessage({ type: 'reply', id: data.id, kind: 'install', code })
      } catch (error) {
        console.error(`${command}: ${error.message}`)
        postMessage({ type: 'reply', id: data.id, kind: 'install', code: 1 })
      }
      return
    }
    if (data.run.note) console.warn(data.run.note)
    // A project on Rolldown runs its WebAssembly in real threads, on files a worker of their own holds: on routes, the
    // layer moves there now (nothing has been written yet: a session on routes refuses writes until a run).
    data.realThreads = data.run.kind === 'node' && globalThis.crossOriginIsolated && bundlesWithRolldown(await manifestIn(data.directory || '/'))
    if (data.realThreads && !supplied) {
      try {
        await shareRoutes()
      } catch (error) {
        return postMessage({ type: 'reply', id: data.id, error: error.message })
      }
    }
    console.log(`Running ${command}: ${data.run.kind === 'node' ? `node ${data.run.script}` : 'next dev'}`)
    postMessage({ type: 'reply', id: data.id, kind: data.run.kind })
    if (data.run.kind === 'node') runNode(data)
    else startNext(data)
  }
  // The page is about to end this worker: the store lets go of its file first, so the next page can open it.
  if (data.type === 'stop') {
    flushWrites()
    await store.close()
    postMessage({ type: 'reply', id: data.id })
  }
  // A WebSocket for the server (Vite's HMR), relayed by the app: the upgrade's request, then its bytes either way.
  if (data.type === 'socket-open') {
    const connection = server && runtime.http.upgrade(server, data.request, {
      send: (bytes) => postMessage({ type: 'socket-data', socket: data.socket, bytes }),
      closed: () => sockets.delete(data.socket) && postMessage({ type: 'socket-closed', socket: data.socket }),
    })
    if (connection) sockets.set(data.socket, connection)
    postMessage({ type: 'reply', id: data.id, opened: Boolean(connection) })
  }
  if (data.type === 'socket-data') sockets.get(data.socket)?.receive(data.bytes)
  if (data.type === 'socket-close') sockets.get(data.socket)?.close()
  if (data.type === 'changed') {
    postMessage({ type: 'changed', id: data.id, ...(await notify()) })
  }
  if (data.type === 'stream-cancel') {
    const state = responses.get(data.stream)
    responses.delete(data.stream)
    state?.abort.abort()
    await state?.reader?.cancel().catch(() => {})
    postMessage({ type: 'reply', id: data.id })
    return
  }
  if (data.type === 'stream-read') {
    const state = responses.get(data.stream)
    try {
      if (!state?.reader) throw new Error('Response stream is closed')
      if (state.reading) throw new Error('A response read is already in progress')
      state.reading = true
      let value = state.remaining
      if (!value?.length) {
        const read = await state.reader.read()
        if (read.done) {
          responses.delete(data.stream)
          timing.emit('response', { request: data.stream, status: state.status, bytes: state.bytes,
            ...state.timing, deliveryMS: Math.round(performance.now() - state.started), encodeMS: Math.round(state.encodeMS) })
          if (state.route) { timing.filesystem('request-filesystem'); timing.emit('fs-transport', transportStats()); saveWarmSoon(); if (storeLink) timing.emit('fs-store-use', store.report()) }
          flushWrites()
          postMessage({ type: 'reply', id: data.id, done: true })
          return
        }
        value = read.value
      }
      const bytes = new Uint8Array(value.subarray(0, 64 << 10))
      state.bytes += bytes.length
      state.remaining = value.subarray(bytes.length)
      state.reading = false
      flushWrites()
      // How long the chunks' base64 took, summed over the response (encodeMS in its `response` line).
      const encodingStart = performance.now()
      const encoded = data.binary ? bytes : base64(bytes)
      state.encodeMS += performance.now() - encodingStart
      postMessage({ type: 'reply', id: data.id, done: false, body: encoded }, data.binary ? [bytes.buffer] : [])
    } catch (error) {
      responses.delete(data.stream)
      state?.abort.abort()
      postMessage({ type: 'reply', id: data.id, error: String(error?.message ?? error) })
    }
    return
  }
  if (data.type === 'request') {
    try {
      // Bodies are base64 for the app, which passes strings through evaluateJavaScript; bytes for a page (`binary`).
      // Accept-Encoding stays: Next gzips in JavaScript here, but on the phone the body then crosses to the app as
      // base64, and the uncompressed one costs more (a 2.8 MB chunk became 12.2 MB, its answer 0.2 s slower).
      const { method, url, headers, body } = data.request
      const bytes = body == null ? null : typeof body === 'string' ? fromBase64(body) : body
      if (data.stream) {
        const state = { abort: new AbortController(), bytes: 0, encodeMS: 0, started: performance.now(), route: !url.startsWith('/_next/') }
        responses.set(data.id, state)
        try {
          const response = await runtime.http.dispatchStream(server, { method, url, headers, body: bytes }, { signal: state.abort.signal })
          if (state.abort.signal.aborted) { await response.body.cancel(); throw new Error('Request cancelled') }
          state.reader = response.body.getReader()
          state.status = response.status
          state.timing = response.timing
          timing.emit('response-headers', { request: data.id, status: response.status, ...response.timing })
          const pairs = Object.entries(response.headers).flatMap(([name, value]) => [value].flat().map((one) => [name, String(one)]))
          flushWrites()
          postMessage({ type: 'response', id: data.id, response: { status: response.status, statusText: response.statusText, headers: pairs, stream: data.id } })
        } catch (error) {
          responses.delete(data.id)
          postMessage({ type: 'response', id: data.id, response: { error: String(error?.message ?? error) } })
        }
        return
      }
      const response = await runtime.http.dispatch(server, { method, url, headers, body: bytes })
      const encodingStart = performance.now()
      const encoded = data.binary ? response.body : base64(response.body)
      timing.emit('response', { request: data.id, kind: url.startsWith('/_next/static/') ? 'asset' : 'route',
        status: response.status, bytes: response.body.length, ...response.timing, encodeMS: Math.round(performance.now() - encodingStart) })
      if (!url.startsWith('/_next/')) { timing.filesystem('request-filesystem'); timing.emit('fs-transport', transportStats()); saveWarmSoon(); if (storeLink) timing.emit('fs-store-use', store.report()) }
      const pairs = Object.entries(response.headers).flatMap(([name, value]) => [value].flat().map((one) => [name, String(one)]))
      flushWrites()
      postMessage({ type: 'response', id: data.id, response: { status: response.status, statusText: response.statusText, headers: pairs, body: encoded } })
    } catch (error) {
      postMessage({ type: 'response', id: data.id, response: { status: 500, statusText: 'Internal Server Error',
        headers: [['content-type', 'text/plain; charset=utf-8']], body: (data.binary ? (bytes) => bytes : base64)(new TextEncoder().encode(String(error?.stack ?? error))) } })
    }
  }
}

// Next's dev server, with the adjustments it needs in this runtime; `started` once it listens.
async function startNext(data) {
  const start = performance.now()
  timing.checkpoint('start-message-received')
  try {
    const directory = data.directory || '/'
    console.log(`Starting Next.js in ${directory}${supplied ? ' from the files handed over' : ''}`)
    // Nothing beside Next's server reads the disk it writes to: its copies there can wait for the next answer.
    transport.deferWrites?.(true)
    await storeOpening
    const childrenAhead = CHILDREN_AHEAD ? nextChildrenAhead(directory, data.env) : null
    runtime = createRuntime({ send: transport.send, sendAsync: transport.sendAsync, changes: transport.changes, cwd: directory, transforms,
      readAhead: READ_AHEAD ? readAheadOf(transport) : null, childrenAhead, commands: packageManagers(''),
      // The project's variables first, then its command's (`cross-env INIT_CWD=$PWD next dev`): Next's own settings
      // win, and its .env files don't override them.
      env: { ...data.env, ...commandEnv(data.run, directory), NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1',
        __NEXT_NODE_NATIVE_TS_LOADER_ENABLED: 'true' } })
    installGlobals(runtime, { fetchToken: data.fetchToken })
    timing.checkpoint('runtime-created')
    installSWCPool(runtime, { log: console.log, cache: SWC_CACHE ? transforms : null, rewrite: nextAtRoot,
      native: data.env?.REPOGO_NATIVE_SWC === '1' ? nativeSWC : null })
    timing.checkpoint('compiler-setup')
    const next = runtime.require('next')
    timing.checkpoint('next-module-loaded')
    const config = await runtime.require('next/dist/server/config').default('phase-development-server', directory)
    timing.checkpoint('config-loaded')
    // Our reload socket does not relay Next's React debug stream. Keep that data in the Flight response
    // so hydration cannot wait forever for debug references that only the real HMR server would deliver.
    if (config.experimental && 'reactDebugChannel' in config.experimental) {
      config.experimental.reactDebugChannel = false
      console.log('React debug channel disabled: development data stays in the page response')
    }
    // Webpack's filesystem cache lands in this session's memory and ends with it, so writing it only slows
    // the first compile (about 1 s on next-app). The memory cache still keeps rebuilds incremental.
    const projectWebpack = config.webpack
    // EXPERIMENT (REPOGO_SOURCE_MAPS=off|cheap): Next's eval-source-map plugin removed, or webpack's own without columns.
    const sourceMaps = data.env?.REPOGO_SOURCE_MAPS
    config.webpack = (webpackConfig, options) => {
      const adjusted = projectWebpack ? projectWebpack(webpackConfig, options) : webpackConfig
      adjusted.cache = { type: 'memory' }
      if (sourceMaps === 'off' || sourceMaps === 'cheap' || (sourceMaps === 'client-off' && !options.isServer)) {
        const template = adjusted.output?.devtoolModuleFilenameTemplate
        adjusted.plugins = (adjusted.plugins ?? []).filter((plugin) => plugin?.constructor?.name !== 'EvalSourceMapDevToolPlugin')
        if (sourceMaps === 'cheap') adjusted.plugins.push(new options.webpack.EvalSourceMapDevToolPlugin({ columns: false, module: true, moduleFilenameTemplate: template }))
      }
      return adjusted
    }
    const app = next({ dev: true, webpack: true, dir: directory, quiet: false, conf: config })
    timing.checkpoint('next-created')
    await app.prepare()
    timing.checkpoint('next-prepared')
    timing.filesystem('startup-filesystem')
    if (storeLink) timing.emit('fs-store-use', store.report())
    const port = data.run?.port ?? 3000
    server = runtime.require('http').createServer(app.getRequestHandler()).listen(port)
    // Next's HMR socket (/_next/hmr), which a desktop page reaches through session.js. Next attaches its own
    // upgrade handler through the first request's `socket.server`, which the runtime's sockets don't have, and
    // its handler ends any socket it doesn't own, so only HMR's go to it: the project's (next-ws) stay theirs.
    // Next refuses HMR from an Origin other than localhost or its allowedDevOrigins, so a site served from a real
    // host (the demo at next-app.runtime.jhak.im) never got its rebuilds, and every edit reloaded the page. The socket
    // comes from the page's own origin (session.js, over a same-origin channel), so one whose Origin is its Host goes
    // without the header, which Next takes as same-site.
    server.on('upgrade', (req, socket, head) => {
      if (!new URL(req.url, 'http://localhost').pathname.endsWith('/_next/hmr')) return
      try {
        if (new URL(req.headers.origin).host === req.headers.host) delete req.headers.origin
      } catch {}
      app.upgradeHandler(req, socket, head)
    })
    // A route's WebSockets, for a project with next-ws, whose patch the install doesn't run.
    try {
      await attachNextWS(runtime, app, server, { directory, log: console.log })
    } catch (error) {
      console.error(`next-ws couldn't attach: ${error.message}`)
    }
    postMessage({ type: 'started', seconds: (performance.now() - start) / 1000, port })
  } catch (error) {
    postMessage({ type: 'started', error: `${error.code ?? 'Error'}: ${error.message}\n${error.stack ?? ''}` })
  }
}

// `fs` calls on the mounted files, as host.js's repogoFS takes them: `{ value }`, or a failure with Node's `code`.
// Reads work on either kind of files; edits only on handed-over ones, since NodeFS's change on disk (EROFS).
async function fsCall({ op, path, options = {} }) {
  if (!transport) throw Object.assign(new Error('Nothing is mounted'), { code: 'ENOENT' })
  await storeOpening
  // The root itself may be listed or stat'd (session.fs.readdir('') is the whole project), not read or written.
  const target = path.replace(/^\/+$/, '') === '' && (op === 'readdir' || op === 'stat') ? '/' : confined(path)
  const ask = async (name, at = target, extra) => {
    const response = await transport.sendAsync(name, at, extra)
    if (response.status === 200) return response
    const { code } = JSON.parse(new TextDecoder().decode(response.body))
    throw Object.assign(new Error(`${code}: ${op} ${path}`), { code })
  }
  const json = (response) => JSON.parse(new TextDecoder().decode(response.body))
  const kindOf = (mode) => ((mode & 0o170000) === 0o040000 ? 'directory' : 'file')
  if (op === 'readFile') return { value: (await ask('read')).body }
  if (op === 'stat') {
    const { mode, size, mtimeMs } = json(await ask('stat'))
    return { value: { kind: kindOf(mode), size, modified: mtimeMs } }
  }
  if (op === 'readdir') {
    const entries = []
    const walk = async (folder) => {
      for (const { name, type } of json(await ask('readdir', folder))) {
        const at = folder === '/' ? `/${name}` : `${folder}/${name}`
        const kind = type === 'directory' ? 'directory' : 'file'
        entries.push({ name, path: at.slice(1), kind })
        if (options.recursive && kind === 'directory' && name !== 'node_modules' && name !== '.next') await walk(at)
      }
    }
    await walk(target)
    return { value: entries }
  }
  if (!supplied) throw Object.assign(new Error(`This session reads its files from NodeFS: change ${path} on disk, then call changed()`), { code: 'EROFS' })
  if (op === 'writeFile') supplied.write(target, options.contents)
  else if (op === 'mkdir') supplied.mkdir(target)
  else if (op === 'rename') supplied.rename(target, options.to)
  else if (op === 'rm') {
    await ask('lstat')
    supplied.remove(target, { recursive: options.recursive === true })
  } else throw Object.assign(new Error(`No fs call named ${op}`), { code: 'ENOSYS' })
  return { value: await notify() }
}

// A package manager a child process runs (`npm install --save-dev typescript @types/react`, as Next does when a project
// has a tsconfig.json without TypeScript), as runtime.js's `commands` takes it, for a runtime whose project is at
// `root` ('/project' for a node run, '' for Next's). A script or a package's command is a `node` run; an install
// adds what it names to package.json, then installs: here, on files handed over, or by the app on disk (the page's
// `nodeInstall`, NodePackages.swift), after which this session looks at the disk again.
function packageManagers(root) {
  return async (name, args, { cwd, stdout, stderr }) => {
    const directory = (root && cwd.startsWith(root) ? cwd.slice(root.length) : cwd) || '/'
    const plan = await planFor({ name, args }, directory)
    if (plan.kind === 'node') {
      if (plan.eval !== undefined) return { node: [plan.print ? '-p' : '-e', plan.eval, ...plan.args] }
      return { node: [plan.script.startsWith('/') ? `${root}${plan.script}` : `${cwd}/${plan.script}`, ...plan.args] }
    }
    if (plan.kind !== 'install') throw new Error(`${[name, ...args].join(' ')} starts a dev server, which runs as the session's own`)
    return { code: await installFor(plan, directory, { stdout, stderr }) }
  }
}

// An install command's plan in `directory`: what it adds goes into package.json first; then the packages install here,
// on files handed over, or by the app on disk (the page's `nodeInstall`), after which this session looks again.
async function installFor(plan, directory, { stdout, stderr }) {
  const say = (text) => stdout(`${text}\n`)
  const path = `${directory.replace(/\/$/, '')}/package.json`
  let packageJSON = null
  if (plan.add) {
    const response = await transport.sendAsync('read', path)
    if (response.status !== 200) throw new Error(`There is no ${path} to add ${plan.add.packages.map((one) => one.name).join(', ')} to`)
    packageJSON = await addToPackageJSON(new TextDecoder().decode(response.body), plan.add)
    say(`Adding ${plan.add.packages.map((one) => one.name).join(', ')} to ${plan.add.dev ? 'devDependencies' : 'dependencies'}`)
  }
  if (supplied) {
    if (packageJSON !== null) supplied.write(path, packageJSON)
    const cache = await globalThis.caches?.open('repogo-packages').catch(() => null)
    return install({ project: supplied, cache, log: say, warn: (text) => stderr(`${text}\n`) })
  }
  const id = nextPageInstall++
  const answer = await new Promise((resolve) => {
    pageInstalls.set(id, resolve)
    postMessage({ type: 'install', id, directory, packageJSON })
  })
  pageInstalls.delete(id)
  if (answer.error) stderr(`${answer.error}\n`)
  await notify()
  return answer.code ?? 1
}
const pageInstalls = new Map() // id → the page's answer to an install it was asked for

// A terminal's command in a session whose files are on NodeFS (host.js runForTerminal), where a terminal can't start
// a process of its own yet: a package manager's install runs here, as packageManagers runs one for a child process.
// Its output goes back as `terminal-command-output` ({ id, stream, text }), its end as `terminal-command-exit`.
async function terminalCommand({ id, name, args, directory }) {
  const say = (stream) => (text) => postMessage({ type: 'terminal-command-output', id, stream, text })
  let code = 1
  try {
    if (!transport) transport = transportFor({})
    await storeOpening
    const ran = await packageManagers('')(name, args, { cwd: directory || '/', stdout: say('stdout'), stderr: say('stderr') })
    if (ran.node) throw new Error("runs as a process of its own, which a terminal on this device can't start yet")
    code = ran.code
  } catch (error) {
    say('stderr')(`${name}: ${error.message}\n`)
  }
  postMessage({ type: 'terminal-command-exit', id, code })
}
let nextPageInstall = 0

// What `command` runs in `directory`, from its package.json; installed packages' commands come from the
// project's /node_modules.
async function planFor(command, directory) {
  const packageJSON = (path) => manifestIn(directory, path)
  const manifest = await packageJSON('/package.json')
  return runPlan(resolveCommand(command.name, command.args, manifest?.scripts), manifest, packageJSON)
}

// A package.json, `/package.json` being `directory`'s own; undefined when there is none.
async function manifestIn(directory, path = '/package.json') {
  const response = await transport.sendAsync('read', path === '/package.json' ? `${directory.replace(/\/$/, '')}/package.json` : path)
  if (response.status !== 200) return undefined
  return JSON.parse(new TextDecoder().decode(response.body))
}

// Moves the session's writable layer over its routes into files-worker.js (sharedRoutes), which makes its threads too.
async function shareRoutes() {
  const holder = new Worker(new URL('./files-worker.js', import.meta.url), { type: 'module', name: 'files' })
  const channel = new MessageChannel()
  const ready = new Promise((resolve, reject) => holder.addEventListener('message', ({ data: message }) => {
    if (message.type === 'ready') message.error ? reject(new Error(message.error)) : resolve()
  }))
  const nativeFS = nativeFSPort()
  holder.postMessage({ type: 'routes', fs: mounted.fs, port: channel.port2, nativeFS }, [channel.port2, nativeFS].filter(Boolean))
  await ready
  sharedRoutes = heldFiles(channel.port1)
  projectFiles = null
  storeLink = null
  transport = timing.transport(sharedRoutes, 'filesystem')
}

// `node <script> ...args` as the session's process: the first server it starts listening answers the site. The
// project is at /project for it (mount.js), as a project is in a folder on a computer. With `exitWhenIdle` (a process
// beside the session's own, host.js's repogoExec), it also ends when it runs out of work, as Node's does: nothing
// pending (timers, file calls, fetches) and no server listening, for 3 s.
function runNode(data) {
  nodeRun = true
  exitedCode = null
  const start = performance.now()
  const directory = `/project${data.directory && data.directory !== '/' ? data.directory : ''}`
  const { script, args = [] } = data.run
  const path = script.startsWith('/') ? `/project${script}` : `${directory}/${script}`
  let ran = null
  try {
    const project = mountAt(transport)
    // `transforms` as Next's start has them: without, a dev command's big rewrites (TypeScript's 9 MB, which SvelteKit
    // loads) are made again on every start, 6 s of an iPhone 14 Pro's.
    runtime = createRuntime({ send: project.send, sendAsync: project.sendAsync, changes: project.changes, cwd: directory, transforms,
      readAhead: READ_AHEAD ? readAheadOf(project) : null,
      // Vite answers only Hosts it allows (localhost by default); the session's origin is the one its pages use.
      // os.tmpdir() is a folder in the project: the file system has nothing outside it (Nuxt makes its folders there).
      // Astro's telemetry is off, as Next's turns itself off: both keep their settings in the home folder, outside it.
      env: { NODE_ENV: 'development', PORT: '3000', __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS: globalThis.location.hostname,
        // The preview already opens the page. Vite's --open would spawn an OS browser.
        ...(path.endsWith('/node_modules/vite/bin/vite.js') && { BROWSER: 'none' }),
        ASTRO_TELEMETRY_DISABLED: '1', TMPDIR: TEMPORARY, HOME: HOME_FOLDER, ...(data.realThreads && { NAPI_RS_ASYNC_WORK_POOL_SIZE: ROLLDOWN_POOL }), ...data.env,
        ...commandEnv(data.run, directory) },
      // `node -e <code> a b` has a, b as its arguments, with no script.
      argv: data.run.eval === undefined ? [path, ...args] : args,
      // worker_threads Workers are real threads (app/thread.js) for a project on Rolldown in a cross-origin isolated
      // session, as its WebAssembly threads need: files-worker.js holds the files (handed over, or the layer over
      // NodeFS routes) and makes them. Any other run's Workers run on this thread (null: sameThreadWorkers), held files
      // or not: a server one starts must be one this thread can reach (Nitro's dev server forwards to its worker's).
      threads: !data.realThreads || (!filesHeld && !sharedRoutes) ? null : webWorkerThreads({ fs: mounted.fs,
        held: filesHeld ? supplied : sharedRoutes, fetchToken: data.fetchToken,
        log: (text) => postMessage({ type: 'log', text }) }),
      // A child it waits for, blocked (spawnSync), when a worker of their own holds the files: that worker starts it.
      children: filesHeld || sharedRoutes ? syncChildren(filesHeld ? supplied : sharedRoutes, { fetchToken: data.fetchToken }) : null,
      commands: packageManagers('/project'), idle: data.exitWhenIdle === true })
    installGlobals(runtime, { fetchToken: data.fetchToken })
    if (runtime.liveness) globalThis.fetch = runtime.liveness.counting(globalThis.fetch)
    // Only this run's: a process run before it can still call process.exit from a timer it left (Claude Code's
    // shutdown has one), and that mustn't end this one.
    ran = runtime
    runtime.process[Symbol.for('repogo.onExit')] = (code) => runtime === ran && exited(code)
    runtime.fs.mkdirSync(runtime.process.env.TMPDIR, { recursive: true })
    if (runtime.process.env.HOME === HOME_FOLDER) runtime.fs.mkdirSync(HOME_FOLDER, { recursive: true })
    const { Server } = runtime.http.module
    const listen = Server.prototype.listen
    Server.prototype.listen = function (...listenArgs) {
      const result = listen.apply(this, listenArgs)
      if (!server) {
        server = this
        postMessage({ type: 'started', seconds: (performance.now() - start) / 1000, port: this.address().port })
      }
      return result
    }
    timing.checkpoint('runtime-created')
    if (data.run.eval !== undefined) runtime.evaluate(data.run.eval, { print: data.run.print })
    else runtime.require(path)
  } catch (error) {
    if (error?.constructor?.name === 'ProcessExit') return exited(error.code)
    // As Node takes a throw from the main module: 'uncaughtException' listeners first, and the process runs on.
    if (!ran || !caughtByListeners(ran, error)) {
      console.error(`${error.code ?? 'Error'}: ${error.message}\n${error.stack ?? ''}`)
      return exited(ran ? ran.process[Symbol.for('repogo.finish')](1) : 1)
    }
  }
  if (ran.liveness) endWhenIdle(ran.process, ran.liveness).then((code) => runtime === ran && exited(code))
}

// Whether `ran`'s 'uncaughtException' listeners took `error` (a listener's process.exit ends it there).
function caughtByListeners(ran, error) {
  try {
    return ran.process[Symbol.for('repogo.uncaught')](error, 'uncaughtException')
  } catch (thrown) {
    if (thrown?.constructor?.name !== 'ProcessExit') throw thrown
    exited(thrown.code)
    return true
  }
}

const TEMPORARY = '/project/node_modules/.cache/repogo/tmp'
// The home folder, which tools write their settings and certificates in (vite-plugin-mkcert's ~/.vite-plugin-mkcert):
// a folder in the project too, as nothing outside it can be written.
const HOME_FOLDER = '/project/node_modules/.cache/repogo/home'
// Rolldown's async work threads (napi-rs's pool, 4 unless the environment says), each a thread with its own copy of
// its 11 MB module: two keep a web process's memory down on an iPhone. A project's own variable still wins.
const ROLLDOWN_POOL = '2'

// The process ended: a script's process.exit, or an error nothing caught. Said once: process.exit reports itself,
// then its throw may reach the error handler too.
let exitedCode = null
function exited(code) {
  if (exitedCode !== null) return
  exitedCode = code
  postMessage({ type: 'exited', code })
  if (!server) postMessage({ type: 'started', error: `The process exited with ${code} before it listened` })
}
for (const event of ['error', 'unhandledrejection']) {
  addEventListener(event, (caught) => {
    const error = caught.error ?? caught.reason
    // Node prints an uncaught error or rejection and exits with 1; left alone here, a script that failed in a
    // promise nobody awaited (Vite 8's import of its CLI) would hang with nothing said.
    if (error?.constructor?.name !== 'ProcessExit' && runtime) {
      // Next's dev server also installs process listeners. A handled background
      // error must not reach host.js's worker.onerror and reject every asset in flight.
      if (nodeRun) caught.preventDefault()
      // As Node takes them: a rejection goes to 'unhandledRejection' listeners, then, with none, is an uncaught
      // error; 'uncaughtException' listeners take one, and the process runs on.
      const process = runtime.process
      try {
        if (event === 'unhandledrejection' && process.emit('unhandledRejection', error, caught.promise)) return caught.preventDefault()
        if (process[Symbol.for('repogo.uncaught')](error, event === 'unhandledrejection' ? 'unhandledRejection' : 'uncaughtException')) return caught.preventDefault()
      } catch (thrown) {
        if (thrown?.constructor?.name === 'ProcessExit') return exited(thrown.code)
        throw thrown
      }
      if (!nodeRun) return
      console.error(`Uncaught ${describe(error)}`)
      // 'exit' goes out as Node's does after an uncaught error, with 1.
      return exited(runtime.process[Symbol.for('repogo.finish')](1))
    }
    if (error?.constructor?.name !== 'ProcessExit' || !runtime) return
    caught.preventDefault()
    // A child process's exit ends that child.
    const onExit = error.process?.[Symbol.for('repogo.onExit')]
    if (error.process && error.process !== runtime.process) return onExit?.(error.code)
    exited(error.code)
  })
}

// Base64 both ways through the engine's own Uint8Array.prototype.toBase64 and Uint8Array.fromBase64 where it has them
// (Chromium 140, Safari 18.2): the loops below cost ~1 ms per 64 KB chunk (benchmarks/LOG.md, bridge-base64), the engine's
// 3 µs. Elsewhere, the loops.
const nativeBase64 = typeof Uint8Array.prototype.toBase64 === 'function'
const nativeFromBase64 = typeof Uint8Array.fromBase64 === 'function'
function base64(bytes) {
  if (nativeBase64) return bytes.toBase64()
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}
function fromBase64(text) {
  if (nativeFromBase64) {
    try {
      return Uint8Array.fromBase64(text)
    } catch {
      // Stricter than atob about padding and stray characters: those go the old way, which reads what atob reads.
    }
  }
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
}

// Each transform to the app's SWC through host.js's port: { id, source, options } out, { id, json } or { id, error }
// back, with the app's compile time as `ms`, and each hop's wall-clock stamp: `sent` and `back` here, `pageIn` and
// `pageOut` in host.js, `swiftIn`, `start`, `end` and `swiftOut` in the app (swc-pool.js reports the stages).
function nativeSWCCalls(port) {
  const calls = new Map()
  let next = 0
  const at = () => performance.timeOrigin + performance.now()
  port.onmessage = ({ data }) => {
    const call = calls.get(data.id)
    calls.delete(data.id)
    call?.resolve({ ...data, sent: call.sent, back: at() })
  }
  return (source, options) => new Promise((resolve) => {
    const id = next++
    calls.set(id, { resolve, sent: at() })
    port.postMessage({ id, source, options })
  })
}
