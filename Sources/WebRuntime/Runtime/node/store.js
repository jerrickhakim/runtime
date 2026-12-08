// Keeps NodeFS's answers about installed packages in the origin private file system, so the next run reads them
// there instead of asking Swift. A file worker (store-worker.js) owns one OPFS file through a SyncAccessHandle; this
// thread reads from it synchronously, waiting on a SharedArrayBuffer with Atomics.wait, and hands it what Swift
// answered with postMessage, so writing never blocks the runtime. It needs a cross-origin isolated page and a
// persistent data store (an ephemeral one has no OPFS); without either it's off, and every call goes to Swift.
// What's kept: `tree`, `list`, `pack`, `pack-folder` and `read` of the packages in node_modules, when Swift answered
// 200; not tools' folders there (`.cache`, Vite's `.vite`) or node_modules' own listing, which change as a site runs.
// The file, one per origin (a site), starts with a stamp (the root's lockfiles, and the install as `stat` sees it:
// RepoGo's install record, rewritten only when Swift installs, or else node_modules itself): a run whose stamp
// differs starts the file again. A package changed in place, without either moving, isn't noticed.

import { openStoreFile } from './store-file.js'

// Off: a file worker owns the file and this thread waits on it for each read (SharedArrayBuffer + Atomics). On: this
// thread owns the file itself (store-file.js) and reads it directly, with no round trip: 6-10x faster for a 4 KB read,
// slower for a 1 MB one on WebKit and the iPhone (TIMELINE.md, "opfs-direct"). Writes then run on this thread too, when
// it's idle. Off: on large-next-app and next-app it read the store 10-30 ms faster but didn't make a restart faster, made
// a first start (the store filling) 1-2 s slower (benchmarks/LOG.md).
const DIRECT_STORE = false

