// Probes for three WebView ideas (performance/findings):
//   memory      wasm-shared-memory-maximum: how many WebAssembly memories a worker holds, by declared maximum
//   transport   message-handler-transport: a worker's synchronous read by sync XHR against an Atomics relay
//               through the page, answered from JS or from Swift by a script message handler with a reply
//   scheduling  webview-inactive-scheduling: timer and worker ticks of a page 1×1 in the window against pages in
//               no window, under each inactive scheduling policy
// Each is a static Runtime Lab case (its folder's index.html), run once on the phone; the Lab page runs its probe
// in the cold phase and again on the warm reload. `memory` also runs in desktop Chromium and WebKit.
//   node experiments/webview-probes/run.mjs <probe> --phone <device ID>
//   node experiments/webview-probes/run.mjs memory            (desktop; Playwright from apps/demo)
// Saves the raw results to benchmarks/<date>_<time>_<where>-webview-<probe>.json and prints a summary.
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const repo = join(here, '..', '..')
const probe = process.argv[2]
if (!['memory', 'transport', 'scheduling'].includes(probe)) throw new Error('Usage: run.mjs <memory|transport|scheduling> [--phone <device ID>]')
const phone = process.argv.includes('--phone') ? process.argv[process.argv.indexOf('--phone') + 1] : null
const PREFIX = { memory: 'shared-memory ', transport: 'transport ', scheduling: 'tick ' }[probe]
const FILES = { '1B': 1, '4KiB': 4 << 10, '64KiB': 64 << 10, '1MiB': 1 << 20 }
const fileBytes = (size) => Uint8Array.from({ length: size }, (_, index) => index % 251)
const commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
const dirty = execFileSync('git', ['status', '--short'], { cwd: repo, encoding: 'utf8' }).trim()

const saved = { probe, commit, dirty: dirty.split('\n').filter(Boolean), at: new Date().toISOString() }
if (phone) Object.assign(saved, runOnPhone(phone))
else if (probe === 'memory') saved.desktop = await runOnDesktop()
else throw new Error(`${probe} needs Runtime Lab's Swift: use --phone`)

const stamp = saved.at.replace(/:\d\d\.\d+Z$/, '').replace('T', '_').replace(':', '')
const file = join(repo, 'benchmarks', `${stamp}_${phone ? 'lab' : 'desktop'}-webview-${probe}.json`)
writeFileSync(file, JSON.stringify(saved, null, 2))
summarize(saved)
console.log(`Saved ${file}`)

function lines(events) {
  // Which phase each line was logged in: Lab marks `phase-start` before each.
  let phase = 'setup'
  const out = []
  for (const event of events) {
    if (event.kind === 'phase-start') phase = event.phase
    const text = String(event.text ?? '')
    if (text.startsWith(PREFIX)) out.push({ phase, elapsedMS: event.elapsedMS, ...JSON.parse(text.slice(PREFIX.length)) })
  }
  return out
}

