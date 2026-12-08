// loopback.js's synchronous calls through the page (host.js's relay to the app's `nodeFS` handler), in a real worker
// thread waiting on Atomics: this file plays the page, answering as host.js does into the worker's shared buffer.
// What the page doesn't take, bulk routes, other routes and threads' own ports are checked too.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MessageChannel, Worker } from 'node:worker_threads'

const script = `
  import { parentPort, workerData } from 'node:worker_threads'
  const { loopback, nativeFSPort, transportStats, useNativeFS } = await import(${JSON.stringify(new URL('../src/loopback.js', import.meta.url).href)})
  globalThis.crossOriginIsolated = true
  const xhr = []
  globalThis.XMLHttpRequest = class {
    open(method, target) { this.target = target }
    send() { xhr.push(this.target); this.status = 200; this.response = new TextEncoder().encode('xhr').buffer }
  }
  useNativeFS(workerData.port)
  const text = (bytes) => new TextDecoder().decode(bytes)
  const link = loopback()
  const read = link.send('read', '/a.txt')
  const missing = link.send('stat', '/missing')
  const notTaken = link.send('read', '/big.bin')
  const tree = link.send('tree', '/')
  const written = link.persist('write', '/.next/cache/x', {}, new Uint8Array([1, 2, 3]).subarray(1))
  const other = loopback('http://elsewhere/__repogo/node/fs/').send('read', '/a.txt')
  const child = nativeFSPort()
  parentPort.postMessage({ read: [read.status, text(read.body)], missing: [missing.status, text(missing.body)],
    notTaken: text(notTaken.body), tree: text(tree.body), written, other: text(other.body), xhr, stats: transportStats(),
    child: !!child })
`

// host.js's relay, answering from `files`: an unknown path is a 404 as NodeFS's JSON error, `/big.bin` isn't taken.
function page(port, files, seen) {
  let control = null
  let data = null
  port.on('message', (message) => {
    if (message.type === 'connect') return seen.push('connect')
    if (message.type === 'register') {
      control = new Int32Array(message.shared, 0, 4)
      data = new Uint8Array(message.shared, 16)
      return
    }
    seen.push(`${message.method} ${message.target}${message.body ? ` ${[...message.body].join(',')}` : ''}`)
    const path = new URL(message.target, 'http://site').searchParams.get('path')
    const answer = path === '/big.bin' ? null : path in files ? [200, files[path]] : [404, '{"code":"ENOENT"}']
    if (answer) {
      const bytes = new TextEncoder().encode(answer[1])
      data.set(bytes)
      control[1] = answer[0]
      control[2] = bytes.byteLength
      Atomics.store(control, 0, 1)
    } else Atomics.store(control, 0, 2)
    Atomics.notify(control, 0)
  })
}

test("a worker's sync calls go through the page, and what it doesn't take goes by XHR", async () => {
  const channel = new MessageChannel()
  const seen = []
  page(channel.port1, { '/a.txt': 'from the page', '/.next/cache/x': '' }, seen)
  const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(script)}`), { workerData: { port: channel.port2 }, transferList: [channel.port2] })
  const result = await new Promise((resolve, reject) => {
    worker.once('message', resolve)
    worker.once('error', reject)
  })
  await worker.terminate()
  channel.port1.close()
  assert.deepEqual(result.read, [200, 'from the page'])
  assert.deepEqual(result.missing, [404, '{"code":"ENOENT"}'])
  // Not taken by the page, a bulk route and another origin's routes: XHR.
  assert.equal(result.notTaken, 'xhr')
  assert.equal(result.tree, 'xhr')
  assert.equal(result.other, 'xhr')
  assert.deepEqual(result.xhr, ['/__repogo/node/fs/read?path=%2Fbig.bin', '/__repogo/node/fs/tree?path=%2F',
    'http://elsewhere/__repogo/node/fs/read?path=%2Fa.txt'])
  // A write's bytes reach the page as they were, not the buffer they were cut from.
  assert.equal(result.written, 200)
  assert.ok(seen.includes('POST /__repogo/node/fs/persist/write?path=%2F.next%2Fcache%2Fx 2,3'))
  assert.equal(result.stats.native, 3)
  assert.equal(result.stats.fallback, 1)
  assert.equal(result.stats.xhr, 3)
  // A worker it starts gets a port of its own, connected through the page.
  assert.ok(result.child)
  assert.ok(seen.includes('connect'))
})
