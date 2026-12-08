// Runs webpack's async SWC transforms on `size` workers (swc-worker.js) instead of the runtime's one thread.
// The workers share the WebAssembly module the runtime compiles when it loads Next's binding, so nothing is
// compiled twice. Sync transforms, parse and minify stay here; anything a worker can't take falls back too.
//
// With a `cache` ({ get(key) → string | undefined, set(key, string) }, the runtime's OPFS store), each async
// transform's result is kept by a hash of its source and options, under Next's version: the next run answers the
// same transform from the store instead of running it again. Webpack's own cache is memory-only (TIMELINE.md, 0.1.2),
// so a reopen redoes every transform: ~3 s of SWC on the iPhone for large-next-app.
// `rewrite(filename, source)` is the loader's (module.js nextAtRoot), so the workers run the glue as the runtime does.
//
// With `native` ((source, optionsJSON) → Promise<{ json } | { error }, with the app's `ms`>), async transforms go to
// the app's native SWC instead (Runtime Lab's `nodeSWC` handler, experiments/next-swc; REPOGO_NATIVE_SWC=1), and no
// workers start. Its stats are reported as the workers' are: `workerMS` is the app's compile time.
export function installSWCPool(runtime, { size = 4, log = console.log, createWorker = defaultWorker, setTimer = setTimeout, cache = null, rewrite = (filename, source) => source, native = null } = {}) {
  if (!native && typeof Worker === 'undefined' && createWorker === defaultWorker) {
    log('SWC pool: off (no nested workers here); transforms stay on the runtime thread')
    return false
  }
  // Next loads the installed package first, then the copy the installer puts in its own folder.
  const nextFolder = runtime.require.resolve('next/package.json').replace(/\/package\.json$/, '')
  const paths = [`${nextFolder}/wasm/@next/swc-wasm-nodejs/wasm.js`]
  try { paths.unshift(runtime.require.resolve('@next/swc-wasm-nodejs', { paths: [nextFolder] })) } catch {}
  let path
  let compiled
  let binding
  const Module = WebAssembly.Module
  WebAssembly.Module = function (bytes, ...rest) {
    const module = new Module(bytes, ...rest)
    compiled ??= module
    return module
  }
  try {
    for (const candidate of paths) {
      try {
        binding = runtime.require(candidate)
        path = candidate
        break
      } catch (error) {
        if (error.code !== 'MODULE_NOT_FOUND') throw error
      }
    }
  } finally {
    WebAssembly.Module = Module
  }
  if (!binding) {
    log('SWC pool: off (no WebAssembly SWC found)')
    return false
  }
  if (!compiled) {
    log('SWC pool: off (the binding was already loaded, so its module was not captured)')
    return false
  }

  const glue = rewrite(path, runtime.require('fs').readFileSync(path, 'utf8'))
  const original = binding.transform.bind(binding)
  let version = ''
  try { version = runtime.require('next/package.json').version } catch {}
  const CACHE_VERSION = 1
  const workers = []
  const waiting = new Map() // id → { resolve, reject, sent, worker, source, options }
  const stats = { calls: 0, fallbacks: 0, inFlight: 0, peakInFlight: 0, workerMS: 0, roundTripMS: 0, busyMS: 0,
    cacheHits: 0, cacheHitMS: 0, cacheHashMS: 0, cacheKeeps: 0, cacheKeepMS: 0, nativeParseMS: 0 }
  // Native calls' hops, per call (sendNative): milliseconds in each stage, and each compile's wall-clock interval.
  const stages = { toPage: [], toSwift: [], swiftWait: [], compile: [], toSwiftMain: [], toPageBack: [], toWorker: [] }
  const compiles = []
  let busySince = 0
  let drains = 0
  let nextID = 0
  let failed = false

  if (native) {
    // One stand-in worker carries the native calls' counts, so `answer` and the report stay the same.
    workers.push({ thread: null, pending: 0, calls: 0 })
    log('SWC pool: native; async transforms go to the app\'s SWC')
  } else {
    for (let i = 0; i < size; i++) {
      const worker = { thread: createWorker(), pending: 0, calls: 0 }
      worker.thread.onmessage = ({ data }) => answer(worker, data)
      worker.thread.onerror = (event) => fail(event.message || 'a worker stopped')
      worker.thread.postMessage({ type: 'init', glue, module: compiled })
      workers.push(worker)
    }
    log(`SWC pool: ${size} workers; async transforms leave the runtime thread`)
  }

  binding.transform = (source, options) => {
    if (failed || typeof source !== 'string') return fallback(source, options)
    const key = cache ? keyOf(source, options) : null
    if (key) {
      const start = performance.now()
      const kept = cache.get(key)
      if (kept !== undefined && kept !== null) {
        try {
          const result = JSON.parse(kept)
          stats.cacheHits++
          stats.cacheHitMS += performance.now() - start
          if (stats.cacheHits === 1 && stats.calls === 0) report('first')
          if (stats.inFlight === 0) settleSoon()
          return Promise.resolve(result)
        } catch {}
      }
    }
    const worker = workers.reduce((least, one) => (one.pending < least.pending ? one : least))
    const id = nextID++
    try {
      if (native) sendNative(worker, id, source, options)
      else worker.thread.postMessage({ id, source, options })
    } catch {
      return fallback(source, options)
    }
    worker.pending++
    worker.calls++
    if (stats.inFlight++ === 0) busySince = performance.now()
    stats.peakInFlight = Math.max(stats.peakInFlight, stats.inFlight)
    return new Promise((resolve, reject) => waiting.set(id, { resolve, reject, sent: performance.now(), worker, source, options, key }))
  }
  return true

  // What identifies a transform: Next's version, the options and the source, hashed (two 32-bit hashes and the
  // length, so a collision needs all three). Options are plain data: they already cross to a worker as a message.
  function keyOf(source, options) {
    const start = performance.now()
    let serialized
    try {
      serialized = JSON.stringify(options) ?? ''
    } catch {
      return null
    }
    const key = `swc-transform ${CACHE_VERSION} ${version} ${source.length} ${hash(serialized)} ${hash(source)}`
    stats.cacheHashMS += performance.now() - start
    return key
  }

  // The app answers with SWC's whole result as JSON, which is what the WebAssembly binding returns as an object.
  function sendNative(worker, id, source, options) {
    const optionsJSON = JSON.stringify(options)
    native(source, optionsJSON).then(
      (reply) => {
        if (reply?.failed !== undefined) return fail(`native SWC: ${reply.failed}`)
        if (reply?.json === undefined && reply?.error === undefined) return fail('the app gave no answer')
        let result
        let error = reply.error
        if (error === undefined) {
          const start = performance.now()
          try { result = JSON.parse(reply.json) } catch (parse) { error = `native SWC's answer isn't JSON: ${parse.message}` }
          stats.nativeParseMS += performance.now() - start
        }
        if (reply.swiftIn !== undefined) {
          stages.toPage.push(reply.pageIn - reply.sent)
          stages.toSwift.push(reply.swiftIn - reply.pageIn)
          stages.swiftWait.push(reply.start - reply.swiftIn)
          stages.compile.push(reply.end - reply.start)
          stages.toSwiftMain.push(reply.swiftOut - reply.end)
          stages.toPageBack.push(reply.pageOut - reply.swiftOut)
          stages.toWorker.push(reply.back - reply.pageOut)
          compiles.push([reply.start, reply.end])
        }
        answer(worker, { id, result, error, ms: reply.ms ?? 0 })
      },
      (error) => fail(String(error?.message ?? error)))
  }

  function fallback(source, options) {
    stats.fallbacks++
    return original(source, options)
  }

  function answer(worker, data) {
    if (data.type === 'ready') return
    if (data.type === 'failed') return fail(data.error)
    const call = waiting.get(data.id)
    if (!call) return
    waiting.delete(data.id)
    worker.pending--
    stats.calls++
    stats.workerMS += data.ms
    stats.roundTripMS += performance.now() - call.sent
    if (data.error === undefined) {
      if (call.key && data.result !== undefined) {
        const start = performance.now()
        try {
          cache.set(call.key, JSON.stringify(data.result))
          stats.cacheKeeps++
        } catch {}
        stats.cacheKeepMS += performance.now() - start
      }
      call.resolve(data.result)
    } else call.reject(new Error(data.error))
    if (stats.calls === 1) report('first')
    if (--stats.inFlight > 0) return
    stats.busyMS += performance.now() - busySince
    settleSoon()
  }

  // One line per compile: once nothing new has arrived for a second (an answer, or a hit in the cache).
  function settleSoon() {
    const drain = ++drains
    setTimer(() => { if (drain === drains && stats.inFlight === 0) report('settled') }, 1000)
  }

  // A worker that can't start or stops: its calls and every later one run on the runtime thread.
  function fail(error) {
    if (!failed) log(`SWC pool: failed (${error}); transforms stay on the runtime thread`)
    failed = true
    for (const [id, call] of waiting) {
      waiting.delete(id)
      call.worker.pending--
      stats.inFlight--
      stats.fallbacks++
      original(call.source, call.options).then(call.resolve, call.reject)
    }
  }

  function report(when) {
    const parallelism = stats.busyMS > 0 ? stats.workerMS / stats.busyMS : 0
    log(`lifecycle ${JSON.stringify({ phase: 'swc-pool', when, size, calls: stats.calls, fallbacks: stats.fallbacks,
      peakInFlight: stats.peakInFlight, workerMS: Math.round(stats.workerMS), roundTripMS: Math.round(stats.roundTripMS),
      busyMS: Math.round(stats.busyMS), parallelism: Number(parallelism.toFixed(2)), perWorker: workers.map((one) => one.calls),
      ...(cache && { cacheHits: stats.cacheHits, cacheKeeps: stats.cacheKeeps, cacheHitMS: Math.round(stats.cacheHitMS), cacheHashMS: Math.round(stats.cacheHashMS), cacheKeepMS: Math.round(stats.cacheKeepMS) }),
      ...(native && { nativeParseMS: Math.round(stats.nativeParseMS) }),
      ...(compiles.length && { nativeStages: stageSummary(), nativeConcurrency: concurrency(compiles) }) })}`)
  }

  // Each stage's median, 90th percentile, largest and sum, in milliseconds. Stages of one call follow each other;
  // calls overlap, so a stage's sum is work or waiting across calls, not time the open took.
  function stageSummary() {
    const summary = {}
    for (const [name, values] of Object.entries(stages)) {
      const sorted = [...values].sort((a, b) => a - b)
      const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
      summary[name] = [pick(0.5), pick(0.9), sorted.at(-1), sorted.reduce((a, b) => a + b, 0)].map((n) => Math.round(n * 10) / 10)
    }
    return summary
  }
}