function runOnPhone(device) {
  const page = join(repo, 'apps/lab/.runs', `webview-${probe}-page`)
  rmSync(page, { recursive: true, force: true })
  mkdirSync(page, { recursive: true })
  for (const name of readdirSync(join(here, probe))) cpSync(join(here, probe, name), join(page, name))
  if (probe === 'transport') for (const [name, size] of Object.entries(FILES)) writeFileSync(join(page, `${name}.bin`), fileBytes(size))
  const checks = join(page, '..', `webview-${probe}-checks.json`)
  writeFileSync(checks, JSON.stringify([{ selector: '#result[data-done]' }]))
  const lab = join(repo, 'apps/lab/scripts/lab.mjs')
  const staged = execFileSync('node', [lab, 'stage', page, '--checks', checks], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
    .trim().split('\n').at(-1)
  let ran
  try {
    ran = execFileSync('node', [lab, 'run', staged, '--device', device], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  } catch (error) {
    ran = error.stdout // a failed run (the process ending is a result) still prints its report's place
  }
  const { status, result } = JSON.parse(ran.slice(ran.lastIndexOf('\n{')))
  const reportFile = [join(result, 'report.json'), join(result, 'artifacts', 'report.json')].find((one) => existsSync(one))
  const report = reportFile ? JSON.parse(readFileSync(reportFile, 'utf8')) : { events: [] }
  return {
    where: 'iphone', device, status, error: report.error ?? null, os: report.os, harnessHash: report.harnessHash,
    runtimeHash: report.runtimeHash, result, phases: (report.phases ?? []).map(({ phase, status, loadMS, checksMS, thermalState }) =>
      ({ phase, status, loadMS, checksMS, thermalState })),
    cooling: report.events.find((event) => event.kind === 'cooling') ?? null,
    views: report.events.filter((event) => event.kind === 'scheduling-view'),
    lines: lines(report.events),
  }
}

async function runOnDesktop() {
  const { chromium, webkit } = createRequire(join(repo, 'apps/demo/package.json'))('@playwright/test')
  const server = createServer((request, response) => {
    const name = new URL(request.url, 'http://localhost').pathname.slice(1) || 'index.html'
    response.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    response.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    if (!existsSync(join(here, probe, name))) { response.statusCode = 404; return response.end() }
    response.setHeader('Content-Type', name.endsWith('.html') ? 'text/html' : 'text/javascript')
    response.end(readFileSync(join(here, probe, name)))
  }).listen(0)
  const all = {}
  for (const [name, engine] of Object.entries({ chromium, webkit })) {
    const browser = await engine.launch()
    const tab = await browser.newPage()
    const events = []
    tab.on('console', (message) => events.push({ kind: 'log', text: message.text() }))
    await tab.goto(`http://localhost:${server.address().port}/`)
    await tab.waitForSelector('#result[data-done]', { timeout: 120_000 })
    all[name] = { version: browser.version(), lines: lines(events) }
    await browser.close()
  }
  server.close()
  return all
}

function summarize(result) {
  const runs = result.desktop ? Object.entries(result.desktop).map(([name, one]) => [`${name} ${one.version}`, one.lines])
    : [[`iPhone iOS ${result.os} (${result.status}${result.error ? `: ${result.error}` : ''})`, result.lines]]
  for (const [where, list] of runs) {
    console.log(`\n${where}`)
    if (probe === 'memory') {
      for (const one of list.filter((line) => !line.start)) {
        console.log(`  ${one.phase.padEnd(5)} ${one.label.padEnd(30)} ${String(one.count).padStart(4)} held, grow ${one.grew}${one.error ? `; ${one.error}` : ''}`)
      }
    } else if (probe === 'transport') {
      for (const one of list) {
        console.log(`  ${one.phase} (fromBase64: ${one.fromBase64})`)
        for (const [label, times] of Object.entries(one.results)) {
          console.log(`    ${label.padEnd(20)} ${times.medianMS.toFixed(3).padStart(8)} ms  (p10 ${times.p10MS.toFixed(3)}, p90 ${times.p90MS.toFixed(3)}, n ${times.n})`)
        }
      }
    } else {
      const views = [...new Set(list.map((line) => line.view))]
      for (const label of ['attached', 'detached-default', 'detached-throttle', 'detached-none']) {
        const mine = list.filter((line) => line.view === label)
        if (!mine.length) { console.log(`  ${label.padEnd(18)} no reports`); continue }
        const last = mine.at(-1)
        const gaps = mine.slice(1).map((line, index) => line.elapsedMS - mine[index].elapsedMS)
        console.log(`  ${label.padEnd(18)} ${String(mine.length).padStart(3)} reports over ${(last.at / 1000).toFixed(1)} s page time; ` +
          `timer ${last.ticks}, worker ${last.workerTicks} (10/s expected), work ${last.work}; largest gap ${Math.round(Math.max(0, ...gaps))} ms`)
      }
      if (!views.length) console.log('  no view reported')
    }
  }
}
