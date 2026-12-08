// Native Node is context, not an equivalent storage/backend or an optimization target.
import { createServer } from 'node:http'
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir, cpus, platform, release, arch } from 'node:os'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { makeOps, timeOps } from './ops.js'

const repo = resolve(import.meta.dirname, '../..')
const args = process.argv.slice(2)
const flags = new Set(['--loops', '--sample-ms', '--warmup-ms', '--filter', '--notes', '--build', '--phone'])
const values = {}
for (let i = 0; i < args.length; i++) {
  const arg = args[i]
  if (arg === '--list' || arg === '--help') { values[arg] = true; continue }
  if (i === 0 && !arg.startsWith('--')) { values['--build'] = arg; continue }
  if (!flags.has(arg) || args[i + 1] === undefined) throw new Error(`Unknown or incomplete option: ${arg}; use --help`)
  values[arg] = args[++i]
}
if (values['--help']) {
  console.log('bun run bench:apis [--build folder] [--filter substring] [--loops 7] [--sample-ms 20] [--warmup-ms 100] [--notes text] [--phone device ID] [--list]\nRecords Node, Chromium and WebKit samples in benchmarks/ and LOG.md, or with --phone the iPhone\'s, in Runtime Lab (cold, then a reload). Default build: shipped Runtime/node.')
  process.exit(0)
}
const require = createRequire(import.meta.url)
if (values['--list']) {
  console.log(makeOps(require).map((op) => op.name).filter((name) => name.toLowerCase().includes((values['--filter'] ?? '').toLowerCase())).join('\n'))
  process.exit(0)
}
const options = { loops: Number(values['--loops'] ?? 7), sampleMS: Number(values['--sample-ms'] ?? 20), warmupTargetMS: Number(values['--warmup-ms'] ?? 100), filter: values['--filter'] ?? '' }
const build = resolve(values['--build'] ?? join(repo, 'Sources/WebRuntime/Runtime/node'))
const runtimeBytes = readFileSync(join(build, 'runtime.js'))
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const report = {
  schema: 1, suite: 'runtime-apis', startedAt: new Date().toISOString(),
  commit: git('rev-parse', 'HEAD'), workingTree: git('status', '--short'),
  build: { folder: build, sha256: hash(runtimeBytes) },
  harnessSHA256: hash(['ops.js', 'timing.js', 'fake.js', 'apis.html'].map((file) => readFileSync(join(import.meta.dirname, file), 'utf8')).join('\n')),
  host: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model },
  options, conditions: 'Sequential Node → Chromium → WebKit; warm calibrated batches; fresh ephemeral browser contexts; browser fs uses fake NodeFS, Node fs uses OS tmpdir. No forced GC.',
  notes: values['--notes'] ?? 'Background load uncontrolled; no runtime optimization in this run.',
  skipped: { ios: 'Not run: real-device Runtime Lab measurement remains necessary.' }, engines: {},
}
if (values['--phone']) {
  report.conditions = 'iPhone, Runtime Lab: WKWebView, cross-origin isolated static page, the suite run on load (cold), then again after a reload (warm); warm calibrated batches; fs uses fake NodeFS. No forced GC.'
  report.skipped = { node: 'Not run with --phone.', chromium: 'Not run with --phone.', webkit: 'Not run with --phone (desktop).' }
  report.phoneHarnessSHA256 = hash(readFileSync(join(import.meta.dirname, 'phone.js')))
  Object.assign(report.engines, onPhone(values['--phone']))
} else {
const project = values['--phone'] ? null : mkdtempSync(join(tmpdir(), 'runtime-apis-'))
let server
try {
  mkdirSync(join(project, 'src'))
  mkdirSync(join(project, 'out'))
  for (let i = 0; i < 8; i++) writeFileSync(join(project, 'src', `file${i}.js`), 'x'.repeat(1024))
  console.log(`Node ${process.version}: ${options.filter || 'all operations'}`)
  report.engines.node = { version: process.version, results: await timeOps(makeOps(require, { root: project }), options) }
  const files = Object.fromEntries(['apis.html', 'ops.js', 'timing.js', 'fake.js'].map((file) => [`/${file}`, readFileSync(join(import.meta.dirname, file))]))
  files['/build/runtime.js'] = runtimeBytes
  server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname
    if (!files[path]) return response.writeHead(404).end()
    response.writeHead(200, { 'Content-Type': path.endsWith('.html') ? 'text/html' : 'text/javascript',
      'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' })
    response.end(files[path])
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const { chromium, webkit } = createRequire(join(repo, 'apps/demo/package.json'))('@playwright/test')
  for (const [name, engine] of Object.entries({ chromium, webkit })) {
    let browser
    try {
      browser = await engine.launch()
      console.log(`${name} ${browser.version()}: ${options.filter || 'all operations'}`)
      const page = await browser.newPage()
      page.setDefaultTimeout(600000)
      await page.goto(`http://127.0.0.1:${server.address().port}/apis.html`)
      await page.waitForFunction(() => window.runAPIs)
      // A broken async operation must not hang the whole suite forever.
      const result = await page.evaluate(async (options) => Promise.race([
        window.runAPIs(options),
        new Promise((_, reject) => setTimeout(() => reject(new Error('Suite exceeded 10 minutes')), 600000)),
      ]), options)
      report.engines[name] = { version: browser.version(), ...result }
    } catch (error) {
      report.engines[name] = { version: browser?.version(), error: String(error.stack ?? error) }
    } finally { await browser?.close() }
  }
} finally {
  if (server) await new Promise((resolve) => server.close(resolve))
  rmSync(project, { recursive: true, force: true })
}
}
report.finishedAt = new Date().toISOString()
const rows = Object.keys(Object.values(report.engines).find((engine) => engine.results)?.results ?? {}).map((op) => {
  const row = { op }
  for (const [name, engine] of Object.entries(report.engines)) {
    const result = engine.results?.[op]
    row[`${name} µs`] = result?.status === 'ok' ? +result.medianUS.toFixed(3) : 'ERROR'
    row[`${name} spread %`] = result?.status === 'ok' ? +result.spreadPercent?.toFixed(1) : '—'
  }
  return row
})
console.table(rows)
const stamp = report.startedAt.replace('T', '_').replaceAll(':', '-').replace(/\.\d+Z$/, '')
const filename = `${stamp}_runtime-apis.json`
writeFileSync(join(repo, 'benchmarks', filename), JSON.stringify(report, null, 2) + '\n')
const failures = Object.values(report.engines).flatMap((engine) => engine.error ? [engine.error] : Object.values(engine.results).filter((result) => result.status !== 'ok'))
const engines = Object.entries(report.engines).map(([name, engine]) => `${name} ${engine.version ?? 'unavailable'}`).join(', ')
const revision = report.commit.slice(0, 7) + (report.workingTree ? '+wt' : '')
const logPath = join(repo, 'benchmarks/LOG.md')
let log = readFileSync(logPath, 'utf8')
const lines = log.split('\n')
const table = lines.findIndex((line) => line.startsWith('| Date |'))
if (table < 0 || !lines[table + 1]?.startsWith('|')) throw new Error('Cannot find benchmark log table')
lines.splice(table + 2, 0, `| ${stamp.slice(0, 10)} | \`${revision}\` | API microbench, ${rows.length} cases, ${options.loops} samples | ${engines}${report.skipped.ios ? '; iOS skipped' : '; desktop skipped'} | Benchmark harness | ${failures.length} errors; raw samples below | No |`)
log = lines.join('\n')
log += `\n\n## ${report.startedAt} — Runtime API microbenchmarks\n\nCommit \`${revision}\`. Build SHA-256: \`${report.build.sha256}\` (shipped artifact, not rebuilt automatically).\n\n${engines}. ${Object.entries(report.skipped).map(([name, why]) => `${name}: ${why}`).join(' ')} ${report.conditions}\n\n${options.loops} samples per case, target ${options.sampleMS} ms per batch after at least ${options.warmupTargetMS} ms warm-up, ${rows.length} cases; ${failures.length} errors. Filter: ${JSON.stringify(options.filter)}. Notes: ${report.notes.replaceAll('\n', ' ')}\n\nRaw samples, medians, min/max, machine, build path and dirty-tree details: [${filename}](${filename}). This is a harness baseline, not evidence of an optimization.\n`
writeFileSync(logPath, log)
console.log(`Saved benchmarks/${filename}; updated benchmarks/LOG.md`)
if (failures.length) process.exitCode = 1

