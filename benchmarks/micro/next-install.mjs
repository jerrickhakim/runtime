// node benchmarks/micro/next-install.mjs BASE_NODE_DIR CHANGE_NODE_DIR
// Isolate next-app's browser install from live registry latency and dev-server startup.
// Prime the Cache API once. Each measured install gets a fresh page and in-memory tree.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { cpus } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const { chromium } = createRequire(join(root, 'apps/demo/package.json'))('@playwright/test')
const builds = process.argv.slice(2)
if (builds.length !== 2) throw new Error('Expected baseline and change runtime directories')
const tree = Object.fromEntries(['package.json', 'package-lock.json'].map(name =>
  ['/' + name, readFileSync(join(root, 'apps/demo/examples/next-app', name), 'utf8')]))
const bundles = builds.map(dir => readFileSync(join(dir, 'runtime.js')))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
const browser = await chromium.launch()
const context = await browser.newContext()
const started = new Date().toISOString()
const report = { started, commit: git('rev-parse', 'HEAD'), dirty: !!git('status', '--porcelain'),
  cpu: cpus()[0].model, chromium: browser.version(), bundles: bundles.map(sha),
  lock: sha(tree['/package-lock.json']), results: [] }

try {
  for (const build of [-1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1]) {
    const page = await context.newPage()
    await page.route('http://localhost/**', route => route.fulfill(route.request().url().endsWith('/runtime.js')
      ? { contentType: 'text/javascript', body: bundles[Math.max(0, build)] }
      : { contentType: 'text/html', body: '<!doctype html>' }))
    await page.goto('http://localhost/')
    const result = await page.evaluate(async ({ tree, prime }) => {
      const { files, install } = await import('/runtime.js')
      const project = files(tree)
      const cache = await caches.open('packages')
      const metadata = await caches.open('metadata')
      let swcReads = 0
      const warnings = []
      const start = performance.now()
      const exit = await install({ project, log() {}, warn: text => warnings.push(text),
        cache: {
          match(url) {
            if (url.includes('/@next/swc-wasm-nodejs/-/')) swcReads++
            return cache.match(url)
          },
          put: (url, response) => cache.put(url, response),
          delete: url => cache.delete(url),
        },
        async fetch(url, init) {
          if (prime) {
            const response = await fetch(url, init)
            if (!url.endsWith('.tgz')) await metadata.put(url, response.clone())
            return response
          }
          const cached = await metadata.match(url)
          if (!cached) throw new Error('Unprimed request: ' + url)
          return cached
        },
      })
      const ms = performance.now() - start
      if (exit || warnings.some(text => text.includes("couldn't be added"))) throw new Error(warnings.join('\n'))
      const swc = '/node_modules/next/wasm/@next/swc-wasm-nodejs/wasm_bg.wasm'
      const bytes = project.send('read', swc).body
      const digest = await crypto.subtle.digest('SHA-256', bytes)
      return { ms, swcReads, swc: new Uint8Array(digest).toHex() }
    }, { tree, prime: build === -1 })
    if (build !== -1) {
      report.results.push({ build, ...result })
      console.log(build, result.ms, result.swcReads)
    }
    await page.close()
  }
} catch (error) {
  report.error = error.message
  throw error
} finally {
  await browser.close()
  const name = started.slice(0, 19).replace('T', '_').replaceAll(':', '-') + '_next-install.json'
  writeFileSync(join(root, 'benchmarks', name), JSON.stringify(report, null, 2) + '\n')
  console.log(name)
}
