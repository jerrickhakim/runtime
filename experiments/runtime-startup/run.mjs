// What a runtime build costs to start, and what Node's own lib files (src/node-internals.js) cost the first time they're
// required: each round is a fresh page (no code cache from an earlier one), which in a Web Worker imports runtime.js,
// makes a runtime on an empty in-memory project, then requires util and assert. Builds alternate, A B A B …
//   node experiments/runtime-startup/run.mjs <build A folder> <build B folder> [--rounds 8] [--browser chromium|webkit]
// A build folder holds runtime.js and its wasm, as Sources/WebRuntime/Runtime/node does (`git archive HEAD
// Sources/WebRuntime/Runtime/node | tar -x -C /tmp/base` for the committed one). Prints medians and the spread.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import { createRequire } from 'node:module'
import path from 'node:path'

const [folderA, folderB] = process.argv.slice(2).filter((arg, at, all) => !arg.startsWith('--') && !all[at - 1]?.startsWith('--'))
const option = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback)
const rounds = Number(option('rounds', 8))
const browserName = option('browser', 'chromium')
if (!folderA || !folderB) throw new Error('Usage: run.mjs <build A folder> <build B folder> [--rounds 8] [--browser chromium|webkit]')

const WORKER = `
const started = performance.now()
const runtime = await import(new URL('runtime.js', location.href.replace(/[^/]*$/, '')).href)
const imported = performance.now()
const made = runtime.createRuntime({ ...runtime.files({ 'package.json': '{}' }), cwd: '/' })
const created = performance.now()
made.require('util')
const util = performance.now()
made.require('assert')
const assert = performance.now()
postMessage({ importMS: imported - started, createMS: created - imported, utilMS: util - created, assertMS: assert - util })
`
const PAGE = `<!doctype html><script type="module">
const worker = new Worker('./worker.js', { type: 'module' })
window.result = new Promise((resolve, reject) => { worker.onmessage = ({ data }) => resolve(data); worker.onerror = (e) => reject(new Error(e.message)) })
</script>`

// /a/… and /b/… serve each build; every response says not to cache, so each round loads and compiles from nothing.
const server = http.createServer((request, response) => {
  const [, side, ...rest] = new URL(request.url, 'http://localhost').pathname.split('/')
  const folder = side === 'a' ? folderA : side === 'b' ? folderB : null
  const name = rest.join('/')
  const headers = { 'Cache-Control': 'no-store', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }
  if (!folder) return response.writeHead(404).end()
  if (name === '' || name === 'index.html') return response.writeHead(200, { ...headers, 'Content-Type': 'text/html' }).end(PAGE)
  if (name === 'worker.js') return response.writeHead(200, { ...headers, 'Content-Type': 'text/javascript' }).end(WORKER)
  try {
    const body = readFileSync(path.join(folder, name))
    const type = name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript'
    response.writeHead(200, { ...headers, 'Content-Type': type }).end(body)
  } catch {
    response.writeHead(404).end()
  }
})
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`

// Playwright as packages/node has it.
const playwright = createRequire(new URL('../../packages/node/package.json', import.meta.url)).resolve('playwright')
const loaded = await import(playwright)
const { chromium, webkit } = loaded.default ?? loaded
const browser = await { chromium, webkit }[browserName].launch()
const samples = { a: [], b: [] }
try {
  for (let round = 0; round < rounds; round++) {
    for (const side of ['a', 'b']) {
      const context = await browser.newContext()
      const page = await context.newPage()
      await page.goto(`${origin}/${side}/`)
      samples[side].push(await page.evaluate(() => window.result))
      await context.close()
    }
  }
} finally {
  await browser.close()
  server.close()
}

const hash = (folder) => createHash('sha256').update(readFileSync(path.join(folder, 'runtime.js'))).digest('hex').slice(0, 12)
const median = (values) => [...values].sort((x, y) => x - y)[Math.floor(values.length / 2)]
const report = { browser: `${browserName} ${browser.version()}`, rounds, builds: { a: { folder: folderA, runtime: hash(folderA) }, b: { folder: folderB, runtime: hash(folderB) } }, phases: {} }
for (const phase of ['importMS', 'createMS', 'utilMS', 'assertMS']) {
  const [a, b] = ['a', 'b'].map((side) => samples[side].map((sample) => sample[phase]))
  report.phases[phase] = { a: { median: median(a), min: Math.min(...a), max: Math.max(...a) }, b: { median: median(b), min: Math.min(...b), max: Math.max(...b) } }
}
report.samples = samples
console.log(JSON.stringify(report, null, 2))
