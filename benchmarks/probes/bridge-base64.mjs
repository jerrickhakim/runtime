// The bridge's base64 (worker.js `base64`, host.js `base64`, and the decode in worker.js's `request` handler) against
// the engine's own Uint8Array.prototype.toBase64 / Uint8Array.fromBase64, in a Blob worker (the runtime runs in one).
// Sizes are what crosses: a 4 KB chunk, the 64 KB stream-read chunk, and a 1 MB body. Median of 7 batches, two rounds
// in A/B/A/B order. Needs the demo on localhost:3000 for the worker's origin only.
// node benchmarks/probes/bridge-base64.mjs → prints JSON per engine and saves benchmarks/<date>_<time>_bridge-base64.json
import { createRequire } from 'node:module'
import { execSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
const repo = new URL('../..', import.meta.url).pathname.replace(/\/$/, '')
const { chromium, webkit } = createRequire(`${repo}/apps/demo/package.json`)('@playwright/test')
const code = `
const current = (bytes) => { let text = ''; for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(text) }
const native = (bytes) => bytes.toBase64()
const decodeCurrent = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
const decodeLoop = (text) => { const s = atob(text); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out }
const decodeNative = (text) => Uint8Array.fromBase64(text)
// Iterations calibrated so one batch takes ~20 ms: WebKit's clock is coarse (100 µs steps), so a fixed count read 0.
const time = (start, fn) => { let n = start; for (;;) { const t = performance.now(); for (let i = 0; i < n; i++) fn(); const ms = performance.now() - t; if (ms >= 20 || n >= 1 << 22) break; n = Math.min(1 << 22, Math.ceil(n * (ms > 0 ? 25 / ms : 10))) } const s = []; for (let b = 0; b < 7; b++) { const t = performance.now(); for (let i = 0; i < n; i++) fn(); s.push((performance.now() - t) * 1000 / n) } s.sort((a, b) => a - b); return +s[3].toFixed(2) }
const out = { toBase64: typeof Uint8Array.prototype.toBase64 === 'function', fromBase64: typeof Uint8Array.fromBase64 === 'function', cases: {} }
for (const size of [4 << 10, 64 << 10, 1 << 20]) {
  const bytes = new Uint8Array(size); for (let i = 0; i < size; i++) bytes[i] = (i * 7919) & 255
  const text = current(bytes)
  if (out.toBase64 && native(bytes) !== text) out.mismatch = size
  const n = Math.max(20, Math.round((1 << 22) / size))
  const row = {}
  for (const round of [1, 2]) {
    row['encode current ' + round] = time(n, () => current(bytes))
    row['encode native ' + round] = out.toBase64 ? time(n, () => native(bytes)) : null
    row['decode current ' + round] = time(n, () => decodeCurrent(text))
    row['decode loop ' + round] = time(n, () => decodeLoop(text))
    row['decode native ' + round] = out.fromBase64 ? time(n, () => decodeNative(text)) : null
  }
  out.cases[size + ' B'] = row
}
postMessage(out)`
const result = { commit: execSync('git rev-parse --short HEAD', { cwd: repo }).toString().trim(),
  dirty: execSync('git status --short', { cwd: repo }).toString().trim().split('\n').filter(Boolean).length, startedAt: new Date().toISOString(), engines: {} }
for (const [name, engine] of Object.entries({ chromium, webkit })) {
  const browser = await engine.launch(); const page = await browser.newPage(); await page.goto('http://localhost:3000/')
  const out = await page.evaluate((code) => new Promise((resolve) => { const worker = new Worker(URL.createObjectURL(new Blob([code]))); worker.onmessage = (event) => resolve(event.data) }), code)
  result.engines[name] = { version: browser.version(), ...out }
  console.log(name, browser.version(), JSON.stringify(out))
  await browser.close()
}
const stamp = result.startedAt.replace(/[-:]/g, (c) => (c === ':' ? '-' : c)).replace('T', '_').slice(0, 19).replace(/-(\d\d)-(\d\d)$/, '-$1-$2')
writeFileSync(`${repo}/benchmarks/${stamp}_bridge-base64.json`, JSON.stringify(result, null, 2))
console.log('saved', `benchmarks/${stamp}_bridge-base64.json`)
