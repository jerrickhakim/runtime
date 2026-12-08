// Experimental RGFS backend: the runtime worker owns the handle, so reads AND writes/flushes run here.
// Uses the same append-only format as store-worker.js; switching modes preserves compatible cached records.
const MAGIC = 0x53464752
const encoder = new TextEncoder(), decoder = new TextDecoder()
const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

export async function openDirectStore({ name, stamp, limit, onFull, onError, storage = navigator.storage }) {
  const file = await (await storage.getDirectory()).getFileHandle(name, { create: true })
  let handle
  for (let tries = 0; ; tries++) {
    try { handle = await file.createSyncAccessHandle(); break } catch (error) {
      if (tries >= 30 || error.name !== 'NoModificationAllowedError') throw error
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  const index = new Map()
  let end = 0, timer = null, full = false, closed = false
  function read(at, length) {
    const bytes = new Uint8Array(length)
    let done = 0
    while (done < length) {
      const count = handle.read(bytes.subarray(done), { at: at + done })
      if (!(count > 0 && count <= length - done)) throw new Error('Short OPFS read')
      done += count
    }
    return bytes
  }
  function write(bytes, at) {
    let done = 0
    while (done < bytes.length) {
      const count = handle.write(bytes.subarray(done), { at: at + done })
      if (!(count > 0 && count <= bytes.length - done)) throw new Error('Short OPFS write')
      done += count
    }
  }
  try {
    const stampBytes = encoder.encode(stamp), fileSize = handle.getSize()
    let reset = true
    if (fileSize >= 8) {
      const head = view(read(0, 8)), length = head.getUint32(4, true)
      if (head.getUint32(0, true) === MAGIC && length === stampBytes.length && 8 + length <= fileSize && decoder.decode(read(8, length)) === stamp) reset = false
    }
    if (reset) {
      handle.truncate(0)
      const head = new Uint8Array(8 + stampBytes.length)
      view(head).setUint32(0, MAGIC, true); view(head).setUint32(4, stampBytes.length, true)
      head.set(stampBytes, 8); write(head, 0); end = head.length
    } else {
      end = 8 + stampBytes.length
      while (end + 12 <= fileSize) {
        const head = view(read(end, 12)), keyLength = head.getUint32(0, true), status = head.getUint32(4, true), length = head.getUint32(8, true)
        const at = end + 12 + keyLength
        if (at + length > fileSize) break
        index.set(decoder.decode(read(end + 12, keyLength)), { at, length, status })
        end = at + length
      }
      if (end < fileSize) handle.truncate(end)
    }
    return {
      reset,
      get bytes() { return end },
      get entries() { return index.size },
      has: key => !closed && index.has(key),
      get(key) {
        const found = !closed && index.get(key)
        return found ? { status: found.status, body: read(found.at, found.length) } : null
      },
      put(key, { status, body }) {
        if (closed || index.has(key)) return
        const keyBytes = encoder.encode(key)
        if (end + 12 + keyBytes.length + body.length > limit) {
          if (!full) onFull?.({ bytes: end, entries: index.size, limit })
          full = true; return
        }
        const head = new Uint8Array(12 + keyBytes.length)
        view(head).setUint32(0, keyBytes.length, true); view(head).setUint32(4, status, true); view(head).setUint32(8, body.length, true)
        head.set(keyBytes, 12)
        write(head, end); write(body, end + head.length)
        index.set(key, { at: end + head.length, length: body.length, status })
        end += head.length + body.length
        clearTimeout(timer)
        timer = setTimeout(() => { try { handle.flush() } catch (error) { onError?.(error) } }, 1000)
      },
      close() {
        if (closed) return
        closed = true; clearTimeout(timer)
        try { handle.flush() } finally { handle.close() }
      },
    }
  } catch (error) {
    try { handle.close() } catch {}
    throw error
  }
}
