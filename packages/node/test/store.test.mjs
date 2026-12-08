// The OPFS store (app/store.js, app/store-worker.js) under Node: the layer with a backend in memory, and the file
// worker with an in-memory stand-in for OPFS, so its file format, stamp and recovery are checked without a browser.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isStored, stampOf, storeLayer } from '../app/store.js'

const text = (body) => new TextDecoder().decode(body)
const bytes = (value) => new TextEncoder().encode(value)

function memoryBackend() {
  const kept = new Map()
  return { kept, ready: () => true, has: (key) => kept.has(key), get: (key) => kept.get(key) ?? null,
    put: (key, response) => kept.set(key, { status: response.status, body: response.body.slice() }) }
}

test('only answers about installed packages are kept', () => {
  assert.equal(isStored('pack', '/node_modules/react'), true)
  assert.equal(isStored('list', '/node_modules'), false)
  assert.equal(isStored('read', '/node_modules/.vite/deps/react.js'), false)
  assert.equal(isStored('read', '/node_modules/.repogo-install.json'), false)
  assert.equal(isStored('pack', '/node_modules/.pnpm/react@19.0.0/node_modules/react'), true)
  assert.equal(isStored('read', '/app/node_modules/next/dist/x.js'), true)
  assert.equal(isStored('read', '/src/page.tsx'), false)
  assert.equal(isStored('stat', '/node_modules/react/package.json'), false)
  assert.equal(isStored('tree-light', '/'), false)
  assert.equal(isStored('read', '/node_modules/.cache/repogo/fetched.json'), false)
})

test("the stamp follows RepoGo's install record, not node_modules' own time; without a record, node_modules", async () => {
  const times = { '/package-lock.json': 1, '/node_modules': 10, '/node_modules/.repogo-install.json': 5 }
  const link = { sendAsync: async (op, path) => path in times
    ? { status: 200, body: bytes(JSON.stringify({ size: 1, mtimeMs: times[path] })) } : { status: 404, body: bytes('') } }
  const first = await stampOf(link)
  times['/node_modules'] = 11 // a tool's folder made beside the packages
  assert.equal(await stampOf(link), first)
  times['/node_modules/.repogo-install.json'] = 6 // an install
  assert.notEqual(await stampOf(link), first)
  delete times['/node_modules/.repogo-install.json']
  const unrecorded = await stampOf(link)
  times['/node_modules'] = 12
  assert.notEqual(await stampOf(link), unrecorded)
})

test('a kept answer is read from the store; anything else, and failures, go to the routes', () => {
  const asked = []
  const routes = { send(op, path) {
    asked.push(`${op} ${path}`)
    return path.includes('missing') ? { status: 404, body: bytes('{}') } : { status: 200, body: bytes(`${op} ${path}`) }
  } }
  const backend = memoryBackend()
  const first = storeLayer(routes, backend)
  assert.equal(text(first.send('pack', '/node_modules/react').body), 'pack /node_modules/react')
  first.send('read', '/src/page.tsx')
  first.send('pack', '/node_modules/missing')
  assert.deepEqual([...backend.kept.keys()], ['pack /node_modules/react'])

  asked.length = 0
  const stats = { hits: 0, hitBytes: 0, hitMS: 0, puts: 0, putBytes: 0 }
  const second = storeLayer(routes, backend, stats)
  assert.equal(text(second.send('pack', '/node_modules/react').body), 'pack /node_modules/react')
  second.send('pack', '/node_modules/missing')
  assert.deepEqual(asked, ['pack /node_modules/missing'])
  assert.equal(stats.hits, 1)
})

test('a batch asks the routes only for what the store lacks, and answers in order', () => {
  const backend = memoryBackend()
  backend.put('pack /node_modules/a', { status: 200, body: bytes('a') })
  const batches = []
  const layer = storeLayer({ batch(requests) {
    batches.push(requests)
    return requests.map(([, path]) => ({ status: 200, body: bytes(path.slice(-1)) }))
  } }, backend)
  const answers = layer.batch([['pack', '/node_modules/a'], ['pack', '/node_modules/b'], ['tree', '/node_modules/c']])
  assert.deepEqual(answers.map((one) => text(one.body)), ['a', 'b', 'c'])
  assert.deepEqual(batches, [[['pack', '/node_modules/b'], ['tree', '/node_modules/c']]])
  assert.ok(backend.kept.has('tree /node_modules/c'))
  // All kept: no round trip at all.
  layer.batch([['pack', '/node_modules/b']])
  assert.equal(batches.length, 1)
})