// apis.html as a Runtime Lab case (a static folder, cross-origin isolated), with phone.js to run it on load; staged,
// run on the phone, and the results read back from the report's console lines: one engine per page load.
function onPhone(device) {
  const folder = join(repo, 'apps/lab/.runs/runtime-apis')
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(folder, { recursive: true })
  for (const file of ['ops.js', 'timing.js', 'fake.js', 'phone.js']) cpSync(join(import.meta.dirname, file), join(folder, file))
  // Lab's stage leaves out folders named build, so the runtime goes beside the page.
  const html = readFileSync(join(import.meta.dirname, 'apis.html'), 'utf8').replace("'/build/runtime.js'", "'/runtime.js'")
  writeFileSync(join(folder, 'index.html'), html + '<script type="module" src="/phone.js"></script>\n')
  writeFileSync(join(folder, 'runtime.js'), runtimeBytes)
  // Lab waits 30 s per check: 20 markers, one each 20 s, give the suite up to ~7 minutes a load.
  const markers = 20
  const checks = join(folder, '..', 'runtime-apis-checks.json')
  writeFileSync(checks, JSON.stringify([...Array.from({ length: markers }, (_, i) => ({ selector: `#m${i + 1}` })), { selector: '#done' }]))
  const lab = join(repo, 'apps/lab/scripts/lab.mjs')
  const route = `/?markers=${markers}&options=${encodeURIComponent(JSON.stringify(options))}`
  const staged = execFileSync('node', [lab, 'stage', folder, '--route', route, '--checks', checks], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
    .trim().split('\n').at(-1)
  console.log(`iPhone ${device}: ${options.filter || 'all operations'}, in Runtime Lab (${staged})`)
  // A failed reload still leaves the cold run's results in the report.
  let ran
  try {
    ran = execFileSync('node', [lab, 'run', staged, '--device', device], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
  } catch (error) {
    ran = String(error.stdout ?? '')
  }
  const { status, result } = JSON.parse(ran.slice(ran.lastIndexOf('\n{')))
  const file = [join(result, 'report.json'), join(result, 'artifacts', 'report.json')].find((path) => existsSync(path))
  const labReport = file ? JSON.parse(readFileSync(file, 'utf8')) : { events: [] }
  const runs = new Map()
  for (const text of labReport.events.map((event) => String(event.text ?? ''))) {
    if (text.startsWith('runtime-apis ')) {
      const { run, op, result } = JSON.parse(text.slice('runtime-apis '.length))
      if (!runs.has(run)) runs.set(run, { results: {} })
      runs.get(run).results[op] = result
    } else if (text.startsWith('runtime-apis-done ')) {
      const { run, ...done } = JSON.parse(text.slice('runtime-apis-done '.length))
      Object.assign(runs.get(run) ?? {}, done)
    }
  }
  if (!runs.size) throw new Error(`The phone's run (${status}) logged no results; see ${result}`)
  const phases = labReport.phases ?? []
  return Object.fromEntries([...runs.values()].map((run, i) => [`ios-${phases[i]?.phase ?? i + 1}`, {
    version: `iOS ${labReport.os}, iPhone ${device}`, device, lab: { status, result, harnessSHA256: labReport.harnessHash, thermalState: phases[i]?.thermalState }, ...run,
  }]))
}
