// How long one synchronous file read takes from a worker, each way the runtime could make it (worker.js). The page
// (index.html) is served cross-origin isolated, so SharedArrayBuffer exists, with the files it reads behind
// NodeFS's `read` route, as the runtime reads a project. Prints a table and the results as JSON.
//   node experiments/fs-transport/bench.mjs                  Chromium and WebKit on this Mac, each with a
//                                                            persistent profile and an ephemeral one
//   node experiments/fs-transport/bench.mjs --phone <device> on an iPhone, in Runtime Lab's web view (install the
//                                                            lab first: apps/lab/scripts/install.sh)
// Run from the repository's root; Playwright comes from apps/demo.
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..', '..')
const PAGE_FILES = ['index.html', 'worker.js', 'file-worker.js']
const SIZES = { small: 4 << 10, large: 1 << 20 }
const fileBytes = (size) => Buffer.alloc(size, 7)

const phone = process.argv.includes('--phone') ? process.argv[process.argv.indexOf('--phone') + 1] : null
const all = phone ? { iphone: runOnPhone(phone) } : await runOnDesktop()

const rows = {}
for (const [name, { isolated, results }] of Object.entries(all)) {
  rows.crossOriginIsolated = { ...rows.crossOriginIsolated, [name]: String(isolated) }
  for (const [label, result] of Object.entries(results)) {
    (rows[label] ??= {})[name] = result.refused ? 'refused' : `${result.medianMS.toFixed(3)} ms`
  }
}
console.table(rows)
console.log(JSON.stringify(all))

async function runOnDesktop() {
  const { chromium, webkit } = createRequire(join(repo, 'apps/demo/package.json'))('@playwright/test')
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost')
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    if (url.pathname === '/__repogo/node/fs/read') {
      const size = SIZES[url.searchParams.get('path')?.replace(/^\/(.*)\.bin$/, '$1')]
      if (size) return response.end(fileBytes(size))
    }
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
    if (PAGE_FILES.includes(name)) {
      response.setHeader('Content-Type', name.endsWith('.html') ? 'text/html' : 'text/javascript')
      return response.end(readFileSync(join(here, name)))
    }
    response.statusCode = 404
    response.end()
  }).listen(0)
  const origin = `http://localhost:${server.address().port}`
  const all = {}
  for (const [name, engine] of Object.entries({ chromium, webkit })) {
    // A persistent profile, as an app's data store is, and an ephemeral one, as a private window or a
    // non-persistent WKWebsiteDataStore is.
    for (const storage of ['persistent', 'ephemeral']) {
      const profile = storage === 'persistent' ? mkdtempSync(join(tmpdir(), 'fs-transport-')) : null
      const browser = profile ? null : await engine.launch()
      const context = profile ? await engine.launchPersistentContext(profile) : await browser.newContext()
      const tab = context.pages()[0] ?? (await context.newPage())
      let logged = null
      tab.on('console', (message) => {
        if (message.text().startsWith('fs-transport ')) logged = JSON.parse(message.text().slice('fs-transport '.length))
      })
      await tab.goto(origin)
      await tab.waitForSelector('#result[data-done]', { timeout: 120_000 })
      all[`${name} ${storage}`] = logged
      await context.close()
      await browser?.close()
      if (profile) rmSync(profile, { recursive: true, force: true })
    }
  }
  server.close()
  return all
}

// The page as a Runtime Lab case: a folder with index.html (a `static` case, served cross-origin isolated), the
// workers and the files the xhr case reads, staged, run, and its `fs-transport` line read back from the report.
function runOnPhone(device) {
  const page = join(repo, 'apps/lab/.runs/fs-transport-page')
  rmSync(page, { recursive: true, force: true })
  mkdirSync(page, { recursive: true })
  for (const name of PAGE_FILES) cpSync(join(here, name), join(page, name))
  for (const [name, size] of Object.entries(SIZES)) writeFileSync(join(page, `${name}.bin`), fileBytes(size))
  const checks = join(page, '..', 'fs-transport-checks.json')
  writeFileSync(checks, JSON.stringify([{ selector: '#result[data-done]' }]))
  const lab = join(repo, 'apps/lab/scripts/lab.mjs')
  const staged = execFileSync('node', [lab, 'stage', page, '--checks', checks], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
    .trim().split('\n').at(-1)
  const ran = execFileSync('node', [lab, 'run', staged, '--device', device], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  const { status, result } = JSON.parse(ran.slice(ran.lastIndexOf('\n{')))
  const report = [join(result, 'report.json'), join(result, 'artifacts', 'report.json')].find((file) => existsSync(file))
  const events = report ? JSON.parse(readFileSync(report, 'utf8')).events : []
  const line = events.map((event) => event.text ?? '').find((text) => text.startsWith('fs-transport '))
  if (!line) throw new Error(`The phone's run (${status}) logged no results; see ${result}`)
  return JSON.parse(line.slice('fs-transport '.length))
}
