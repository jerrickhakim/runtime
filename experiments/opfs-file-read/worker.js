import { opfsStore, stampOf } from './store.js'
import { openDirect, openFile } from './readers.js'
// The production stamp for a project with no lockfile, so the bridge's file worker keeps the fixture.
const encoder = new TextEncoder(), name = 'opfs-file-read-benchmark.bin', stamp = await stampOf({ sendAsync: async () => ({ status: 404 }) })
const sizes = [4096, 65536, 1048576], recordsPerSize = 16, rounds = 6, samples = 3, targetMS = 20
// bridge: production store.js + store-worker.js. direct: own SyncAccessHandle. file-*: File snapshot, with a holder
// worker owning the SyncAccessHandle meanwhile (the design that would keep writes off the runtime's thread).
// file-sync-unlocked: the same as file-sync with no holder, a control for whether the open handle slows File reads.
const modes = ['bridge', 'direct', 'file-sync', 'file-sync-unlocked', 'file-arraybuffer', 'file-reader', 'file-fresh']
const median = (a) => { const s = [...a].sort((a, b) => a - b); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 }
const summarize = (a) => ({ median: median(a), min: Math.min(...a), max: Math.max(...a) })
const entries = sizes.flatMap((size, group) => Array.from({ length: recordsPerSize }, (_, i) => ({ key: `read /node_modules/fixture/${size}/${i}.bin`, size, id: group * recordsPerSize + i })))
const expected = (entry, i) => (i * 17 + entry.id * 29) & 255
function bytes(entry) { const b = new Uint8Array(entry.size); for (let i = 0; i < b.length; i++) b[i] = expected(entry, i); return b }

async function seed() {
  const handle = await (await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true })).createSyncAccessHandle()
  try {
    handle.truncate(0)
    const stampBytes = encoder.encode(stamp), head = new Uint8Array(8 + stampBytes.length), view = new DataView(head.buffer)
    view.setUint32(0, 0x53464752, true); view.setUint32(4, stampBytes.length, true); head.set(stampBytes, 8)
    handle.write(head, { at: 0 })
    let end = head.length
    for (const entry of entries) {
      const key = encoder.encode(entry.key), h = new Uint8Array(12 + key.length), v = new DataView(h.buffer)
      v.setUint32(0, key.length, true); v.setUint32(4, 200, true); v.setUint32(8, entry.size, true); h.set(key, 12)
      if (handle.write(h, { at: end }) !== h.length || handle.write(bytes(entry), { at: end + h.length }) !== entry.size) throw new Error('Short seed write')
      end += h.length + entry.size
    }
    handle.flush()
    return end
  } finally { handle.close() }
}

function holder() {
  const worker = new Worker(new URL('./holder.js', import.meta.url), { type: 'module' })
  const ask = (message) => new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => data.type === 'error' ? reject(new Error(data.error)) : resolve(data)
    worker.onerror = (e) => reject(new Error(e.message))
    worker.postMessage(message)
  })
  return { ask, async close() { try { await ask({ type: 'close' }) } finally { worker.terminate() } } }
}

async function open(mode) {
  if (mode === 'direct') return openDirect(name, stamp)
  if (mode === 'bridge') {
    // The production caller and file worker verbatim; only the filename is redirected to the fixture.
    const store = opfsStore({ log: () => {}, direct: false, createWorker: () => {
      const worker = new Worker(new URL('./store-worker.js', import.meta.url), { type: 'module' }), post = worker.postMessage.bind(worker)
      worker.postMessage = (message, ...rest) => post(message.type === 'open' ? { ...message, name } : message, ...rest)
      return worker
    } })
    await store.open({ sendAsync: async () => ({ status: 404 }) })
    return { get: (key) => store.kept(key), close: () => store.close() }
  }
  if (mode === 'file-sync-unlocked') return openFile(name, stamp, 'sync')
  const owner = holder()
  await owner.ask({ type: 'open', name })
  try {
    const fs = await openFile(name, stamp, mode.slice(5).replace('arraybuffer', 'arrayBuffer'))
    return { ...fs, close: () => owner.close() }
  } catch (error) { await owner.close(); throw error }
}

// What a File snapshot does while another worker owns the handle and writes: the store appends as a site runs.
async function snapshots() {
  const result = {}
  const attempt = async (label, fn) => {
    try { result[label] = await fn() } catch (error) { result[label] = { error: `${error.name}: ${error.message}` } }
  }
  const owner = holder()
  await owner.ask({ type: 'open', name })
  try {
    const handle = await (await navigator.storage.getDirectory()).getFileHandle(name)
    let file
    await attempt('getFileWhileLocked', async () => { file = await handle.getFile(); return { ok: true, size: file.size } })
    if (!file) return result
    const first = entries[0], fs = await openFile(name, stamp, 'sync'), entry = (await fs.get(first.key))
    const at = await bodyOffset(first)
    const check = (b) => b.length === first.size && b.every((x, i) => x === expected(first, i))
    const readOld = async (label) => {
      await attempt(`${label}:FileReaderSync`, () => ({ ok: check(new Uint8Array(new FileReaderSync().readAsArrayBuffer(file.slice(at, at + first.size)))) }))
      await attempt(`${label}:arrayBuffer`, async () => ({ ok: check(new Uint8Array(await file.slice(at, at + first.size).arrayBuffer())) }))
    }
    result.firstRecordOK = check(entry.body)
    await readOld('beforeWrite')
    await attempt('append', () => owner.ask({ type: 'append', bytes: new Uint8Array(4096).buffer }))
    await readOld('afterAppend')
    await attempt('freshAfterAppend', async () => ({ size: (await handle.getFile()).size, before: file.size }))
    file = await handle.getFile()
    // An overwrite inside a record the snapshot covers (the store only appends, but a reset truncates and rewrites).
    await attempt('overwrite', () => owner.ask({ type: 'overwrite', at, bytes: new Uint8Array([expected(first, 0) ^ 255]).buffer }))
    await readOld('afterOverwrite')
  } finally { await owner.close() }
  return result
}
// The body offset of an entry, found by reading the file as the index does (the reader keeps its index private).
async function bodyOffset(entry) {
  const file = await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile()
  const all = new Uint8Array(new FileReaderSync().readAsArrayBuffer(file))
  const key = encoder.encode(entry.key)
  for (let i = 0; i + key.length <= all.length; i++) {
    let match = true
    for (let j = 0; j < key.length && match; j++) match = all[i + j] === key[j]
    if (match) return i + key.length
  }
  throw new Error('Key not found')
}

