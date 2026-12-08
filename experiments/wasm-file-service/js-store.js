// Variant 2b: the Rust store's algorithm in JS (control for Rust execution). Power-of-two blocks; an append that
// outgrows its block moves to one at least twice as large; an overwrite keeps its block unless it's more than twice
// what it needs. Same ownership: writes copy in, reads copy out. Unbounded (no memory budget), unlike the WASM store.
import { failure } from './protocol.js'

const encoder = new TextEncoder()
const blockFor = (n) => 2 ** Math.ceil(Math.log2(Math.max(n, 16)))

export function jsStore() {
  let files = new Map() // path → { bytes: Uint8Array block, length }
  function put(name, data, append) {
    let file = files.get(name)
    if (!file) files.set(name, (file = { bytes: null, length: 0 }))
    const start = append ? file.length : 0
    const need = start + data.length
    const capacity = file.bytes?.length ?? 0
    const keep = need <= capacity && (append || capacity <= 2 * Math.max(need, 16))
    if (!keep) {
      if (need === 0) file.bytes = null
      else {
        const block = new Uint8Array(blockFor(append ? Math.max(need, 2 * capacity) : need))
        if (start) block.set(file.bytes.subarray(0, start))
        file.bytes = block
      }
    }
    if (data.length) file.bytes.set(data, start)
    file.length = need
  }
  function find(name) {
    const file = files.get(name)
    if (!file) throw failure('ENOENT')
    return file
  }
  return {
    kind: 'js-growth',
    write: (name, data) => put(name, data, false),
    append: (name, data) => put(name, data, true),
    writeString: (name, text, append = false) => put(name, encoder.encode(text), append),
    read(name) {
      const file = find(name)
      return file.bytes ? file.bytes.slice(0, file.length) : new Uint8Array(0)
    },
    stat: (name) => find(name).length,
    reset() {
      files = new Map()
    },
    accounted() {
      let capacity = 0
      for (const file of files.values()) capacity += file.bytes?.length ?? 0
      return { capacity, files: files.size }
    },
  }
}

// Variants 1 and 2: the runtime's own memory layer (files.js over memory.js), the shipped or the patched build.
export function runtimeStore({ files, answerValue }, kind) {
  const encoder = new TextEncoder()
  let tree = files({})
  function send(op, name, data) {
    let response = tree.send(op, name, data)
    // memory.js wants a file's folder to exist; the WASM and minimal JS stores have no folders. The folder is made
    // on the first write into it only, and included in the time.
    if (response.status !== 200 && op === 'write' && answerValue(response).code === 'ENOENT') {
      tree.send('mkdir', name.slice(0, name.lastIndexOf('/')) || '/', { recursive: true })
      response = tree.send(op, name, data)
    }
    if (response.status !== 200) throw failure(answerValue(response).code ?? 'EIO')
    return response
  }
  return {
    kind,
    write: (name, data) => void send('write', name, { bytes: data }),
    append: (name, data) => void send('write', name, { bytes: data, append: true }),
    writeString: (name, text, append = false) => void send('write', name, { bytes: encoder.encode(text), append }),
    read: (name) => send('read', name).body,
    stat: (name) => answerValue(send('stat', name)).size,
    reset() {
      tree = files({})
    },
    accounted: () => ({}),
  }
}