// One OPFS file in memory, with SyncAccessHandle's locking.
function fakeOPFS() {
  const files = new Map()
  const locked = new Set()
  return { files, storage: { getDirectory: async () => ({ getFileHandle: async (name) => ({
    createSyncAccessHandle: async () => {
      if (locked.has(name)) throw Object.assign(new Error('locked'), { name: 'NoModificationAllowedError' })
      locked.add(name)
      if (!files.has(name)) files.set(name, new Uint8Array(0))
      const grow = (size) => {
        const now = files.get(name)
        if (now.length >= size) return now
        const bigger = new Uint8Array(size)
        bigger.set(now)
        files.set(name, bigger)
        return bigger
      }
      return {
        getSize: () => files.get(name).length,
        read: (into, { at }) => {
          const from = files.get(name).subarray(at, at + into.length)
          into.set(from)
          return from.length
        },
        write: (from, { at }) => grow(at + from.length).set(from, at),
        truncate: (size) => files.set(name, files.get(name).slice(0, size)),
        flush() {},
        close: () => locked.delete(name),
      }
    },
  }) }) } }
}

let loads = 0
// What the file workers post, in order: they share Node's one global scope.
const inbox = []
const settle = async () => { for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setTimeout(resolve, 0)) }
// The first message of `type` posted, once it is.
async function next(type) {
  for (let turn = 0; turn < 100; turn++) {
    const at = inbox.findIndex((one) => one.type === type)
    if (at >= 0) return inbox.splice(at, 1)[0]
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`nothing posted a ${type}`)
}

// A fresh store-worker.js, as a new page's would be.
async function fileWorker(opfs) {
  globalThis.self = globalThis
  globalThis.postMessage = (message) => inbox.push(message)
  Object.defineProperty(globalThis, 'navigator', { value: { storage: opfs.storage }, configurable: true })
  await import(`../app/store-worker.js?load=${loads++}`)
  const onmessage = globalThis.onmessage
  const shared = new SharedArrayBuffer(16 + 64)
  const control = new Int32Array(shared, 0, 4)
  const data = new Uint8Array(shared, 16)
  return {
    send: (message) => onmessage({ data: message }),
    open: (stamp, limit) => onmessage({ data: { type: 'open', name: 'store.bin', stamp, shared, chunk: 64, limit } }),
    // A get as the runtime makes it: the parts, until the whole body is in.
    async get(key) {
      const parts = []
      let offset = 0
      for (;;) {
        Atomics.store(control, 0, 0)
        onmessage({ data: { type: 'get', key, offset } })
        await settle()
        if (!control[1]) return null
        parts.push(...data.slice(0, control[3]))
        offset += control[3]
        if (offset >= control[2]) return { status: control[1], body: Uint8Array.from(parts) }
      }
    },
  }
}

test('the file worker keeps answers across pages, in parts when big, and starts again when the stamp changes', async () => {
  const opfs = fakeOPFS()
  const first = await fileWorker(opfs)
  first.open('stamp 1')
  assert.deepEqual(await next('opened'), { type: 'opened', keys: [], bytes: 8 + 7, reset: true })
  const big = Uint8Array.from({ length: 150 }, (_, index) => index)
  first.send({ type: 'put', key: 'pack /node_modules/a', status: 200, body: big })
  assert.deepEqual(await next('written'), { type: 'written', key: 'pack /node_modules/a' })
  first.send({ type: 'put', key: 'tree /node_modules/b', status: 200, body: bytes('b') })
  await next('written')
  assert.deepEqual((await first.get('pack /node_modules/a')).body, big)
  assert.equal(await first.get('pack /node_modules/missing'), null)

  // A second page can't open the file until the first lets go of it.
  const blocked = await fileWorker(opfs)
  blocked.open('stamp 1')
  await settle()
  assert.equal(inbox.length, 0)
  first.send({ type: 'close' })
  await next('closed')
  assert.deepEqual((await next('opened')).keys, ['pack /node_modules/a', 'tree /node_modules/b'])
  assert.equal(text((await blocked.get('tree /node_modules/b')).body), 'b')
  blocked.send({ type: 'close' })
  await next('closed')

  // A record cut short is dropped; the ones before it stay.
  const file = opfs.files.get('store.bin')
  opfs.files.set('store.bin', file.slice(0, file.length - 1))
  const cut = await fileWorker(opfs)
  cut.open('stamp 1')
  assert.deepEqual((await next('opened')).keys, ['pack /node_modules/a'])
  cut.send({ type: 'close' })
  await next('closed')

  const changed = await fileWorker(opfs)
  changed.open('stamp 2')
  const opened = await next('opened')
  assert.deepEqual([opened.keys, opened.reset], [[], true])
})