const STORED = new Set(['tree', 'list', 'pack', 'pack-folder', 'read'])
const LOCKFILES = ['bun.lock', 'bun.lockb', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock']
// The most one answer from the file worker carries; a bigger one comes in parts.
const CHUNK = 8 << 20
// The most a site's store holds: large-next-app's packages take about 180 MB. Past it, the rest is asked of Swift.
const LIMIT = 256 << 20
// How long a read of something fetched ahead waits for it: as long as NodeFS might take to answer it.
const AHEAD_WAIT_MS = 60_000

// Tools' folders in node_modules (`.cache`, Vite's `.vite`, `.repogo-install.json`) change as a site runs, unlike the
// packages beside them; pnpm's packages, in `.pnpm`, don't.
const toolPath = /\/node_modules\/\.(?!pnpm\/)/
export const isStored = (op, path) => STORED.has(op) && path.includes('/node_modules/') && !toolPath.test(path)
// What Swift writes once an install finishes (NodeInstallRecord), and only then.
const INSTALL_RECORD = '/node_modules/.repogo-install.json'

// `transport` with `backend` in front of it: { has(key), get(key) → response or null, put(key, response) }.
export function storeLayer(transport, backend, stats = newStats()) {
  const keyOf = (op, path) => `${op} ${path}`
  function stored(op, path) {
    if (!backend.ready() || !isStored(op, path) || !backend.has(keyOf(op, path))) return null
    const start = performance.now()
    const response = backend.get(keyOf(op, path))
    if (!response) return null
    stats.hits++
    stats.hitBytes += response.body.length
    stats.hitMS += performance.now() - start
    return response
  }
  function keep(op, path, response) {
    if (!backend.ready() || !isStored(op, path) || response.status !== 200) return
    stats.puts++
    stats.putBytes += response.body.length
    backend.put(keyOf(op, path), response)
  }
  return { ...transport,
    // Whether the store answers it, in well under a millisecond: then it needn't be fetched ahead (cached.js). One
    // being fetched ahead counts: asking for it waits for that fetch.
    cheap: (op, path) => backend.ready() && isStored(op, path) && backend.has(keyOf(op, path)),
    // Whether anything the store keeps had to be asked of NodeFS while it was open: a first open, or new packages.
    // Only then is fetching ahead worth looking for (cached.js readsAhead).
    missed: () => stats.misses > 0,
    // Fetches `requests` ([op, path], likeliest first) in the background, into the store, when it can keep them; how
    // many it sent, or null with the store closed.
    ...(backend.ahead && { ahead(requests) {
      if (!backend.ready()) return null
      const sent = requests.filter(([op, path]) => isStored(op, path) && !backend.has(keyOf(op, path)))
      backend.ahead(sent.map(([op, path, options]) => [keyOf(op, path), op, path, options]))
      return sent.length
    } }),
    send(op, path) {
      const found = stored(op, path)
      if (found) return found
      if (backend.ready() && isStored(op, path)) stats.misses++
      const response = transport.send(op, path)
      keep(op, path, response)
      return response
    },
    async sendAsync(op, path) {
      const found = stored(op, path)
      if (found) return found
      if (backend.ready() && isStored(op, path)) stats.misses++
      const response = await transport.sendAsync(op, path)
      keep(op, path, response)
      return response
    },
    ...(transport.batch && { batch(requests) {
      const answers = requests.map(([op, path]) => stored(op, path))
      const missing = requests.filter((_, index) => !answers[index])
      if (missing.length) {
        const responses = transport.batch(missing)
        if (!responses) return null
        let next = 0
        requests.forEach(([op, path], index) => {
          if (answers[index]) return
          answers[index] = responses[next++]
          keep(op, path, answers[index])
        })
      }
      return answers
    } }),
  }
}

function newStats() {
  return { hits: 0, hitBytes: 0, hitMS: 0, puts: 0, putBytes: 0, misses: 0 }
}

// The OPFS store for the site's project, one per origin, up to `limit` bytes: `wrap(transport)` puts it in front
// of a transport, `open(link)` opens it (once, however often it's called, before the runtime reads anything it could
// answer), `close()` lets go of its file.
export function opfsStore({ log = console.log, createWorker = defaultWorker, limit = LIMIT, direct = DIRECT_STORE } = {}) {
  if (direct) return directStore({ log, limit })
  const stats = newStats()
  let worker = null
  let control = null // [state: 0 asked, 1 answered; status (0 missing); total length; this part's length]
  let data = null
  let keys = null
  let broken = false
  let opening = null
  // Keys the file worker is fetching ahead (`ahead`): readable now, a read waiting for the fetch.
  const awaited = new Set()
  let routes = null
  const backend = {
    ready: () => Boolean(keys) && !broken,
    has: (key) => keys.has(key) || awaited.has(key),
    get(key) {
      const parts = []
      let total = 0
      let offset = 0
      // A fetch ahead may be a big one still on its way.
      const wait = awaited.delete(key) ? AHEAD_WAIT_MS : 5000
      do {
        Atomics.store(control, 0, 0)
        worker.postMessage({ type: 'get', key, offset })
        if (Atomics.wait(control, 0, 0, wait) === 'timed-out') {
          broken = true
          log('fs-store: the file worker stopped answering; reads go to NodeFS')
          return null
        }
        const status = control[1]
        if (!status) return null
        total = control[2]
        parts.push(data.slice(0, control[3]))
        offset += control[3]
        if (offset >= total) {
          const body = parts.length === 1 ? parts[0] : concat(parts, total)
          return { status, body }
        }
      } while (true)
    },
    // Readable once the file worker says it's written, so a read never waits behind the writes queued before it.
    put(key, response) {
      const body = response.body.slice()
      worker.postMessage({ type: 'put', key, status: response.status, body }, [body.buffer])
    },
    // [key, op, path, options] for the file worker to fetch from the routes the stamp came from. A pack's
    // `whenPackable` waits for its package's tree and is fetched only when the tree shows it within those limits.
    ahead(requests) {
      if (!routes || !requests.length) return
      for (const [key] of requests) awaited.add(key)
      worker.postMessage({ type: 'ahead', requests: requests.map(([key, op, path, options]) => [key, `${routes}${op}?path=${encodeURIComponent(path)}`,
        options?.whenPackable && { ...options.whenPackable, tree: `tree ${path}`, folder: path }]) })
    },
  }
  // The stamp, then the file worker with the file open; off, and logged, when anything is missing.
  async function openWith(link) {
    const start = performance.now()
    if (typeof SharedArrayBuffer === 'undefined' || !globalThis.crossOriginIsolated || typeof Worker === 'undefined' || !navigator.storage?.getDirectory) {
      broken = true
      return log(`lifecycle ${JSON.stringify({ phase: 'fs-store', open: false, reason: 'needs a cross-origin isolated page with OPFS' })}`)
    }
    const stamp = await stampOf(link)
    routes = link.routes ?? null
    const shared = new SharedArrayBuffer(16 + CHUNK)
    control = new Int32Array(shared, 0, 4)
    data = new Uint8Array(shared, 16)
    worker = createWorker()
    const opened = await new Promise((resolve) => {
      worker.onmessage = ({ data }) => resolve(data)
      worker.onerror = (event) => resolve({ error: event.message || 'the file worker failed to start' })
      worker.postMessage({ type: 'open', name: 'fs-store.bin', stamp, shared, chunk: CHUNK, limit })
    })
    worker.onmessage = ({ data }) => {
      if (data.type === 'written') keys?.add(data.key)
      if (data.type === 'full') log(`lifecycle ${JSON.stringify({ phase: 'fs-store', full: true, bytes: data.bytes, entries: data.entries, limit })}`)
    }
    if (opened.error) {
      broken = true
      worker.terminate()
      return log(`lifecycle ${JSON.stringify({ phase: 'fs-store', open: false, reason: opened.error, openMS: Math.round(performance.now() - start) })}`)
    }
    keys = new Set(opened.keys)
    log(`lifecycle ${JSON.stringify({ phase: 'fs-store', open: true, entries: keys.size, bytes: opened.bytes, reset: opened.reset,
      openMS: Math.round(performance.now() - start) })}`)
  }

  return {
    stats,
    wrap: (transport) => storeLayer(transport, backend, stats),
    // `link`: the raw NodeFS transport, for the stamp.
    open(link) {
      opening ??= openWith(link)
      return opening
    },
    // Writes what's queued and closes the file, so the next page can open it: a handle locks its file.
    async close() {
      if (!worker || broken) return worker?.terminate()
      broken = true
      await Promise.race([
        new Promise((resolve) => {
          worker.onmessage = ({ data }) => data.type === 'closed' && resolve()
          worker.postMessage({ type: 'close' })
        }),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ])
      worker.terminate()
    },
    // The kept keys that start with `prefix`.
    keysWith: (prefix) => (backend.ready() ? [...keys].filter((key) => key.startsWith(prefix)) : []),
    // Anything else worth keeping across runs, by a key of its own (the loader's rewrites): { status, body } or null.
    kept(key) {
      return backend.ready() && backend.has(key) ? backend.get(key) : null
    },
    keep(key, response) {
      if (backend.ready()) backend.put(key, response)
    },
    report() {
      return { hits: stats.hits, hitBytes: stats.hitBytes, hitMS: Math.round(stats.hitMS), puts: stats.puts, putBytes: stats.putBytes }
    },
  }
}

// The same store with the file on this thread: reads straight from it, and writes queued until the thread is idle.
function directStore({ log, limit }) {
  const stats = newStats()
  let file = null
  let broken = false
  let opening = null
  let pending = []
  let draining = null
  let flushTimer = null
  const backend = {
    ready: () => Boolean(file) && !broken,
    has: (key) => file.has(key),
    get(key) {
      const found = file.find(key)
      if (!found) return null
      try {
        const body = new Uint8Array(found.length)
        file.readInto(key, body)
        return { status: found.status, body }
      } catch (error) {
        broken = true
        log(`fs-store: reading the file failed (${error.message}); reads go to NodeFS`)
        return null
      }
    },
    // Readable once written: queued until the thread is idle, then written together.
    put(key, response) {
      pending.push([key, response.status, response.body.slice()])
      draining ??= setTimeout(drain, 0)
    },
  }
  function drain() {
    draining = null
    const writing = pending
    pending = []
    if (!file || broken) return
    try {
      for (const [key, status, body] of writing) {
        if (file.append(key, status, body) === 'full') {
          log(`lifecycle ${JSON.stringify({ phase: 'fs-store', full: true, bytes: file.bytes(), entries: file.entries(), limit })}`)
        }
      }
    } catch (error) {
      broken = true
      return log(`fs-store: writing the file failed (${error.message}); reads go to NodeFS`)
    }
    clearTimeout(flushTimer)
    flushTimer = setTimeout(() => { if (file && !broken) file.flush() }, 1000)
  }
  async function openWith(link) {
    const start = performance.now()
    if (typeof FileSystemSyncAccessHandle === 'undefined' || !navigator.storage?.getDirectory) {
      broken = true
      return log(`lifecycle ${JSON.stringify({ phase: 'fs-store', open: false, direct: true, reason: 'needs OPFS with sync access handles (a worker)' })}`)
    }
    try {
      file = await openStoreFile('fs-store.bin', await stampOf(link), limit)
    } catch (error) {
      broken = true
      return log(`lifecycle ${JSON.stringify({ phase: 'fs-store', open: false, direct: true, reason: `${error.name}: ${error.message}`, openMS: Math.round(performance.now() - start) })}`)
    }
    log(`lifecycle ${JSON.stringify({ phase: 'fs-store', open: true, direct: true, entries: file.entries(), bytes: file.bytes(), reset: file.reset,
      openMS: Math.round(performance.now() - start) })}`)
  }
  return {
    stats,
    wrap: (transport) => storeLayer(transport, backend, stats),
    open(link) {
      opening ??= openWith(link)
      return opening
    },
    // Writes what's queued and closes the file, so the next page can open it: a handle locks its file.
    async close() {
      if (!file || broken) return
      clearTimeout(draining)
      clearTimeout(flushTimer)
      drain()
      clearTimeout(flushTimer)
      broken = true
      try {
        file.close()
      } catch {}
    },
    keysWith: (prefix) => (backend.ready() ? file.keys().filter((key) => key.startsWith(prefix)) : []),
    kept(key) {
      return backend.ready() && backend.has(key) ? backend.get(key) : null
    },
    keep(key, response) {
      if (backend.ready()) backend.put(key, response)
    },
    report() {
      return { hits: stats.hits, hitBytes: stats.hitBytes, hitMS: Math.round(stats.hitMS), puts: stats.puts, putBytes: stats.putBytes, direct: true }
    },
  }
}

// What the kept answers depend on: the lockfiles and node_modules at the project's root, as they are. A member's
// own node_modules or lockfile in a monorepo isn't part of it.
export async function stampOf(link) {
  const stat = async (path) => {
    try {
      const response = await link.sendAsync('stat', path)
      if (response.status !== 200) return null
      const { size, mtimeMs } = JSON.parse(new TextDecoder().decode(response.body))
      return [path, size, mtimeMs]
    } catch {
      return null
    }
  }
  const lockfiles = await Promise.all(LOCKFILES.map((name) => stat(`/${name}`)))
  // node_modules' own time moves with anything added beside the packages (a tool's folder, the install's markers).
  const installed = (await stat(INSTALL_RECORD)) ?? (await stat('/node_modules'))
  return JSON.stringify({ version: 2, files: [...lockfiles, installed].filter(Boolean) })
}

function concat(parts, total) {
  const body = new Uint8Array(total)
  let at = 0
  for (const part of parts) {
    body.set(part, at)
    at += part.length
  }
  return body
}

function defaultWorker() {
  return new Worker(new URL('./store-worker.js', import.meta.url), { type: 'module' })
}
