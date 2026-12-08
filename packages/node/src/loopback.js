// fs.js's transport in a site's worker: NodeFS routes at `routes`, by default the site's own on its loopback port.
// Sync calls are synchronous XHRs, allowed in workers, which block only the worker. Routes on another origin
// must allow this one (CORS).
// In the app's hidden web view, unless the site's environment sets REPOGO_FS_RELAY=0 (worker.js), a call to the site's
// own routes goes through the page instead when it can (`native`):
// the worker posts it on its port to host.js and waits on a SharedArrayBuffer (Atomics.wait) while the page asks the
// app's `nodeFS` script message handler (NodeFSMessages.swift), which answers what the route would. On the iPhone 14
// Pro that took 0.38–0.52 ms against the XHR's ~2 ms up to 4 KiB (performance/findings/message-handler-transport.md).
// Bulk routes (trees, packs, batches), bodies or answers over NATIVE_LIMIT, and any call the app doesn't take still
// go by XHR.

import { nativeFetch } from './native-fetch.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const NATIVE = Symbol.for('repogo.nativeFS')
// The most one answer or body through the page carries (NodeFSMessages.limit), the shared buffer's size: larger ones
// go by XHR. With 4 MiB, next-app's cold start on the 14 Pro sent 54 MB of reads through the page as base64, and its
// XHRs for packs then took ~1 s longer.
const NATIVE_LIMIT = 64 << 10
const BULK = new Set(['tree', 'sources', 'tree-light', 'pack', 'pack-folder', 'batch'])
// A call the page hasn't answered in this long (the app's main thread stuck) is given up, and the worker's later
// calls go by XHR.
const NATIVE_WAIT_MS = 30_000
let native = null // { port, control, data, seq } once registered with the page; false when this worker can't
let nativeOff = false
// How this worker's calls went, for the lifecycle lines (worker.js `fs-transport`).
const stats = { native: 0, nativeMS: 0, xhr: 0, xhrMS: 0, fallback: 0, gaveUp: 0 }

// This worker's port to host.js's relay, from the page's `native-fs` message (or a parent worker's `nativeFSPort`).
export function useNativeFS(port) {
  if (port) globalThis[NATIVE] = port
}
// Every call on XHR, when the site's environment sets REPOGO_FS_RELAY=0 (worker.js).
export function disableNativeFS() {
  nativeOff = true
}
// A port of its own for a worker this one starts, connected through this one's to the page; null when there's none.
export function nativeFSPort() {
  const port = globalThis[NATIVE]
  if (!port || nativeOff) return null
  const channel = new MessageChannel()
  port.postMessage({ type: 'connect', port: channel.port2 }, [channel.port2])
  return channel.port1
}
export function transportStats() {
  return { ...stats, nativeMS: Math.round(stats.nativeMS), xhrMS: Math.round(stats.xhrMS) }
}

// Registers this worker's shared buffer with the page once: control is [state, status, length, call], state 0 while
// waiting, 1 answered (the bytes at the start of `data`), 2 not taken (go by XHR).
function nativeLink() {
  if (native !== null) return native || null
  const port = globalThis[NATIVE]
  if (!port || typeof SharedArrayBuffer !== 'function' || !globalThis.crossOriginIsolated) return null
  const shared = new SharedArrayBuffer(16 + NATIVE_LIMIT)
  port.postMessage({ type: 'register', shared })
  native = { port, control: new Int32Array(shared, 0, 4), data: new Uint8Array(shared, 16), call: 0 }
  return native
}

// The answer through the page, null when it went unanswered and the call should go by XHR, or `gaveUp` when the page
// didn't answer in time (a write may have happened).
function nativeRequest(method, target, body) {
  if (nativeOff) return null
  const link = nativeLink()
  if (!link) return null
  // A view over part of a larger buffer would copy all of it.
  if (body instanceof Uint8Array && (body.byteOffset !== 0 || body.byteLength !== body.buffer.byteLength)) body = body.slice()
  const call = ++link.call
  Atomics.store(link.control, 0, 0)
  Atomics.store(link.control, 3, call)
  const started = performance.now()
  link.port.postMessage({ type: 'fs', call, method, target, body })
  if (Atomics.wait(link.control, 0, 0, NATIVE_WAIT_MS) === 'timed-out') {
    Atomics.store(link.control, 3, 0)
    native = false
    stats.gaveUp++
    return { gaveUp: true }
  }
  if (Atomics.load(link.control, 0) !== 1) {
    stats.fallback++
    return null
  }
  stats.native++
  stats.nativeMS += performance.now() - started
  return { status: link.control[1], bytes: link.data.slice(0, link.control[2]) }
}

