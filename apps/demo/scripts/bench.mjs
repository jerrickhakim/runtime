// Every example on the Node runtime, timed and saved: each run opens /bench/runtime/<example> in a fresh browser
// profile (cold: packages from the registry), then again in the same profile (warm: packages from the browser's
// cache), and reads the times the page logs (`vite-runtime {json}`). The results, with the commit and machine they
// ran on, go to benchmarks/<date>_<time>.json at the repository's root; a table of medians goes to the terminal.
// Needs the demo running (`bun run dev`, port 3000).
//   node scripts/bench.mjs                          every example, Chromium, one run
//   node scripts/bench.mjs next-app vue             only these examples
//   node scripts/bench.mjs --runs 3                 three runs each; the table shows medians
//   node scripts/bench.mjs --browser webkit         WebKit (closest to the iPhone), or `all` for both
//   node scripts/bench.mjs --runtime /tmp/base/node  intercept runtime.js with this snapshot; other assets unchanged
//   node scripts/bench.mjs --ab shared              each run twice in a cross-origin isolated page: the files in the
//                                                   session's worker, then held by a worker of their own
//                                                   (sharedFiles), the order swapped every other run
import { chromium, webkit } from '@playwright/test'
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { needsIsolation } from '../lib/project.ts'

const demo = join(dirname(fileURLToPath(import.meta.url)), '..')
const root = join(demo, '..', '..')
const origin = 'http://localhost:3000'
const RUN_LIMIT = 180_000

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`)
  return at === -1 ? fallback : args.splice(at, 2)[1]
}
const runs = Number(option('runs', '1'))
const browserName = option('browser', 'chromium')
const runtimeFolder = option('runtime', null)
const runtimeBytes = runtimeFolder ? readFileSync(join(runtimeFolder, 'runtime.js')) : null
const runtimeSnapshot = runtimeBytes ? { folder: runtimeFolder,
  sha256: createHash('sha256').update(runtimeBytes).digest('hex'),
  scope: 'runtime.js intercepted; all other runtime assets served by demo' } : null
const ab = option('ab', null)
if (ab !== null && ab !== 'shared') throw new Error(`--ab compares shared, not ${ab}`)
// What a run opens: the example's own page, or for --ab shared, the two sides in turn.
const variants = ab ? ['isolated', 'shared'] : [null]
const engines = { chromium, webkit }
const browsers = browserName === 'all' ? Object.keys(engines) : [browserName]
if (browsers.some((name) => !engines[name])) throw new Error(`--browser is chromium, webkit or all, not ${browserName}`)

const everyExample = readdirSync(join(demo, 'examples')).filter((name) => existsSync(join(demo, 'examples', name, 'package.json'))).sort()
const examples = args.length ? args : everyExample
const unknown = examples.filter((name) => !everyExample.includes(name))
if (unknown.length) throw new Error(`No example ${unknown.join(', ')}; there are ${everyExample.join(', ')}`)

try {
  await fetch(origin)
} catch {
  throw new Error(`The demo isn't running at ${origin}: start it with \`bun run demo\` from the repository's root`)
}

const started = new Date()
const results = []
const versions = {}
for (const name of browsers) {
  const browser = await engines[name].launch()
  versions[name] = browser.version()
  for (const example of examples) {
    for (let run = 1; run <= runs; run++) {
      for (const variant of run % 2 ? variants : [...variants].reverse()) {
        const row = { browser: name, example, run, ...(variant ? { variant } : {}), ...(await timeExample(browser, example, variant)) }
        results.push(row)
        console.log(JSON.stringify(row))
      }
    }
  }
  await browser.close()
}

const median = (values) => {
  const numbers = values.filter((value) => typeof value === 'number').sort((a, b) => a - b)
  return numbers.length ? numbers[Math.floor(numbers.length / 2)] : null
}
const summary = browsers.flatMap((name) => examples.flatMap((example) => variants.map((variant) => {
  const rows = results.filter((row) => row.browser === name && row.example === example && (row.variant ?? null) === variant)
  const ok = rows.filter((row) => row.ok)
  const medians = (side) => Object.fromEntries(Object.keys(ok[0]?.[side] ?? {}).map((key) => [key, median(ok.map((row) => row[side][key]))]))
  return { browser: name, example, ...(variant ? { variant } : {}), ok: ok.length, failed: rows.length - ok.length, cold: medians('cold'), warm: medians('warm') }
})))

const git = (command) => {
  try {
    return execSync(`git ${command}`, { cwd: root, encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}
const pad = (number) => String(number).padStart(2, '0')
const stamp = `${started.getFullYear()}-${pad(started.getMonth() + 1)}-${pad(started.getDate())}_${pad(started.getHours())}-${pad(started.getMinutes())}-${pad(started.getSeconds())}`
const folder = join(root, 'benchmarks')
mkdirSync(folder, { recursive: true })
const file = join(folder, `${stamp}.json`)
writeFileSync(file, `${JSON.stringify({
  startedAt: started.toISOString(),
  finishedAt: new Date().toISOString(),
  commit: git('rev-parse HEAD'),
  branch: git('rev-parse --abbrev-ref HEAD'),
  dirty: Boolean(git('status --porcelain')),
  machine: { platform: process.platform, release: os.release(), arch: process.arch, cpu: os.cpus()[0]?.model, cores: os.cpus().length, memoryGB: Math.round(os.totalmem() / 2 ** 30), node: process.version },
  browsers: versions,
  runs,
  ...(runtimeSnapshot ? { runtimeSnapshot } : {}),
  ...(ab ? { ab } : {}),
  summary,
  results,
}, null, 2)}\n`)

const seconds = (ms) => (typeof ms === 'number' ? `${(ms / 1000).toFixed(1)}s` : '–')
console.log()
console.table(summary.map((one) => ({
  browser: one.browser, example: one.example, ...(one.variant ? { variant: one.variant } : {}), ok: `${one.ok}/${one.ok + one.failed}`,
  'cold total': seconds(one.cold.totalMS), 'cold install': seconds(one.cold.installMS), 'cold dev ready': seconds(one.cold.devReadyMS),
  'warm total': seconds(one.warm.totalMS), 'warm install': seconds(one.warm.installMS), 'edit → reload': seconds(one.warm.editReloadMS),
})))
console.log(`Saved ${relative(process.cwd(), file)}`)

// One cold load of the bench page in a fresh profile and one warm load in the same profile.
async function timeExample(browser, example, variant) {
  const context = await browser.newContext()
  let snapshotHits = 0
  if (runtimeBytes) await context.route('**/__repogo/node/runtime/runtime.js*', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, body: runtimeBytes })
    snapshotHits++
  })
  const page = await context.newPage()
  try {
    const cold = await load(page, example, variant)
    const warm = await load(page, example, variant)
    if (runtimeBytes && !snapshotHits) throw new Error('The runtime snapshot was not requested; cannot attribute this run to the selected build')
    return { ok: true, cold, warm, ...(runtimeBytes ? { snapshotHits } : {}) }
  } catch (error) {
    return { ok: false, error: error.message.slice(0, 500) }
  } finally {
    await context.close()
  }
}

// The page's times are from its own start; these are each step's: booting the runtime and handing the files over,
// npm install, npm run dev until its server answers, the first page, all four, and an edit until the frame reloads.
async function load(page, example, variant) {
  let logged = null
  const listener = (message) => {
    if (message.text().startsWith('vite-runtime ')) logged = JSON.parse(message.text().slice('vite-runtime '.length))
  }
  page.on('console', listener)
  try {
    // Vite 8's Rolldown needs a cross-origin isolated page (next.config.ts answers `?isolated=1` with COOP and COEP).
    const packageJson = readFileSync(join(demo, 'examples', example, 'package.json'), 'utf8')
    const query = variant === 'shared' ? '?isolated=1&shared=1'
      : variant === 'isolated' || needsIsolation({ '/package.json': packageJson }) ? '?isolated=1' : ''
    await page.goto(`${origin}/bench/runtime/${example}${query}`)
    if (variant && !(await page.evaluate(() => crossOriginIsolated))) throw new Error('The bench page is not cross-origin isolated')
    for (let waited = 0; !logged; waited += 100) {
      if (waited > RUN_LIMIT) throw new Error(`No times within ${RUN_LIMIT / 1000} s`)
      await page.waitForTimeout(100)
    }
  } finally {
    page.off('console', listener)
  }
  if (logged.error) throw new Error(logged.error)
  return {
    startMS: logged.sessionMS,
    installMS: logged.installedMS - logged.sessionMS,
    devReadyMS: logged.viteReadyMS - logged.installedMS,
    firstPageMS: logged.firstPageMS - logged.viteReadyMS,
    totalMS: logged.firstPageMS,
    editReloadMS: logged.editToReloadMS ?? null,
    packagesFromCache: logged.packagesFromCache ?? 0,
  }
}
