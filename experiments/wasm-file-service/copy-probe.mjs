// bun experiments/wasm-file-service/copy-probe.mjs — exploratory: is copying into/out of shared memory itself slow?
// In a cross-origin-isolated worker: Uint8Array.set and slice of 1 MiB with a private ArrayBuffer vs a
// SharedArrayBuffer (and a shared WebAssembly.Memory), median of 15 batches of 200.
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
const repo = resolve(import.meta.dirname, '../..')
const worker = `
const n = 1 << 20, src = new Uint8Array(n).fill(7), results = {}
const kinds = { private: new ArrayBuffer(n), shared: new SharedArrayBuffer(n), wasmShared: new WebAssembly.Memory({ initial: 16, maximum: 16, shared: true }).buffer }
const median = (a) => a.sort((x, y) => x - y)[a.length >> 1]
for (const [kind, buffer] of Object.entries(kinds)) {
  const view = new Uint8Array(buffer, 0, n)
  for (const [op, fn] of Object.entries({ setInto: () => view.set(src), sliceOut: () => view.slice(0, n) })) {
    const samples = []
    for (let s = 0; s < 15; s++) { const t = performance.now(); for (let i = 0; i < 200; i++) fn(); samples.push((performance.now() - t) * 1000 / 200) }
    results[kind + ' ' + op + ' 1 MiB (µs)'] = +median(samples).toFixed(1)
  }
}
postMessage(results)`
const page = `<script>const w = new Worker(URL.createObjectURL(new Blob([${JSON.stringify(worker)}], { type: 'text/javascript' }))); window.result = new Promise((r) => (w.onmessage = (e) => r(e.data)))</script>`
const server = createServer((req, res) => res.writeHead(200, { 'Content-Type': 'text/html', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }).end(page))
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const { chromium, webkit } = createRequire(join(repo, 'apps/demo/package.json'))('@playwright/test')
for (const [name, engine] of Object.entries({ chromium, webkit })) {
  const browser = await engine.launch()
  for (let round = 0; round < 2; round++) {
    const p = await browser.newPage()
    await p.goto(`http://127.0.0.1:${server.address().port}/`)
    console.log(name, browser.version(), round, JSON.stringify(await p.evaluate(() => window.result)))
    await p.close()
  }
  await browser.close()
}
server.close()
