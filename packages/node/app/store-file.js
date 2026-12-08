// The OPFS store's file (store.js), on a SyncAccessHandle: one format, used by the file worker (store-worker.js) and,
// with DIRECT_STORE, by the runtime's own thread. A handle locks its file, so only one of them holds it at a time.
// The file: "RGFS", the stamp's length and the stamp, then records: key length, status and body length (4 bytes
// each, little-endian), the key, the body. A record cut short (the page ended mid-write) is dropped at open.
const MAGIC = 0x53464752 // "RGFS"
const encoder = new TextEncoder()
const decoder = new TextDecoder()

// Opens `name` in OPFS, starting it again when its stamp isn't `stamp`; up to `limit` bytes.
export async function openStoreFile(name, stamp, limit = Infinity) {
  const file = await (await navigator.storage.getDirectory()).getFileHandle(name, { create: true })
  // The last page's handle may not be let go of yet.
  let handle
  for (let tries = 0; ; tries++) {
    try {
      handle = await file.createSyncAccessHandle()
      break
    } catch (error) {
      if (tries >= 30 || error.name !== 'NoModificationAllowedError') throw error
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }
  try {
    return storeFile(handle, stamp, limit)
  } catch (error) {
    handle.close()
    throw error
  }
}

function storeFile(handle, stamp, limit) {
  const index = new Map() // key → { at: where its body starts, length, status }
  const read = (at, length) => {
    const bytes = new Uint8Array(length)
    handle.read(bytes, { at })
    return bytes
  }
  const stampBytes = encoder.encode(stamp)
  const fileSize = handle.getSize()
  let end
  let reset = true
  if (fileSize >= 8) {
    const head = read(0, 8)
    const length = view(head).getUint32(4, true)
    if (view(head).getUint32(0, true) === MAGIC && 8 + length <= fileSize && decoder.decode(read(8, length)) === stamp) reset = false
  }
  if (reset) {
    handle.truncate(0)
    const head = new Uint8Array(8 + stampBytes.length)
    view(head).setUint32(0, MAGIC, true)
    view(head).setUint32(4, stampBytes.length, true)
    head.set(stampBytes, 8)
    handle.write(head, { at: 0 })
    end = head.length
  } else {
    end = 8 + stampBytes.length
    while (end + 12 <= fileSize) {
      const head = view(read(end, 12))
      const keyLength = head.getUint32(0, true)
      const status = head.getUint32(4, true)
      const length = head.getUint32(8, true)
      const at = end + 12 + keyLength
      if (at + length > fileSize) break
      index.set(decoder.decode(read(end + 12, keyLength)), { at, length, status })
      end = at + length
    }
    if (end < fileSize) handle.truncate(end)
  }
  let full = false
  return {
    reset,
    keys: () => [...index.keys()],
    bytes: () => end,
    entries: () => index.size,
    has: (key) => index.has(key),
    // A record's { status, length }, or null.
    find(key) {
      const found = index.get(key)
      return found ? { status: found.status, length: found.length } : null
    },
    // Reads `into.length` bytes of `key`'s body from `offset`.
    readInto(key, into, offset = 0) {
      handle.read(into, { at: index.get(key).at + offset })
    },
    // Appends a record: 'written', 'kept' (already there) or 'full' (past the limit, not written).
    append(key, status, body) {
      if (index.has(key)) return 'kept'
      const keyBytes = encoder.encode(key)
      if (end + 12 + keyBytes.length + body.length > limit) {
        if (full) return 'over'
        full = true
        return 'full'
      }
      const head = new Uint8Array(12 + keyBytes.length)
      view(head).setUint32(0, keyBytes.length, true)
      view(head).setUint32(4, status, true)
      view(head).setUint32(8, body.length, true)
      head.set(keyBytes, 12)
      handle.write(head, { at: end })
      handle.write(body, { at: end + head.length })
      index.set(key, { at: end + head.length, length: body.length, status })
      end += head.length + body.length
      return 'written'
    },
    flush: () => handle.flush(),
    close() {
      handle.flush()
      handle.close()
    },
  }
}

function view(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}
