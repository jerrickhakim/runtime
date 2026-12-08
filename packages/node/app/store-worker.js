// The file worker of the OPFS store (store.js): it owns the store's file (store-file.js) through a SyncAccessHandle,
// appends what the runtime hands it (`put`) and answers its reads (`get`) through the SharedArrayBuffer the runtime
// waits on. Messages run one at a time, in order. A handle locks its file, so `close` lets go of it for the next
// page. The file stops growing at `limit` bytes: what's kept stays readable, and what comes after goes on being
// asked of Swift.
// It also fetches ahead (`ahead`): NodeFS answers the runtime will probably ask for soon, a few at a time, while the
// runtime goes on running. Each is kept as a put is, and held in memory until the runtime reads it once; a `get` of
// one still on its way waits for it (and starts it, if it hadn't), so the runtime never asks NodeFS for it twice.
import { openStoreFile } from './store-file.js'

let file = null
let control = null
let data = null
let chunk = 0
let flushTimer = null
let queue = Promise.resolve()

// How many fetches ahead run at once: NodeFS answers packs on several threads (nodefs-serve took 1.4 s for a cold
// next-app's 457 bulk requests one at a time, 0.5 s four at a time).
const AHEAD_AT_ONCE = 4
// The most the fetched answers not yet read hold in memory; past it, a read takes them from the file.
const HELD_LIMIT = 16 << 20
const ahead = new Map() // key → { url, started, done: Promise, settle }, until it's fetched
const waiting = [] // keys not started yet, oldest first
let running = 0
const held = new Map() // key → { status, body }, fetched and not read yet
let heldBytes = 0
let full = false

self.onmessage = ({ data: message }) => {
  queue = queue.then(() => run(message)).catch((error) => {
    if (message.type === 'open') self.postMessage({ type: 'opened', error: `${error.name}: ${error.message}` })
    else if (message.type === 'get') answer(0, 0, 0)
    else console.error(`fs-store: ${message.type} failed: ${error.message}`)
  })
}

async function run(message) {
  if (message.type === 'open') return open(message)
  if (message.type === 'get') return get(message)
  if (message.type === 'put') return put(message)
  if (message.type === 'ahead') return fetchAhead(message)
  if (message.type === 'close') {
    clearTimeout(flushTimer)
    file?.close()
    file = null
    self.postMessage({ type: 'closed' })
  }
}

async function open({ name, stamp, shared, chunk: size, limit = Infinity }) {
  control = new Int32Array(shared, 0, 4)
  data = new Uint8Array(shared, 16)
  chunk = size
  file = await openStoreFile(name, stamp, limit)
  self.postMessage({ type: 'opened', keys: file.keys(), bytes: file.bytes(), reset: file.reset })
}

async function get({ key, offset }) {
  if (ahead.has(key)) {
    const pending = ahead.get(key)
    // A pack held back for its tree: the tree first, then the pack if it's one.
    start(pending.packable ? pending.packable.tree : key)
    await pending.done
  }
  const kept = held.get(key)
  if (kept) {
    const length = Math.min(chunk, kept.body.length - offset)
    data.set(kept.body.subarray(offset, offset + length))
    if (offset + length >= kept.body.length) {
      held.delete(key)
      heldBytes -= kept.body.length
    }
    return answer(kept.status, kept.body.length, length)
  }
  const found = file.find(key)
  if (!found) return answer(0, 0, 0)
  const length = Math.min(chunk, found.length - offset)
  file.readInto(key, data.subarray(0, length), offset)
  answer(found.status, found.length, length)
}

function put({ key, status, body }) {
  keep(key, status, body)
}

function keep(key, status, body) {
  const result = file.append(key, status, body)
  if (result === 'full') {
    full = true
    self.postMessage({ type: 'full', bytes: file.bytes(), entries: file.entries() })
  }
  if (result === 'full' || result === 'over') return false
  if (result === 'written') {
    clearTimeout(flushTimer)
    flushTimer = setTimeout(() => file?.flush(), 1000)
  }
  self.postMessage({ type: 'written', key })
  return true
}

// `requests`: [key, url, packable?] to fetch, in the order they're likely needed. `packable` ({ tree, folder, files,
// bytes, fileBytes }) holds a pack back until its package's tree is here, and drops it when the tree shows more than
// `files` files or `bytes` bytes of files up to `fileBytes` each (cached.js packable).
function fetchAhead({ requests }) {
  // A full store keeps nothing more: what isn't kept is asked of NodeFS by the runtime anyway.
  if (full) return
  for (const [key, url, packable] of requests) {
    if (ahead.has(key) || held.has(key) || file?.has(key)) continue
    let settle
    const done = new Promise((resolve) => { settle = resolve })
    ahead.set(key, { url, started: false, done, settle, packable })
    if (!packable) waiting.push(key)
    else afterTree(key, packable)
  }
  pump()
}

async function afterTree(key, packable) {
  await ahead.get(packable.tree)?.done
  const item = ahead.get(key)
  if (!item || item.started) return
  const tree = held.get(packable.tree) ?? (file?.has(packable.tree) ? readKept(packable.tree) : null)
  if (tree && withinPack(tree.body, packable)) return start(key)
  ahead.delete(key)
  item.settle()
}

function readKept(key) {
  const found = file.find(key)
  const body = new Uint8Array(found.length)
  file.readInto(key, body)
  return { status: found.status, body }
}

const S_IFMT = 0o170000
const S_IFREG = 0o100000
function withinPack(body, { folder, files, bytes, fileBytes }) {
  let entries
  try {
    entries = JSON.parse(new TextDecoder().decode(body))
  } catch {
    return false
  }
  let count = 0
  let total = 0
  for (const entry of entries) {
    if ((entry.mode & S_IFMT) !== S_IFREG || entry.size > fileBytes || !entry.path.startsWith(folder + '/')) continue
    total += entry.size
    if (++count > files || total > bytes) return false
  }
  return true
}

function pump() {
  while (running < AHEAD_AT_ONCE && waiting.length) start(waiting.shift())
}

// Fetches `key` now, whatever's running: the runtime is waiting for it.
async function start(key) {
  const item = ahead.get(key)
  if (!item || item.started) return
  item.started = true
  const at = waiting.indexOf(key)
  if (at >= 0) waiting.splice(at, 1)
  running++
  try {
    const response = await fetch(item.url)
    const body = new Uint8Array(await response.arrayBuffer())
    // Only what Swift answered 200 is kept, as the runtime keeps it; anything else the runtime asks again.
    if (response.status === 200 && file) {
      keep(key, 200, body)
      if (heldBytes + body.length <= HELD_LIMIT) {
        held.set(key, { status: 200, body })
        heldBytes += body.length
      }
    }
  } catch {
    // The runtime asks for it itself.
  } finally {
    running--
    ahead.delete(key)
    item.settle()
    pump()
  }
}

function answer(status, total, length) {
  control[1] = status
  control[2] = total
  control[3] = length
  Atomics.store(control, 0, 1)
  Atomics.notify(control, 0)
}
