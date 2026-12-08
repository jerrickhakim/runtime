// node probe.mjs <case.js>: loads the shipped runtime (with its wasm) in Chromium and WebKit, gives the case's
// default export `run(require, time)`; time(name, n, fn) returns µs/call (median of 7 batches).
import { createServer } from 'node:http'
import { readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
const repo = new URL('../..', import.meta.url).pathname.replace(/\/$/, '')
const build = process.env.BUILD ?? join(repo, 'Sources/WebRuntime/Runtime/node')
const micro = join(repo, 'benchmarks/micro')
const caseFile = resolve(process.argv[2])
const page = `<!doctype html><script type="module">
import { runtimeOn, text } from '/fake.js'
window.go = async () => {
  const R = await import('/build/runtime.js')
  const { runtime } = runtimeOn(R, new Map([['/app/x.js', text('')]]))
  R.installGlobals(runtime)
  const require = runtime.createRequire('/app/probe.js')
  const time = async (name, n, fn) => {
    for (let i = 0; i < n; i++) await fn(i)
    const samples = []
    for (let s = 0; s < 7; s++) { const t = performance.now(); for (let i = 0; i < n; i++) { const r = fn(i); if (r && r.then) await r } samples.push((performance.now() - t) * 1000 / n) }
    samples.sort((a, b) => a - b); return +samples[3].toFixed(4)
  }
  const { default: run } = await import('/case.js?' + Date.now())
  return run(require, time)
}
</script>`
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname
  let body
  if (path === '/') body = page
  else if (path === '/case.js') body = readFileSync(caseFile)
  else if (path.startsWith('/build/') && existsSync(join(build, path.slice(7)))) body = readFileSync(join(build, path.slice(7)))
  else if (existsSync(join(micro, path.slice(1)))) body = readFileSync(join(micro, path.slice(1)))
  if (body === undefined) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': path.endsWith('.wasm') ? 'application/wasm' : path === '/' ? 'text/html' : 'text/javascript', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' })
  res.end(body)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const { chromium, webkit } = createRequire(join(repo, 'apps/demo/package.json'))('@playwright/test')
for (const [name, engine] of Object.entries({ chromium, webkit })) {
  if (process.env.ONLY && process.env.ONLY !== name) continue
  const browser = await engine.launch(); const p = await browser.newPage()
  p.on('pageerror', (e) => console.log(name, 'pageerror', e.message))
  await p.goto(`http://127.0.0.1:${server.address().port}/`); await p.waitForFunction(() => window.go)
  try { console.log(name, JSON.stringify(await p.evaluate(() => window.go()), null, 0)) } catch (e) { console.log(name, 'ERROR', e.message.split('\n')[0]) }
  await browser.close()
}
server.close()