test('the file stops growing at its limit: what it holds stays readable, and it says so once', async () => {
  const opfs = fakeOPFS()
  const store = await fileWorker(opfs)
  // The header (15 bytes) and one 50-byte answer fit in 120 bytes; a second doesn't.
  store.open('stamp 1', 120)
  await next('opened')
  store.send({ type: 'put', key: 'pack /node_modules/a', status: 200, body: new Uint8Array(50) })
  await next('written')
  store.send({ type: 'put', key: 'pack /node_modules/b', status: 200, body: new Uint8Array(50) })
  assert.deepEqual(await next('full'), { type: 'full', bytes: 15 + 12 + 20 + 50, entries: 1 })
  store.send({ type: 'put', key: 'pack /node_modules/c', status: 200, body: new Uint8Array(50) })
  await settle()
  assert.deepEqual(inbox, [])
  assert.equal((await store.get('pack /node_modules/a')).body.length, 50)
  assert.equal(await store.get('pack /node_modules/b'), null)
  store.send({ type: 'close' })
  await next('closed')
})

// DIRECT_STORE: the runtime's thread owns the file (store-file.js), with no file worker.
async function directStore(opfs, options = {}) {
  Object.defineProperty(globalThis, 'navigator', { value: { storage: opfs.storage }, configurable: true })
  globalThis.FileSystemSyncAccessHandle ??= class {}
  const { opfsStore } = await import('../app/store.js')
  const logs = []
  const store = opfsStore({ direct: true, log: (line) => logs.push(line), createWorker: () => { throw new Error('no file worker in direct mode') }, ...options })
  const link = { sendAsync: async () => ({ status: 404, body: bytes('{}') }) }
  await store.open(link)
  return { store, logs }
}

test('direct: answers are read on this thread, kept across pages once written, and a cut record is dropped', async () => {
  const opfs = fakeOPFS()
  const { store, logs } = await directStore(opfs)
  assert.match(logs[0], /"open":true,"direct":true,"entries":0/)
  const asked = []
  const big = Uint8Array.from({ length: 150 }, (_, index) => index)
  const layer = store.wrap({ send(op, path) { asked.push(path); return { status: 200, body: path.endsWith('a') ? big : bytes('b') } } })
  layer.send('pack', '/node_modules/a')
  layer.send('tree', '/node_modules/b')
  // Queued until the thread is idle, then readable.
  assert.equal(layer.cheap('pack', '/node_modules/a'), false)
  await settle()
  assert.equal(layer.cheap('pack', '/node_modules/a'), true)
  assert.deepEqual(layer.send('pack', '/node_modules/a').body, big)
  assert.deepEqual(asked, ['/node_modules/a', '/node_modules/b'])
  assert.equal(store.report().hits, 1)

  // A second page waits for the first to let go of the file, then has both answers.
  const second = directStore(opfs)
  await settle()
  await store.close()
  const { store: again } = await second
  const reopened = again.wrap({ send() { throw new Error('should be kept') } })
  assert.equal(text(reopened.send('tree', '/node_modules/b').body), 'b')
  assert.deepEqual(reopened.send('pack', '/node_modules/a').body, big)
  // Closing writes what's still queued.
  again.keep('loader /src/x.ts', { status: 200, body: bytes('rewritten') })
  await again.close()

  const file = opfs.files.get('fs-store.bin')
  opfs.files.set('fs-store.bin', file.slice(0, file.length - 1))
  const { store: cut, logs: cutLogs } = await directStore(opfs)
  assert.match(cutLogs[0], /"entries":2/)
  assert.equal(cut.kept('loader /src/x.ts'), null)
  await cut.close()
})

test('direct: the file stops growing at its limit and says so once; without OPFS it is off', async () => {
  const opfs = fakeOPFS()
  const { store, logs } = await directStore(opfs, { limit: 8 + 50 + 12 + 20 + 50 })
  for (const name of ['a', 'b', 'c']) store.keep(`pack /node_modules/${name}`, { status: 200, body: new Uint8Array(50) })
  await settle()
  assert.equal(store.kept('pack /node_modules/a').body.length, 50)
  assert.equal(store.kept('pack /node_modules/b'), null)
  assert.equal(logs.filter((line) => line.includes('"full":true')).length, 1)
  await store.close()

  const handle = globalThis.FileSystemSyncAccessHandle
  delete globalThis.FileSystemSyncAccessHandle
  const { opfsStore } = await import('../app/store.js')
  const off = []
  const none = opfsStore({ direct: true, log: (line) => off.push(line) })
  await none.open({ sendAsync: async () => ({ status: 404, body: bytes('{}') }) })
  assert.match(off[0], /"open":false,"direct":true/)
  assert.equal(none.kept('pack /node_modules/a'), null)
  globalThis.FileSystemSyncAccessHandle = handle
})
