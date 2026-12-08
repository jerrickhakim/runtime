// The runtime's micro-benchmarks (index.html, bench.js): two builds side by side, before (base) and after (change).
//   node benchmarks/micro/bench.mjs <base> <change> [--runs 5]                Chromium and WebKit (Playwright)
//   node benchmarks/micro/bench.mjs <base> <change> --serve                   a link to open in Safari or Chrome
//   node benchmarks/micro/bench.mjs <base> <change> --phone <device ID>       the iPhone, in Runtime Lab
// <base> and <change> are Runtime/node folders (their runtime.js): `bun run ship` at each side and copy
// Sources/WebRuntime/Runtime/node. The compile workload reads Next's webpack bundle (BUNDLE=<file>, by default
// /tmp/large-next-app-mac/node_modules/next/dist/compiled/webpack/bundle5.js).
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'

const repo = resolve(import.meta.dirname, '..', '..')
const args = process.argv.slice(2)
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
const [base, change] = args
if (!base || !change || base.startsWith('--')) throw new Error('usage: bench.mjs <base folder> <change folder> [--runs N | --serve | --phone <device>]')
const runs = Number(option('--runs') ?? 5)
const bundle = process.env.BUNDLE ?? '/tmp/large-next-app-mac/node_modules/next/dist/compiled/webpack/bundle5.js'
const page = { '/': join(import.meta.dirname, 'index.html'), '/bench.js': join(import.meta.dirname, 'bench.js'), '/fake.js': join(import.meta.dirname, 'fake.js'), '/bundle5.js': bundle,
  '/base/runtime.js': join(base, 'runtime.js'), '/change/runtime.js': join(change, 'runtime.js') }

if (args.includes('--phone')) {
  console.log(JSON.stringify(onPhone(option('--phone')), null, 2))
} else {
  const server = createServer((request, response) => {
    const file = page[new URL(request.url, 'http://localhost').pathname]
    if (!file) return response.writeHead(404).end()
    response.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html' : 'text/javascript' })
    response.end(readFileSync(file))
  }).listen(args.includes('--serve') ? 4710 : 0)
  const origin = `http://localhost:${server.address().port}`
  if (args.includes('--serve')) {
    console.log(`Open ${origin}/ in Safari or Chrome and press Run (Ctrl-C to stop). ${origin}/?runs=9 for more runs.`)
  } else {
    const { chromium, webkit } = createRequire(join(repo, 'apps/demo/package.json'))('@playwright/test')
    const all = {}
    for (const [name, engine] of Object.entries({ chromium, webkit })) {
      const browser = await engine.launch()
      const tab = await browser.newPage()
      tab.on('pageerror', (error) => console.error(name, error.message))
      await tab.goto(origin)
      await tab.waitForFunction(() => window.runBenchmarks, null, { timeout: 30000 })
      all[name] = { version: browser.version(), results: await tab.evaluate((runs) => window.runBenchmarks(runs), runs) }
      await browser.close()
    }
    server.close()
    for (const [name, { version, results }] of Object.entries(all)) {
      console.log(`\n${name} ${version}`)
      console.table(results)
    }
    console.log(JSON.stringify(all))
  }
}

// The page as a Runtime Lab case (a `static` folder), staged, run on the phone (cold, then a reload: two runs of
// the benchmarks), and the results read back from the report's console lines.
function onPhone(device) {
  const folder = join(repo, 'apps/lab/.runs/micro-page')
  rmSync(folder, { recursive: true, force: true })
  for (const [at, file] of Object.entries(page)) {
    const to = join(folder, at === '/' ? 'index.html' : at.slice(1))
    mkdirSync(join(to, '..'), { recursive: true })
    cpSync(file, to)
  }
  const checks = join(folder, '..', 'micro-checks.json')
  writeFileSync(checks, JSON.stringify([{ selector: '#result[data-done]' }]))
  const lab = join(repo, 'apps/lab/scripts/lab.mjs')
  const staged = execFileSync('node', [lab, 'stage', folder, '--route', '/?auto&runs=3', '--checks', checks], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
    .trim().split('\n').at(-1)
  // The reload after the first run may end the web view's process (the first run's projects still in memory): the
  // run then fails, but the first run's results are in the report.
  let ran
  try {
    ran = execFileSync('node', [lab, 'run', staged, '--device', device], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  } catch (error) {
    ran = String(error.stdout ?? '')
  }
  const { status, result } = JSON.parse(ran.slice(ran.lastIndexOf('\n{')))
  const report = [join(result, 'report.json'), join(result, 'artifacts', 'report.json')].find((file) => existsSync(file))
  const parsed = report ? JSON.parse(readFileSync(report, 'utf8')) : { events: [] }
  const lines = parsed.events.map((event) => event.text ?? '').filter((text) => text.startsWith('micro-bench '))
  if (!lines.length) throw new Error(`The phone's run (${status}) logged no results; see ${result}`)
  return { status, os: parsed.os, result, phases: parsed.phases?.map(({ phase, thermalState }) => ({ phase, thermalState })),
    runs: lines.map((line) => JSON.parse(line.slice('micro-bench '.length))) }
}
