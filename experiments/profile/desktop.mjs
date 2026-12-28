// Where the runtime's worker spends its time starting `next dev` and compiling the first page: Chromium's V8 CPU
// samples from every thread (a trace), while the shipped runtime's host page starts Next on a project over NodeFS's
// real routes (nodefs-serve), served cross-origin isolated as WebRuntime serves it, and answers `/`; then again in a
// new page (a reopen: the OPFS store answers). Prints, per start, the threads' busy time and the runtime's hottest
// functions by self time and by total time, and writes the summaries beside the trace in /tmp.
//   node experiments/profile/desktop.mjs [project]      default: /tmp/large-next-app-mac (needs @next/swc-wasm-nodejs)
// Run from the repository's root after `bun run ship`; needs `swift build -c release --product nodefs-serve`.
import { summarize } from './summary.mjs'
import { spawn } from 'node:child_process'
import { createServer, request as httpRequest } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'

const repo = resolve(import.meta.dirname, '..', '..')
const project = resolve(process.argv[2] ?? '/tmp/large-next-app-mac')
// RUNTIME=<folder> profiles another build of the runtime (an A/B: a copy of Runtime/node from another commit).
const runtimeFiles = process.env.RUNTIME ?? join(repo, 'Sources/WebRuntime/Runtime/node')
const { chromium } = createRequire(join(repo, 'apps/demo/package.json'))('@playwright/test')

const nodefs = spawn(join(repo, '.build/release/nodefs-serve'), ['--root', project, '--static', runtimeFiles], { stdio: ['ignore', 'pipe', 'inherit'] })
const nodefsPort = await new Promise((done) => nodefs.stdout.on('data', (chunk) => {
  const ready = /ready (\d+)/.exec(String(chunk))
  if (ready) done(Number(ready[1]))
}))
const server = createServer((incoming, outgoing) => {
  const url = new URL(incoming.url, 'http://localhost')
  if (url.pathname.startsWith('/__repogo/node/fs/')) {
    const forward = httpRequest({ port: nodefsPort, path: incoming.url, method: incoming.method, headers: incoming.headers }, (answer) => {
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

const browser = await chromium.launch()
const context = await browser.newContext()
console.log(`ENGINE ${browser.version()}`)
const summaries = {}
for (const start of ['cold', 'reopen']) {
  const page = await context.newPage()
  const lines = []
  page.on('console', (message) => lines.push(message.text()))
  await page.goto(`${origin}/__repogo/node/runtime/host.html`)
  const file = `/tmp/runtime-profile-${start}.json`
  await browser.startTracing(page, { path: file, categories: ['disabled-by-default-v8.cpu_profiler', 'v8.execute'] })
  const result = await page.evaluate(async () => {
    window.repogoOn = { log: (text) => console.log(text) }
    const begin = performance.now()
    await window.repogoMount()
    await window.repogoSpawn('npm', ['run', 'dev'], {}, '/')
    const ready = performance.now() - begin
    const response = await window.repogoStreamOpen({ method: 'GET', url: '/', headers: {} }, { binary: true })
    for (let part = response; !part.done;) part = await window.repogoStreamRead(response.stream, { binary: true })
    return { readyMS: Math.round(ready), pageMS: Math.round(performance.now() - begin), status: response.status }
  })
  await browser.stopTracing()
  await page.evaluate(() => window.repogoStop())
  await page.close()
  // A failed page is a different workload: say why, from the runtime's log.
  if (result.error || result.status >= 400) console.log(`${start}: ${result.status}\n${result.error}\n${lines.filter((line) => /error|Error/.test(line)).slice(0, 10).join('\n')}`)
  summaries[start] = { ...result, ...summarize(JSON.parse(readFileSync(file, 'utf8'))) }
  // Sampled time inside NodeFS transport calls includes sync XHR waits and request preparation; it is not pure CPU time.
  const waiting = summaries[start].self.filter((row) => /^(send|persist|batch|persistBatch) runtime\/runtime\.js/.test(row.fn)).reduce((sum, row) => sum + row.ms, 0)
  const worker = summaries[start].threads.reduce((most, one) => (one.busyMS > most.busyMS ? one : most))
  summaries[start].workerBusyMS = worker.busyMS
  summaries[start].nodeFSCallMS = waiting
  summaries[start].otherWorkerMS = worker.busyMS - waiting
  console.log(`RESULT ${JSON.stringify({ start, runtime: runtimeFiles, readyMS: result.readyMS, pageMS: result.pageMS, status: result.status, workerBusyMS: worker.busyMS, nodeFSCallMS: waiting, otherWorkerMS: worker.busyMS - waiting })}`)
  writeFileSync(`/tmp/runtime-profile-${start}-summary.json`, JSON.stringify(summaries[start], null, 2))
}
await browser.close()
server.close()
nodefs.kill()
for (const [start, summary] of Object.entries(summaries)) {
  console.log(`\n== ${start}: ready ${summary.readyMS} ms, first page ${summary.pageMS} ms, status ${summary.status}`)
  console.table(summary.threads)
  console.log('runtime worker, self time:')
  console.table(summary.self.slice(0, 40))
  console.log('runtime worker, total time (our files):')
  console.table(summary.total.slice(0, 30))
}