async function main() {
  if (!crossOriginIsolated || typeof SharedArrayBuffer === 'undefined' || !navigator.storage?.getDirectory) throw new Error('Requires isolated page, SharedArrayBuffer and OPFS')
  const seedStart = performance.now(), fileBytes = await seed(), seedMS = performance.now() - seedStart
  const results = Object.fromEntries(sizes.map((size) => [size, Object.fromEntries(modes.map((m) => [m, []]))]))
  const initialization = [], order = [], failures = []
  let checks = 0, sink = 0, snapshot
  try {
    for (let round = 0; round < rounds; round++) {
      const roundModes = modes.map((_, i) => modes[(i + round) % modes.length])
      order.push({ round, modes: roundModes })
      for (const mode of roundModes) {
        let fs
        try {
          const start = performance.now()
          fs = await open(mode)
          const opened = performance.now(), get = async (key) => fs.async ? await fs.get(key) : fs.get(key)
          const firstReads = []
          for (const size of sizes) {
            const entry = entries.find((e) => e.size === size), start = performance.now(), r = await get(entry.key)
            firstReads.push({ size, ms: performance.now() - start })
            if (r?.body.length !== size) throw new Error(`${mode}: first read failed`)
            sink += r.body[0]
          }
          initialization.push({ round, mode, openMS: opened - start, firstReads })
          for (const entry of entries) {
            const r = await get(entry.key)
            if (r?.status !== 200 || r.body.length !== entry.size || !r.body.every((b, i) => b === expected(entry, i))) throw new Error(`${mode}: bad bytes ${entry.key}`)
            checks++
            r.body[0] ^= 255
            if ((await get(entry.key)).body[0] !== expected(entry, 0)) throw new Error(`${mode}: read aliasing`)
            checks++
          }
          if ((await get('absent')) !== null) throw new Error(`${mode}: missing entry not null`)
          checks++
          for (const size of sizes) {
            const group = entries.filter((e) => e.size === size)
            const batch = fs.async
              ? async (n) => { const start = performance.now(); for (let i = 0; i < n; i++) { const r = await fs.get(group[i % group.length].key); sink += r.body[0] + r.body[size - 1] } return performance.now() - start }
              : async (n) => { const start = performance.now(); for (let i = 0; i < n; i++) { const r = fs.get(group[i % group.length].key); sink += r.body[0] + r.body[size - 1] } return performance.now() - start }
            let count = 1, elapsed = await batch(count)
            while (elapsed < targetMS && count < 8192) { count *= 2; elapsed = await batch(count) }
            let warm = 0
            while (warm < 50) warm += await batch(count)
            const samplesUS = []
            for (let i = 0; i < samples; i++) samplesUS.push((await batch(count)) * 1000 / count)
            results[size][mode].push({ round, iterations: count, samplesUS })
          }
        } catch (error) {
          failures.push({ round, mode, error: `${error.name}: ${error.message}` })
        } finally { await fs?.close() }
        postMessage({ progress: `round ${round + 1}/${rounds} ${mode}` })
      }
    }
    snapshot = await snapshots().catch((error) => ({ error: String(error.stack ?? error) }))
  } finally { await (await navigator.storage.getDirectory()).removeEntry(name) }
  self.resultSink = sink
  const summary = Object.fromEntries(Object.entries(results).map(([size, byMode]) => [size, Object.fromEntries(Object.entries(byMode)
    .filter(([, runs]) => runs.length).map(([mode, runs]) => [mode, summarize(runs.map((r) => median(r.samplesUS)))]))]))
  return { userAgent: navigator.userAgent, crossOriginIsolated, seedMS, fileBytes, checks, failures, snapshot, results, summary, initialization, order,
    conditions: { rounds, samples, targetMS, warmupMS: 50, recordsPerSize, sizes, modes,
      fixture: '48 records in the production RGFS format; one file, opened by one mode at a time',
      cache: 'Seeded and flushed before tests; OS cache not cleared. Warm measurements after verification and warmup. First reads follow the open, not guaranteed cold-disk reads.' } }
}
main().then((result) => postMessage({ result })).catch((error) => postMessage({ error: String(error.stack ?? error) }))
