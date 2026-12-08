// The OPFS store (packages/node/app/store.js) on this Mac, in Chromium and WebKit: the shipped runtime's host page,
// served cross-origin isolated as WebRuntime serves it, starts `next dev` on a project over NodeFS's real routes
// (nodefs-serve), runs its dev command (`repogoSpawn`) and answers `/`; then the runtime stops and starts again in a new page on the same persistent
// profile, as RepoGo reopening a project does. Prints each start's fs-store lines and times.
//   node experiments/fs-store/desktop.mjs [project]      default: apps/demo/examples/next-app
//   --runtime <folder>   a built runtime folder instead of the shipped one (an A/B of two builds)
//   --label <text>       names this run in the output
// Run from the repository's root after `bun run ship`; needs `swift build -c release --product nodefs-serve`.
import { spawn } from 'node:child_process'
import { createServer, request as httpRequest } from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'

const repo = resolve(import.meta.dirname, '..', '..')
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at === -1 ? fallback : args.splice(at, 2)[1]
}
const runtimeFiles = resolve(option('runtime', join(repo, 'Sources/WebRuntime/Runtime/node')))
const label = option('label', '')
const project = resolve(args[0] ?? join(repo, 'apps/demo/examples/next-app'))
const { chromium, webkit } = createRequire(join(repo, 'apps/demo/package.json'))('@playwright/test')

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
      if (name.endsWith('.wasm')) console.error(`served ${name}`)
      outgoing.writeHead(200, { 'Content-Type': name.endsWith('.html') ? 'text/html' : 'text/javascript',
        'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' })
      return outgoing.end(body)
    } catch {}
  }
  outgoing.writeHead(404)
  outgoing.end()
}).listen(0)
const origin = `http://localhost:${server.address().port}`

const results = {}
for (const [name, engine] of Object.entries({ chromium, webkit })) {
  const profile = mkdtempSync(join(tmpdir(), 'fs-store-'))
  const context = await engine.launchPersistentContext(profile)
  results[name] = []
  for (const start of ['first', 'again']) {
    const page = await context.newPage()
    const lines = []
    page.on('console', (message) => lines.push(message.text()))
    await page.goto(`${origin}/__repogo/node/runtime/host.html`)
    const result = await page.evaluate(async () => {
      // The runtime's lines: `repogoOn.log` on the current page API, `repogoOnLog` on the one before it.
      window.repogoOn = { log: (text) => console.log(text) }
      window.repogoOnLog = window.repogoOn.log
      const begin = performance.now()
      // As RepoGo does: the project mounted, then its dev command, then the first page.
      await window.repogoMount()
      await window.repogoSpawn('npm', ['run', 'dev'], {}, '/')
      const ready = performance.now() - begin
      const response = await window.repogoStreamOpen({ method: 'GET', url: '/', headers: {} }, { binary: true })
      for (let part = response; !part.done; ) part = await window.repogoStreamRead(response.stream, { binary: true })
      const page = performance.now() - begin
      // The SWC pool reports a settled line a second after its last transform or cache hit.
      await new Promise((resolve) => setTimeout(resolve, 1300))
      await window.repogoStop()
      return { userAgent: navigator.userAgent, isolated: crossOriginIsolated, readyMS: Math.round(ready), pageMS: Math.round(page), status: response.status }
    }).catch((error) => ({ failed: error.message.split('\n')[0] }))
    const store = lines.filter((line) => line.includes('"fs-store'))
    const used = store.filter((line) => line.includes('fs-store-use')).at(-1)
    const filesystem = lines.filter((line) => line.includes('request-filesystem')).at(-1)
    const operations = filesystem ? JSON.parse(filesystem.slice(filesystem.indexOf('{'))).operations : {}
    const swift = Object.entries(operations).filter(([key]) => key.startsWith('loopback:'))
    const pool = lines.filter((line) => line.includes('"phase":"swc-pool"') && line.includes('"settled"')).at(-1)
    results[name].push({ start, ...result,
      pool: pool ? JSON.parse(pool.slice(pool.indexOf('{'))) : null,
      opened: store.find((line) => line.includes('"phase":"fs-store"'))?.slice(store[0].indexOf('{')),
      used: used ? JSON.parse(used.slice(used.indexOf('{'))) : null,
      lstatCalls: operations['filesystem:lstat']?.calls ?? 0, readdirCalls: operations['filesystem:readdir']?.calls ?? 0,
      swiftCalls: swift.reduce((sum, [, row]) => sum + row.calls, 0), swiftMS: swift.reduce((sum, [, row]) => sum + row.summedMS, 0),
      // Each Swift operation's calls, time and bytes, to see where the bridge's time goes.
      swift: Object.fromEntries(swift),
      errors: lines.filter((line) => /didn't start|error:/i.test(line)).slice(0, 3) })
    for (const line of lines.filter((line) => line.includes('lstat-sample'))) console.error(`${name} ${start} ${line.slice(0, 600)}`)
    if (result.failed) lines.slice(-8).forEach((line) => console.error(`${name} ${start} last lines: ${line.slice(0, 300)}`))
    await page.close().catch(() => {})
    if (result.failed) break
  }
  await context.close()
  rmSync(profile, { recursive: true, force: true })
}
server.close()
nodefs.kill()
console.log(JSON.stringify({ label, runtime: runtimeFiles, project, results }, null, 2))
