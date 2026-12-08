// next dev's first page in the runtime's worker over NodeFS's real routes (nodefs-serve), as experiments/profile/
// desktop.mjs starts it but with no tracing: a cold open (empty OPFS store) then a reopen in a new page of the same
// context, `--runs N` times in fresh contexts. Counts every NodeFS request at the proxy by route (count, bytes, time).
//   node experiments/worker-cold/run.mjs [project] [--runs N] [--browser chromium|webkit] [--runtime <folder>]
// Default project: apps/demo/examples/next-app. Needs `swift build -c release --product nodefs-serve`.
import { spawn } from 'node:child_process'
import { createServer, request as httpRequest } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'

const repo = resolve(import.meta.dirname, '..', '..')
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at === -1 ? fallback : args.splice(at, 2)[1]
}
const runs = Number(option('runs', '1'))
const browserName = option('browser', 'chromium')
const runtimeFiles = resolve(option('runtime', join(repo, 'Sources/WebRuntime/Runtime/node')))
const project = resolve(args[0] ?? join(repo, 'apps/demo/examples/next-app'))
const playwright = createRequire(join(repo, 'apps/demo/package.json'))('@playwright/test')

const runtimeHash = createHash('sha256').update(readFileSync(join(runtimeFiles, 'runtime.js'))).digest('hex').slice(0, 12)
const nodefs = spawn(join(repo, '.build/release/nodefs-serve'), ['--root', project, '--static', runtimeFiles], { stdio: ['ignore', 'pipe', 'inherit'] })
// nodefs-serve goes with this script, however it ends: left behind, it holds a pipe open (a caller's loop waits on it).
process.on('exit', () => nodefs.kill())
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1))
const nodefsPort = await new Promise((done) => nodefs.stdout.on('data', (chunk) => {
  const ready = /ready (\d+)/.exec(String(chunk))
  if (ready) done(Number(ready[1]))
}))
let counts = new Map()
let trace = []
let traceStart = performance.now()
const count = (route, bytes, ms) => {
  const row = counts.get(route) ?? { count: 0, bytes: 0, ms: 0 }
  row.count++
  row.bytes += bytes
  row.ms += ms
  counts.set(route, row)
}
const server = createServer((incoming, outgoing) => {
  const url = new URL(incoming.url, 'http://localhost')
  if (url.pathname.startsWith('/__repogo/node/fs/')) {
    const started = performance.now()
    const route = url.pathname.slice('/__repogo/node/fs/'.length)
    let up = 0
    const body = []
    incoming.on('data', (chunk) => {
      up += chunk.length
      if (process.env.PERSIST_PATHS && route === 'persist/batch') body.push(chunk)
    })
    // PERSIST_PATHS=1: each persist/batch copy's op, path and size, printed.
    incoming.on('end', () => {
      if (!body.length) return
      const all = Buffer.concat(body)
      for (let at = 0; at + 4 <= all.length;) {
        const headerLength = all.readUInt32BE(at)
        const header = JSON.parse(all.subarray(at + 4, at + 4 + headerLength).toString())
        const bytes = all.readUInt32BE(at + 4 + headerLength)
        console.log(`persist ${header.op} ${header.path} ${bytes}${header.append ? ' append' : ''}`)
        at += 8 + headerLength + bytes
      }
    })
    const forward = httpRequest({ port: nodefsPort, path: incoming.url, method: incoming.method, headers: incoming.headers }, (answer) => {
      let bytes = 0
      answer.on('data', (chunk) => { bytes += chunk.length })
      answer.on('end', () => {
        count(route, bytes, performance.now() - started)
        if (process.env.TRACE) trace.push({ at: Math.round(started - traceStart), ahead: url.searchParams.has('ahead'), route, path: url.searchParams.get('path') ?? '', up, bytes, ms: +(performance.now() - started).toFixed(1), status: answer.statusCode })
      })
      outgoing.writeHead(answer.statusCode, answer.headers)
      answer.pipe(outgoing)
    })
    return incoming.pipe(forward)
  }
  if (url.pathname.startsWith('/__repogo/node/runtime/')) {
    try {
      const name = url.pathname.slice('/__repogo/node/runtime/'.length)
      const body = readFileSync(join(runtimeFiles, name))
      outgoing.writeHead(200, { 'Content-Type': name.endsWith('.html') ? 'text/html' : name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript',
        'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' })
      return outgoing.end(body)
    } catch {}
  }
  outgoing.writeHead(404)
  outgoing.end()
}).listen(0)
const origin = `http://localhost:${server.address().port}`

