// The request protocol between JS and store.wasm, and the client both WASM variants use. See README.md.
//
// Control block (Int32Array over the shared memory at control_ptr()):
//   [0] state: 1 the caller posted a request, 2 answered (the request area is the caller's again)
//   [1] dead: set by the service when the store trapped; it answers nothing more
//   [2] op  [3] path bytes  [4] data bytes  [5] result: >= 0 size, < 0 -errno  [6] ptr  [7] len (read)
//   [8] heap bytes used  [9] files
// Request area at request_ptr(): the path's UTF-8, then the data. One request outstanding, one caller.
//
// Ownership: the caller copies its bytes into the request area before a call, so mutating its buffer afterwards
// changes nothing stored. A read answers with where the file's bytes are; the client copies them out (slice) before
// returning, as they're only valid until the next request. Errors: an Error with Node's `code`.
export const OP = { write: 1, append: 2, read: 3, stat: 4, reset: 5, crash: 90, stall: 91 }
export const PATH_MAX = 4096
export const DATA_MAX = 4 << 20
const CODES = { 2: 'ENOENT', 5: 'EIO', 7: 'E2BIG', 22: 'EINVAL', 23: 'ENFILE', 28: 'ENOSPC', 36: 'ENAMETOOLONG', 60: 'ETIMEDOUT' }
const encoder = new TextEncoder()

// Chromium refuses encodeInto() into a shared view ("must not be shared"); WebKit allows it. There, a string is
// encoded into a private buffer and copied in: one more copy, part of the transport's cost.
let sharedEncodeInto = null
function encodeInto(text, view) {
  if (sharedEncodeInto === null) {
    try {
      encoder.encodeInto('', view)
      sharedEncodeInto = true
    } catch {
      sharedEncodeInto = false
    }
  }
  if (sharedEncodeInto) return encoder.encodeInto(text, view)
  const bytes = encoder.encode(text)
  if (bytes.length > view.length) return { read: 0, written: 0 }
  view.set(bytes)
  return { read: text.length, written: bytes.length }
}
export const encodesIntoShared = () => sharedEncodeInto

export function failure(code, message = code) {
  return Object.assign(new Error(message), { code })
}

// `invoke()` runs the request in the control block: handle() directly, or a round trip to the service.
export function wasmClient({ memory, controlPtr, requestPtr, invoke, kind }) {
  let bytes = new Uint8Array(memory.buffer)
  const control = new Int32Array(memory.buffer, controlPtr, 16)
  const fresh = (end) => {
    if (end > bytes.length) bytes = new Uint8Array(memory.buffer) // grown, here or by the service
  }
  function path(name) {
    const { read, written } = encodeInto(name, bytes.subarray(requestPtr, requestPtr + PATH_MAX))
    if (read < name.length) throw failure('ENAMETOOLONG')
    return written
  }
  function call(op, pathLength, dataLength) {
    control[2] = op
    control[3] = pathLength
    control[4] = dataLength
    invoke(control)
    const result = control[5]
    if (result < 0) throw failure(CODES[-result] ?? 'EIO')
    return result
  }
  // Writes bigger than the request area go as a write and appends, one at a time.
  function put(op, name, data) {
    const pathLength = path(name)
    let offset = 0
    do {
      const n = Math.min(data.length - offset, DATA_MAX)
      bytes.set(n === data.length ? data : data.subarray(offset, offset + n), requestPtr + pathLength)
      call(offset === 0 ? op : OP.append, pathLength, n)
      offset += n
    } while (offset < data.length)
  }
  return {
    kind,
    write: (name, data) => put(OP.write, name, data),
    append: (name, data) => put(OP.append, name, data),
    // A string goes straight into the request area: no intermediate encoded copy.
    writeString(name, text, append = false) {
      const pathLength = path(name)
      const room = bytes.subarray(requestPtr + pathLength, requestPtr + pathLength + DATA_MAX)
      const { read, written } = encodeInto(text, room)
      if (read < text.length) return put(append ? OP.append : OP.write, name, encoder.encode(text))
      call(append ? OP.append : OP.write, pathLength, written)
    },
    read(name) {
      call(OP.read, path(name), 0)
      const ptr = control[6]
      const length = control[7]
      fresh(ptr + length)
      return bytes.slice(ptr, ptr + length)
    },
    stat: (name) => call(OP.stat, path(name), 0),
    reset: () => call(OP.reset, 0, 0),
    accounted: () => ({ encodesIntoShared: sharedEncodeInto, heapUsed: control[8], files: control[9], linearMemory: memory.buffer.byteLength }),
    call,
  }
}

export async function instantiate(module, memory) {
  const instance = await WebAssembly.instantiate(module, { env: { memory } })
  return { instance, controlPtr: instance.exports.control_ptr(), requestPtr: instance.exports.request_ptr() }
}

// The store in this thread (variant 3).
export async function direct(module, { maximumPages = 4096 } = {}) {
  const memory = new WebAssembly.Memory({ initial: 128, maximum: maximumPages, shared: true })
  const { instance, controlPtr, requestPtr } = await instantiate(module, memory)
  return wasmClient({ memory, controlPtr, requestPtr, kind: 'wasm-direct', invoke: () => instance.exports.handle() })
}

// The store in a dedicated worker (variant 4). Calls block this thread in Atomics.wait, so the caller must be a
// worker, never the page's main thread. A call that takes longer than `timeoutMS`, or a store that trapped, fails
// with ETIMEDOUT / EIO, and every later call fails at once: the service's state is then unknown.
export async function service(module, { maximumPages = 4096, timeoutMS = 5000, serviceURL } = {}) {
  const memory = new WebAssembly.Memory({ initial: 128, maximum: maximumPages, shared: true })
  const worker = new Worker(serviceURL, { type: 'module' })
  const ready = await new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => (data.error ? reject(failure('EIO', data.error)) : resolve(data))
    worker.onerror = (event) => reject(failure('EIO', `service failed to start: ${event.message}`))
    worker.postMessage({ module, memory })
  })
  worker.onmessage = worker.onerror = null
  let broken = null
  const client = wasmClient({
    memory, controlPtr: ready.controlPtr, requestPtr: ready.requestPtr, kind: 'wasm-service',
    invoke(control) {
      if (broken) throw broken
      Atomics.store(control, 0, 1)
      Atomics.notify(control, 0)
      if (Atomics.wait(control, 0, 1, timeoutMS) === 'timed-out') {
        broken = failure('ETIMEDOUT', `file service gave no answer in ${timeoutMS} ms`)
        throw broken
      }
      if (Atomics.load(control, 1)) {
        broken = failure('EIO', 'file service failed')
        throw broken
      }
    },
  })
  // terminate() takes effect later (Chromium answered a call made right after it): the client refuses at once.
  return Object.assign(client, {
    worker,
    close() {
      broken ??= failure('EIO', 'file service closed')
      worker.terminate()
    },
  })
}
