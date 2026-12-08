import { createRequire } from 'node:module'
const { chromium, webkit } = createRequire(new URL('../../apps/demo/package.json', import.meta.url))('@playwright/test')
const code = `
const ch = new MessageChannel(); const q = new Map(); let id = 0
ch.port1.onmessage = ({ data }) => { const f = q.get(data); q.delete(data); f() }
const viaChannel = (f) => { q.set(++id, f); ch.port2.postMessage(id) }
// one channel message per batch of queued immediates
let batch = [], posted = false
const ch2 = new MessageChannel()
ch2.port1.onmessage = () => { const run = batch; batch = []; posted = false; for (const f of run) f() }
const viaBatch = (f) => { batch.push(f); if (!posted) { posted = true; ch2.port2.postMessage(0) } }
const viaTimeout = (f) => setTimeout(f, 0)
const seq = async (fn, n) => { const t = performance.now(); for (let i = 0; i < n; i++) await new Promise((r) => fn(r)); return +((performance.now() - t) * 1000 / n).toFixed(2) }
const burst = async (fn, n, k) => { const t = performance.now(); for (let j = 0; j < n; j++) await new Promise((r) => { let c = 0; for (let i = 0; i < k; i++) fn(() => { if (++c === k) r() }) }); return +((performance.now() - t) * 1000 / n).toFixed(1) }
;(async () => {
  const out = {}
  for (const [name, fn] of [['channel', viaChannel], ['batch', viaBatch], ['timeout', viaTimeout], ['channel', viaChannel], ['batch', viaBatch]]) {
    out[name] = { seqUS: await seq(fn, 2000), burst100US: await burst(fn, 200, 100) }
  }
  postMessage(out)
})()`
for (const [n, e] of Object.entries({ chromium, webkit })) {
  const b = await e.launch(); const p = await b.newPage(); await p.goto('http://localhost:3000/')
  console.log(n, JSON.stringify(await p.evaluate((code) => new Promise((r) => { const w = new Worker(URL.createObjectURL(new Blob([code]))); w.onmessage = (e) => r(e.data) }), code)))
  await b.close()
}