// Each run in a new profile, persistent (Playwright's WebKit opens no OPFS in an ephemeral one), so the cold open
// starts with an empty store and the reopen finds what it kept.
const persistent = process.env.EPHEMERAL !== '1'
const browser = persistent ? null : await playwright[browserName].launch()
const version = browser?.version() ?? await (async () => {
  const one = await playwright[browserName].launch()
  const found = one.version()
  await one.close()
  return found
})()
console.log(JSON.stringify({ engine: browserName, version, persistent, runtime: runtimeFiles, runtimeHash, project }))
for (let run = 1; run <= runs; run++) {
  const profile = persistent ? mkdtempSync(join(tmpdir(), 'worker-cold-')) : null
  const context = persistent ? await playwright[browserName].launchPersistentContext(profile) : await browser.newContext()
  for (const start of ['cold', 'reopen']) {
    counts = new Map()
    trace = []
    traceStart = performance.now()
    const page = await context.newPage()
    const lines = []
    page.on('console', (message) => lines.push(message.text()))
    await page.goto(`${origin}/__repogo/node/runtime/host.html`)
    const evaluated = page.evaluate(async (env) => {
      window.repogoOn = { log: (text) => console.log(text) }
      const begin = performance.now()
      try {
        await window.repogoMount()
        await window.repogoSpawn('npm', ['run', 'dev'], env, '/')
        const ready = performance.now() - begin
        const response = await window.repogoStreamOpen({ method: 'GET', url: '/', headers: {} }, { binary: true })
        let bytes = 0
        for (let part = response; !part.done;) {
          part = await window.repogoStreamRead(response.stream, { binary: true })
          bytes += part.body?.length ?? part.chunk?.length ?? 0
        }
        return { readyMS: Math.round(ready), pageMS: Math.round(performance.now() - begin), status: response.status }
      } catch (error) {
        return { error: String(error?.stack ?? error) }
      }
    }, JSON.parse(process.env.ENV_JSON ?? '{}')).then((value) => value, (error) => ({ error: String(error) }))
    // A start that never answers is a result too (RUN_LIMIT_MS, default 120 s), not a hang of the whole loop.
    const result = await Promise.race([evaluated, new Promise((done) => setTimeout(() => done({ error: 'timed out' }), Number(process.env.RUN_LIMIT_MS ?? 120_000)))])
    const settle = (promise) => Promise.race([promise.catch(() => {}), new Promise((done) => setTimeout(done, 5000))])
    await settle(page.evaluate(() => window.repogoStop?.()))
    await settle(page.close())
    const routes = Object.fromEntries([...counts].sort((a, b) => b[1].ms - a[1].ms).map(([route, row]) => [route, { count: row.count, kB: Math.round(row.bytes / 1024), ms: Math.round(row.ms) }]))
    const lifecycle = lines.filter((line) => /lifecycle|request-filesystem|startup-filesystem|module-timing/.test(line)).map((line) => line.slice(0, 600))
    const failed = result.error || result.status >= 400
    console.log(JSON.stringify({ run, start, ...result, requests: [...counts.values()].reduce((sum, row) => sum + row.count, 0), routes }))
    if (process.env.TRACE) writeFileSync(`${process.env.TRACE}-${run}-${start}.json`, JSON.stringify(trace))
    if (process.env.LINES) console.log(lifecycle.join('\n'))
    if (failed) console.log(lines.filter((line) => /error|Error/.test(line)).slice(0, 10).join('\n'))
  }
  await context.close()
  if (profile) rmSync(profile, { recursive: true, force: true })
}
await browser?.close()
server.close()
nodefs.kill()
