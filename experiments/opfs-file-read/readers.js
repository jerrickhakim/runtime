// Experiment-only readers of the production RGFS store format (store-file.js). Each rebuilds the same key index and
// returns { status, body } with freshly owned bytes, or null for a missing key.
const decoder = new TextDecoder()

// Index the RGFS records, reading through `read(at, length)` → Uint8Array.
function indexOf(read, fileSize, stamp) {
  const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength)
  const head = view(read(0, 8)), stampLength = head.getUint32(4, true)
  if (head.getUint32(0, true) !== 0x53464752 || decoder.decode(read(8, stampLength)) !== stamp) throw new Error('Fixture stamp mismatch')
  const index = new Map()
  let end = 8 + stampLength
  while (end + 12 <= fileSize) {
    const header = view(read(end, 12)), keyLength = header.getUint32(0, true), status = header.getUint32(4, true)
    const length = header.getUint32(8, true), at = end + 12 + keyLength
    if (at + length > fileSize) throw new Error('Truncated fixture')
    index.set(decoder.decode(read(end + 12, keyLength)), { at, length, status })
    end = at + length
  }
  return index
}

async function fileHandle(name) {
  return (await navigator.storage.getDirectory()).getFileHandle(name)
}

// The caller owns the file's SyncAccessHandle (the disabled DIRECT_STORE): the file is locked to this thread.
export async function openDirect(name, stamp) {
  const handle = await (await fileHandle(name)).createSyncAccessHandle()
  try {
    const read = (at, length) => {
      const bytes = new Uint8Array(length)
      if (handle.read(bytes, { at }) !== length) throw new Error('Short OPFS read')
      return bytes
    }
    const index = indexOf(read, handle.getSize(), stamp)
    return {
      get(key) { const e = index.get(key); return e ? { status: e.status, body: read(e.at, e.length) } : null },
      close() { handle.close() },
    }
  } catch (error) { handle.close(); throw error }
}

// A File snapshot from getFile(): no lock, so a writer (`holder.js`) can keep the SyncAccessHandle meanwhile.
// `how`: 'sync' (FileReaderSync), 'arrayBuffer' (Blob.arrayBuffer), 'reader' (async FileReader), or 'fresh'
// (a new getFile() for every read, then FileReaderSync: async because getFile() is).
export async function openFile(name, stamp, how) {
  const handle = await fileHandle(name)
  const sync = new FileReaderSync()
  let file = await handle.getFile()
  const readSync = (blob, at, length) => {
    const bytes = new Uint8Array(sync.readAsArrayBuffer(blob.slice(at, at + length)))
    if (bytes.length !== length) throw new Error('Short File read')
    return bytes
  }
  const index = indexOf((at, length) => readSync(file, at, length), file.size, stamp)
  const readers = {
    sync: (e) => readSync(file, e.at, e.length),
    arrayBuffer: async (e) => new Uint8Array(await file.slice(e.at, e.at + e.length).arrayBuffer()),
    reader: (e) => new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(new Uint8Array(reader.result))
      reader.onerror = () => reject(reader.error)
      reader.readAsArrayBuffer(file.slice(e.at, e.at + e.length))
    }),
    fresh: async (e) => { file = await handle.getFile(); return readSync(file, e.at, e.length) },
  }
  const read = readers[how]
  return {
    async: how !== 'sync',
    get(key) {
      const e = index.get(key)
      if (!e) return how === 'sync' ? null : Promise.resolve(null)
      if (how === 'sync') return { status: e.status, body: read(e) }
      return read(e).then((body) => ({ status: e.status, body }))
    },
    close() {},
  }
}
