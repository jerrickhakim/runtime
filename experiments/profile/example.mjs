// With bun run demo running, profile the demo's actual next-app session.
// node experiments/profile/example.mjs [folder containing runtime.js]
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { summarize } from './summary.mjs'

const { chromium } = createRequire(new URL('../../apps/demo/package.json', import.meta.url))('@playwright/test')
const bytes = readFileSync(join(process.argv[2] ?? 'Sources/WebRuntime/Runtime/node', 'runtime.js'))
const browser = await chromium.launch()
const context = await browser.newContext()
let hits = 0
await context.route('**/__repogo/node/runtime/runtime.js*', async route => {
  await route.fulfill({ response: await route.fetch(), body: bytes })
  hits++
})
const started = new Date().toISOString()
const stem = 'benchmarks/' + started.slice(0, 19).replace('T', '_').replaceAll(':', '-') + '_next-profile'
const page = await context.newPage()
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const report = { started, chromium: browser.version(), commit: git('rev-parse', 'HEAD'),
  dirty: !!git('status', '--porcelain'), runtime: createHash('sha256').update(bytes).digest('hex') }
try {
  const done = page.waitForEvent('console', { predicate: msg => msg.text().startsWith('vite-runtime '), timeout: 90000 })
  await browser.startTracing(page, { categories: ['disabled-by-default-v8.cpu_profiler', 'v8.execute'] })
  await page.goto('http://localhost:3000/bench/runtime/next-app')
  report.outcome = JSON.parse((await done).text().slice('vite-runtime '.length))
  const trace = await browser.stopTracing()
  writeFileSync(stem + '-trace.json', trace)
  Object.assign(report, summarize(JSON.parse(trace)))
  if (!hits || report.outcome.error) throw new Error(report.outcome.error ?? 'No snapshot request')
  console.log(report.outcome, report.threads.filter(t => t.busyMS > 50))
  console.table(report.self.slice(0, 25))
  console.table(report.total.slice(0, 20))
} catch (error) {
  report.error = error.message
  throw error
} finally {
  await browser.close()
  writeFileSync(stem + '.json', JSON.stringify({ ...report, hits }, null, 2))
  console.log(stem)
}