// A synchronous request, made again once when it fails outright (a NetworkError, with no answer: the app dropped the
// connection, as it rarely does under load); a second failure throws. Only for a request that does the same if it
// ran twice: not an append.
// The error it throws names the request, its body's size and how long each try took, which the engine's leaves out.
// The answer is { status, bytes }.
function syncRequest(method, target, body = null, { retry = true, viaPage = false } = {}) {
  const size = body == null ? 0 : (body.byteLength ?? body.length)
  if (viaPage && size <= NATIVE_LIMIT) {
    const answer = nativeRequest(method, target, body)
    if (answer?.gaveUp && !retry) throw new Error(`${method} ${target} (${size} bytes): the page didn't answer in ${NATIVE_WAIT_MS / 1000} s`)
    if (answer && !answer.gaveUp) return answer
  }
  const tries = []
  for (let attempt = 0; ; attempt++) {
    const request = new XMLHttpRequest()
    request.open(method, target, false)
    request.responseType = 'arraybuffer'
    const started = performance.now()
    try {
      request.send(body)
      stats.xhr++
      stats.xhrMS += performance.now() - started
      return { status: request.status, bytes: new Uint8Array(request.response ?? new ArrayBuffer(0)) }
    } catch (error) {
      tries.push(Math.round(performance.now() - started))
      if (retry && attempt === 0) continue
      const failure = new Error(`${method} ${target} (${size} bytes) failed: ${error?.message ?? error}; tries took ${tries.join(', ')} ms`, { cause: error })
      if (error?.name) failure.name = error.name
      throw failure
    }
  }
}

export function loopback(routes = '/__repogo/node/fs/') {
  if (!routes.endsWith('/')) routes += '/'
  const url = (op, path) => `${routes}${op}?path=${encodeURIComponent(path)}`
  // Only the site's own routes are the app's to answer through the page.
  const own = routes === '/__repogo/node/fs/'
  const viaPage = (op) => own && !BULK.has(op)
  return {
    routes,
    send(op, path) {
      const answer = syncRequest('GET', url(op, path), null, { viaPage: viaPage(op) })
      return { status: answer.status, body: answer.bytes }
    },
    async sendAsync(op, path) {
      const response = await nativeFetch(url(op, path))
      return { status: response.status, body: new Uint8Array(await response.arrayBuffer()) }
    },
    // Many `[op, path]` requests in one round trip (`batch`): their responses in order, or null when the server
    // doesn't answer batches. Each comes framed as its status and length, 4 bytes each, then its bytes.
    batch(requests) {
      const answer = syncRequest('POST', `${routes}batch`, JSON.stringify(requests))
      if (answer.status !== 200) return null
      const bytes = answer.bytes
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      const responses = []
      for (let offset = 0; offset + 8 <= bytes.length;) {
        const status = view.getUint32(offset)
        const length = view.getUint32(offset + 4)
        responses.push({ status, body: bytes.subarray(offset + 8, offset + 8 + length) })
        offset += 8 + length
      }
      return responses.length === requests.length ? responses : null
    },
    // Many such copies in one request (`persist/batch`), in order: each framed as a 4-byte length, its header
    // (op, path, append, to), a 4-byte length and its bytes. Their statuses in order, or null when the server has no
    // batch route.
    persistBatch(copies) {
      const parts = []
      let size = 0
      const length = (count) => {
        const bytes = new Uint8Array(4)
        new DataView(bytes.buffer).setUint32(0, count)
        return bytes
      }
      for (const [op, path, query = {}, bytes] of copies) {
        const header = encoder.encode(JSON.stringify({ op, path, ...(query.append === '1' && { append: true }), ...(query.to && { to: query.to }) }))
        const body = bytes ?? new Uint8Array(0)
        parts.push(length(header.length), header, length(body.length), body)
        size += 8 + header.length + body.length
      }
      const joined = new Uint8Array(size)
      let offset = 0
      for (const part of parts) {
        joined.set(part, offset)
        offset += part.length
      }
      const answer = syncRequest('POST', `${routes}persist/batch`, joined,
        { retry: !copies.some(([, , query = {}]) => query.append === '1'), viaPage: viaPage('persist/batch') })
      if (answer.status !== 200) return null
      try {
        const statuses = JSON.parse(decoder.decode(answer.bytes))
        return Array.isArray(statuses) && statuses.length === copies.length ? statuses : null
      } catch {
        return null
      }
    },
    // A write the app copies to disk (memory.js keeps it too): `persist/<op>`, the query's other fields and
    // the bytes as the body. The app takes Next's cache folders only.
    persist(op, path, query = {}, bytes) {
      const fields = new URLSearchParams({ path, ...query })
      return syncRequest('POST', `${routes}persist/${op}?${fields}`, bytes ?? null,
        { retry: query.append !== '1', viaPage: viaPage(`persist/${op}`) }).status
    },
  }
}
