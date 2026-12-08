// Exploratory: is the Prioritized Task Scheduling API (scheduler.postTask / scheduler.yield) there, and is it a
// cheaper "next task" than the MessageChannel setImmediate uses? Runs in a blob Worker (where the runtime runs) and
// on the page. Needs the demo on :3000 (only its origin is used).
import { createRequire } from 'node:module'
const { chromium, webkit } = createRequire(new URL('../../apps/demo/package.json', import.meta.url))('@playwright/test')
const code = `
const has = { scheduler: typeof scheduler !== 'undefined', postTask: typeof scheduler?.postTask === 'function',
  yield: typeof scheduler?.yield === 'function', TaskController: typeof TaskController === 'function' }
const ch = new MessageChannel(); const q = new Map(); let id = 0
ch.port1.onmessage = ({ data }) => { const f = q.get(data); q.delete(data); f() }
const fns = { channel: (f) => { q.set(++id, f); ch.port2.postMessage(id) } }
if (has.postTask) for (const p of ['user-blocking', 'user-visible', 'background']) fns['postTask:' + p] = (f) => scheduler.postTask(f, { priority: p })
const seq = async (fn, n) => { const t = performance.now(); for (let i = 0; i < n; i++) await new Promise((r) => fn(r)); return +((performance.now() - t) * 1000 / n).toFixed(2) }
const burst = async (fn, n, k) => { const t = performance.now(); for (let j = 0; j < n; j++) await new Promise((r) => { let c = 0; for (let i = 0; i < k; i++) fn(() => { if (++c === k) r() }) }); return +((performance.now() - t) * 1000 / n).toFixed(1) }
self.__probe = async () => {
  const out = { has }
  for (const round of [1, 2]) for (const [name, fn] of Object.entries(fns)) out[name + '#' + round] = { seqUS: await seq(fn, 2000), burst100US: await burst(fn, 200, 100) }
  if (has.yield) { const t = performance.now(); for (let i = 0; i < 2000; i++) await scheduler.yield(); out.yieldUS = +((performance.now() - t) * 1000 / 2000).toFixed(2) }
  // 50 ms of CPU work chopped into 1 ms slices with a yield between: what the yields cost on top of the work
  const spin = (ms) => { const e = performance.now() + ms; while (performance.now() < e); }
  for (const [name, y] of [['none', null], ['channel', () => new Promise((r) => fns.channel(r))], ...(has.yield ? [['scheduler.yield', () => scheduler.yield()]] : [])]) {
    const t = performance.now(); for (let i = 0; i < 50; i++) { spin(1); if (y) await y() } out['work50ms:' + name] = +(performance.now() - t).toFixed(2)
  }
  return out
}
if (typeof document === 'undefined') self.__probe().then((o) => postMessage(o))`
for (const [n, e] of Object.entries({ chromium, webkit })) {
  const b = await e.launch(); const p = await b.newPage(); await p.goto('http://localhost:3000/')
  const worker = await p.evaluate((code) => new Promise((r) => { const w = new Worker(URL.createObjectURL(new Blob([code]))); w.onmessage = (e) => r(e.data) }), code)
  await p.addScriptTag({ content: code }); const page = await p.evaluate(() => self.__probe())
  console.log(n, b.version(), '\nworker', JSON.stringify(worker), '\npage  ', JSON.stringify(page))
  await b.close()
}
