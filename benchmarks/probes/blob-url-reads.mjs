// node benchmarks/probes/blob-url-reads.mjs: exploratory probe (finding `blob-url-reads`). Is reading a file's bytes
// through a URL.createObjectURL blob URL faster than the runtime's transports? In a worker, as the runtime reads,
// per file size: sync XHR of a blob URL, of an HTTP route (this Node server, standing in for Swift's loopback
// route), FileReaderSync of the Blob itself, and a SharedArrayBuffer + Atomics.wait copy from a holder worker (the
// shape of store.js's OPFS reads); then the async forms (fetch of each URL, blob.arrayBuffer()) and the cost of
// making the Blob and its URL. µs per read, median of 7 batches, in Chromium and WebKit (Playwright's).
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(new URL('../../apps/demo/package.json', import.meta.url))
const { chromium, webkit } = require('playwright')

const sizes = [4 << 10, 64 << 10, 1 << 20]
const files = new Map(sizes.map((size) => [size, randomBytes(size)]))

const page = `<!doctype html><script type="module">
const sizes = ${JSON.stringify(sizes)}
window.go = async () => {
  const files = {}
  for (const size of sizes) files[size] = new Uint8Array(await (await fetch('/file/' + size)).arrayBuffer())
  // The holder answers a read by copying its bytes into the shared buffer.
  const control = new Int32Array(new SharedArrayBuffer(16))
  const data = new SharedArrayBuffer(Math.max(...sizes))
  const holder = new Worker('/holder.js')
  holder.postMessage({ files, control, data })
  const blobs = Object.fromEntries(sizes.map((size) => [size, new Blob([files[size]])]))
  const urls = Object.fromEntries(sizes.map((size) => [size, URL.createObjectURL(blobs[size])]))
  const reader = new Worker('/reader.js')
  return new Promise((resolve, reject) => {
    reader.onmessage = (event) => resolve(event.data)
    reader.onerror = (event) => reject(new Error(event.message))
    reader.postMessage({ sizes, files, blobs, urls, control, data })
  })
}
</script>`

const holder = `onmessage = ({ data: { files, control, data } }) => {
  const bytes = new Uint8Array(data)
  for (;;) {
    Atomics.wait(control, 0, 0)
    const size = control[1]
    bytes.set(files[size])
    control[2] = size
    Atomics.store(control, 0, 0)
    Atomics.store(control, 3, 1)
    Atomics.notify(control, 3)
  }
}`

const reader = `onmessage = async ({ data: { sizes, files, blobs, urls, control, data } }) => {
  const time = async (n, fn) => {
    for (let i = 0; i < Math.min(n, 20); i++) await fn()
    const samples = []
    for (let s = 0; s < 7; s++) {
      const t = performance.now()
      for (let i = 0; i < n; i++) { const r = fn(); if (r && r.then) await r }
      samples.push((performance.now() - t) * 1000 / n)
    }
    samples.sort((a, b) => a - b)
    return { median: +samples[3].toFixed(2), min: +samples[0].toFixed(2), max: +samples[6].toFixed(2) }
  }
  const check = (size, got) => {
    const want = files[size]
    if (got.length !== want.length || got[0] !== want[0] || got[got.length - 1] !== want[want.length - 1]) throw new Error('wrong bytes')
    return got
  }
  const xhr = (url) => { const r = new XMLHttpRequest(); r.open('GET', url, false); r.responseType = 'arraybuffer'; r.send(); return new Uint8Array(r.response) }
  const shared = new Uint8Array(data)
  const viaSAB = (size) => {
    control[1] = size
    Atomics.store(control, 3, 0)
    Atomics.store(control, 0, 1)
    Atomics.notify(control, 0)
    Atomics.wait(control, 3, 0)
    return shared.slice(0, control[2])
  }
  const sync = new FileReaderSync()
  const results = {}
  for (const size of sizes) {
    const n = size >= 1 << 20 ? 30 : 200
    const bytes = files[size]
    results[size] = {
      'sync: XHR blob URL': await time(n, () => check(size, xhr(urls[size]))),
      'sync: XHR http route': await time(n, () => check(size, xhr('/file/' + size))),
      'sync: FileReaderSync Blob': await time(n, () => check(size, new Uint8Array(sync.readAsArrayBuffer(blobs[size])))),
      'sync: SAB + Atomics.wait': await time(n, () => check(size, viaSAB(size))),
      'async: fetch blob URL': await time(n, async () => check(size, new Uint8Array(await (await fetch(urls[size])).arrayBuffer()))),
      'async: fetch http route': await time(n, async () => check(size, new Uint8Array(await (await fetch('/file/' + size)).arrayBuffer()))),
      'async: blob.arrayBuffer()': await time(n, async () => check(size, new Uint8Array(await blobs[size].arrayBuffer()))),
      'make: new Blob + createObjectURL + revoke': await time(n, () => URL.revokeObjectURL(URL.createObjectURL(new Blob([bytes])))),
    }
  }
  postMessage(results)
}`

const isolated = { 'cross-origin-opener-policy': 'same-origin', 'cross-origin-embedder-policy': 'require-corp' }
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname
  if (path.startsWith('/file/')) {
    res.writeHead(200, { ...isolated, 'content-type': 'application/octet-stream', 'cache-control': 'no-store' })
    return res.end(files.get(Number(path.slice(6))))
  }
  const body = { '/': page, '/holder.js': holder, '/reader.js': reader }[path]
  if (body === undefined) return res.writeHead(404).end()
  res.writeHead(200, { ...isolated, 'content-type': path === '/' ? 'text/html' : 'text/javascript', 'cache-control': 'no-store' })
  res.end(body)
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`

const out = {}
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch()
  const tab = await browser.newPage()
  await tab.goto(origin + '/')
  if (!(await tab.evaluate(() => crossOriginIsolated))) throw new Error(`${engine.name()}: not cross-origin isolated`)
  out[`${engine.name()} ${browser.version()}`] = await tab.evaluate(() => window.go())
  await browser.close()
}
server.close()
console.log(JSON.stringify(out, null, 2))