// FNV-1a over the string's UTF-16 units, then a Murmur-style finish, as 8 hex characters; next to a second pass
// seeded differently. Fast enough for a few MB of source on the phone.
function hash(text) {
  let a = 0x811c9dc5
  let b = 0x12345678
  for (let at = 0; at < text.length; at++) {
    const unit = text.charCodeAt(at)
    a = Math.imul(a ^ unit, 0x01000193)
    b = Math.imul(b ^ unit, 0x5bd1e995) ^ (b >>> 15)
  }
  a ^= a >>> 16
  a = Math.imul(a, 0x85ebca6b)
  a ^= a >>> 13
  b ^= b >>> 16
  b = Math.imul(b, 0xc2b2ae35)
  b ^= b >>> 13
  return `${(a >>> 0).toString(16).padStart(8, '0')}${(b >>> 0).toString(16).padStart(8, '0')}`
}

// The most compiles running at once, from their wall-clock intervals.
function concurrency(intervals) {
  const edges = intervals.flatMap(([start, end]) => [[start, 1], [end, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let now = 0
  let most = 0
  for (const [, step] of edges) most = Math.max(most, (now += step))
  return most
}

function defaultWorker() {
  return new Worker(new URL('./swc-worker.js', import.meta.url), { type: 'module' })
}
