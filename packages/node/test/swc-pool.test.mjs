import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installSWCPool } from '../app/swc-pool.js'

const empty = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]) // the smallest valid WebAssembly module

function fixture({ installed = true } = {}) {
  const calls = []
  const binding = {
    transform: async (source) => { calls.push(source); return { code: `main:${source}` } },
    transformSync: (source) => ({ code: `sync:${source}` }),
  }
  const wasmPath = '/node_modules/next/wasm/@next/swc-wasm-nodejs/wasm.js'
  const require = (name) => {
    if (name === 'fs') return { readFileSync: (path) => `glue for ${path}` }
    if (name !== wasmPath || !installed) throw Object.assign(new Error('missing'), { code: 'MODULE_NOT_FOUND' })
    new WebAssembly.Module(empty) // as the glue does when it loads
    return binding
  }
  require.resolve = (name) => {
    if (name === 'next/package.json') return '/node_modules/next/package.json'
    throw Object.assign(new Error('missing'), { code: 'MODULE_NOT_FOUND' })
  }
  return { runtime: { require }, binding, calls, wasmPath }
}

// A worker that answers in a later task, as a real one does, or fails to start.
function fakeWorkers({ fails = false } = {}) {
  const made = []
  const createWorker = () => {
    const worker = { messages: [], onmessage: null, onerror: null }
    worker.postMessage = (data) => {
      worker.messages.push(data)
      setImmediate(() => {
        if (data.type === 'init') return worker.onmessage({ data: fails ? { type: 'failed', error: 'no memory' } : { type: 'ready' } })
        worker.onmessage({ data: { id: data.id, result: { code: `worker${made.indexOf(worker)}:${data.source}` }, ms: 2 } })
      })
    }
    made.push(worker)
    return worker
  }
  return { made, createWorker }
}

test('async transforms go to the least busy worker; sync ones stay', async () => {
  const { runtime, binding, calls, wasmPath } = fixture()
  const { made, createWorker } = fakeWorkers()
  const logs = []
  assert.equal(installSWCPool(runtime, { size: 2, createWorker, log: (line) => logs.push(line), setTimer() {} }), true)
  assert.equal(made.length, 2)
  for (const worker of made) {
    assert.equal(worker.messages[0].type, 'init')
    assert.equal(worker.messages[0].glue, `glue for ${wasmPath}`)
    assert.ok(worker.messages[0].module instanceof WebAssembly.Module)
  }
  const results = await Promise.all([binding.transform('a', {}), binding.transform('b', {}), binding.transform('c', {})])
  assert.deepEqual(results.map((one) => one.code), ['worker0:a', 'worker1:b', 'worker0:c'])
  assert.equal(binding.transformSync('d').code, 'sync:d')
  assert.deepEqual(calls, [])
  assert.match(logs.find((line) => line.includes('"swc-pool"')), /"when":"first"/)
})

test('with a cache, a transform seen before is answered from it, and new ones are kept', async () => {
  const { runtime, binding, wasmPath } = fixture()
  runtime.require.resolve = (name) => name === 'next/package.json' ? '/node_modules/next/package.json' : (() => { throw Object.assign(new Error('missing'), { code: 'MODULE_NOT_FOUND' }) })()
  const inner = runtime.require
  runtime.require = (name) => name === 'next/package.json' ? { version: '16.0.0' } : inner(name)
  runtime.require.resolve = (name) => name === 'next/package.json' ? '/node_modules/next/package.json' : (() => { throw Object.assign(new Error('missing'), { code: 'MODULE_NOT_FOUND' }) })()
  const kept = new Map()
  const cache = { get: (key) => kept.get(key), set: (key, value) => kept.set(key, value) }
  const { made, createWorker } = fakeWorkers()
  const logs = []
  installSWCPool(runtime, { size: 1, createWorker, cache, log: (line) => logs.push(line), setTimer() {} })
  assert.equal((await binding.transform('a', { filename: 'a.js' })).code, 'worker0:a')
  assert.equal(kept.size, 1)
  const [key] = kept.keys()
  assert.match(key, /^swc-transform 1 16\.0\.0 1 [0-9a-f]{16} [0-9a-f]{16}$/)
  assert.equal(made[0].messages.length, 2) // init and one transform
  assert.equal((await binding.transform('a', { filename: 'a.js' })).code, 'worker0:a')
  assert.equal(made[0].messages.length, 2) // the hit sent nothing
  assert.equal((await binding.transform('a', { filename: 'b.js' })).code, 'worker0:a')
  assert.equal(made[0].messages.length, 3) // other options: a miss
  assert.equal(kept.size, 2)
  void wasmPath
})

test('a worker that fails to start sends its calls and later ones to the runtime thread', async () => {
  const { runtime, binding, calls } = fixture()
  const { createWorker } = fakeWorkers({ fails: true })
  const logs = []
  installSWCPool(runtime, { size: 2, createWorker, log: (line) => logs.push(line), setTimer() {} })
  assert.equal((await binding.transform('a', {})).code, 'main:a')
  assert.equal((await binding.transform('b', {})).code, 'main:b')
  assert.deepEqual(calls, ['a', 'b'])
  assert.ok(logs.some((line) => line.includes('SWC pool: failed (no memory)')))
})

test('no WebAssembly SWC leaves the binding alone', () => {
  const { runtime } = fixture({ installed: false })
  const { made, createWorker } = fakeWorkers()
  assert.equal(installSWCPool(runtime, { createWorker, log() {} }), false)
  assert.equal(made.length, 0)
})

test('with native, async transforms go to the app as JSON and start no workers; a call that fails falls back', async () => {
  const { runtime, binding, calls } = fixture()
  const { made, createWorker } = fakeWorkers()
  const sent = []
  let reachable = true
  const native = async (source, optionsJSON) => {
    sent.push([source, optionsJSON])
    if (!reachable) return { failed: 'no handler' }
    if (source === 'bad') return { error: 'Syntax Error', ms: 1 }
    return { json: JSON.stringify({ code: `native:${source}`, map: null }), ms: 3 }
  }
  const logs = []
  assert.equal(installSWCPool(runtime, { size: 2, createWorker, native, log: (line) => logs.push(line), setTimer() {} }), true)
  assert.equal(made.length, 0)
  assert.equal((await binding.transform('a', { filename: 'a.ts' })).code, 'native:a')
  assert.deepEqual(sent[0], ['a', '{"filename":"a.ts"}'])
  await assert.rejects(binding.transform('bad', {}), /Syntax Error/)
  assert.match(logs.find((line) => line.includes('"swc-pool"')), /"workerMS":3/)
  reachable = false
  assert.equal((await binding.transform('b', {})).code, 'main:b')
  assert.equal((await binding.transform('c', {})).code, 'main:c')
  assert.deepEqual(calls, ['b', 'c'])
  assert.ok(logs.some((line) => line.includes('failed (native SWC: no handler)')))
})
