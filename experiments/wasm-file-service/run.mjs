// bun experiments/wasm-file-service/run.mjs [--quick] [--engines chromium,webkit] [--tests-only]
// Freezes one build (store.wasm, memory.js bundles shipped and patched, harness), then per engine: correctness for
// every variant (timing is skipped if any fails), cold initialization on fresh pages, timing on fresh pages in
// rotating variant order with an OS CPU reading per operation, and retained memory. Writes
// benchmarks/<date>_<time>_wasm-file-service.json. Needs `node build.mjs` first and the demo's Playwright browsers.
import { mkdtempSync, cpSync, symlinkSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir, cpus, release } from 'node:os'
import { resolve, join, extname } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { before, after } from './growth-patch.mjs'

const here = import.meta.dirname
const repo = resolve(here, '../..')
const argv = process.argv.slice(2)
const quick = argv.includes('--quick')
const testsOnly = argv.includes('--tests-only')
const engines = (argv[argv.indexOf('--engines') + 1] && argv.includes('--engines') ? argv[argv.indexOf('--engines') + 1] : 'chromium,webkit').split(',')
const VARIANTS = ['memory-js', 'memory-js-growth', 'js-growth', 'wasm-direct', 'wasm-service']
const hash = (x) => createHash('sha256').update(x).digest('hex')
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim()

// Freeze: everything the pages load goes into one folder, hashed.
const frozen = mkdtempSync(join(tmpdir(), 'wasm-file-service-'))
const source = join(frozen, 'src-snapshot')
cpSync(join(repo, 'packages/node/src'), join(source, 'src'), { recursive: true })
symlinkSync(join(repo, 'packages/node/node_modules'), join(source, 'node_modules'))
writeFileSync(join(source, 'entry.js'), "export { files } from './src/files.js'; export { answerValue } from './src/answers.js'")
const memorySource = readFileSync(join(source, 'src/memory.js'), 'utf8')
if (memorySource.split(before).length !== 2) throw new Error('memory.js write changed: review growth-patch.mjs before running')
const aliases = { buffer: 'node_modules/buffer/index.js', events: 'node_modules/events/events.js', string_decoder: 'node_modules/string_decoder/lib/string_decoder.js', process: 'src/process-shim.cjs' }
for (const [name, text] of [['memory-base.js', memorySource], ['memory-growth.js', memorySource.replace(before, after)]]) {
  writeFileSync(join(source, 'src/memory.js'), text)
  const built = await Bun.build({ entrypoints: [join(source, 'entry.js')], target: 'browser', format: 'esm', plugins: [{ name: 'aliases', setup(build) {
    build.onResolve({ filter: /^(buffer|events|string_decoder|process)$/ }, (args) => ({ path: join(source, aliases[args.path]) }))
  } }] })
  if (!built.success) throw new Error(String(built.logs))
  writeFileSync(join(frozen, name), await built.outputs[0].text())
}
if (!existsSync(join(here, 'dist/store.wasm'))) throw new Error('Run `node build.mjs` first')
cpSync(join(here, 'dist/store.wasm'), join(frozen, 'store.wasm'))
for (const file of ['protocol.js', 'service.js', 'js-store.js', 'tests.js', 'scenarios.js', 'caller.js']) cpSync(join(here, file), join(frozen, file))
cpSync(join(repo, 'benchmarks/micro/timing.js'), join(frozen, 'timing.js'))
writeFileSync(join(frozen, 'index.html'), `<!doctype html><script type="module">
const worker = new Worker('./caller.js', { type: 'module' })
const waiting = new Map(); let next = 0
const ready = new Promise((r) => { worker.onmessage = ({ data }) => { if (data.ready) return r(); const p = waiting.get(data.id); waiting.delete(data.id); data.error ? p.reject(new Error(data.error)) : p.resolve(data.result) } })
worker.onerror = (e) => { for (const p of waiting.values()) p.reject(new Error('caller worker: ' + e.message)) }
window.ask = async (command, args) => { await ready; const id = next++; return new Promise((resolve, reject) => { waiting.set(id, { resolve, reject }); worker.postMessage({ id, command, ...args }) }) }
window.memory = async () => { if (!self.crossOriginIsolated || !performance.measureUserAgentSpecificMemory) return { unavailable: 'measureUserAgentSpecificMemory not available' }
  let r; try { r = await performance.measureUserAgentSpecificMemory() } catch (e) { return { unavailable: String(e) } } return { bytes: r.bytes, breakdown: r.breakdown.filter((b) => b.bytes).map((b) => ({ bytes: b.bytes, types: b.types, scope: b.attribution.map((a) => a.scope) })) } }
window.ready = true
</script>`)
const artifacts = Object.fromEntries(readdirSync(frozen).filter((f) => f !== 'src-snapshot').map((f) => [f, hash(readFileSync(join(frozen, f)))]))

const report = {
  finding: ['wasm-file-service', 'memory-append-growth'], startedAt: new Date().toISOString(), commit: git('rev-parse', 'HEAD'),
  workingTree: git('status', '--short'), host: { cpu: cpus()[0].model, cores: cpus().length, os: release() }, frozen, artifacts,
  sourceHashes: Object.fromEntries(['memory.js', 'files.js', 'answers.js'].map((f) => [f, hash(readFileSync(join(repo, 'packages/node/src', f)))])),
  harnessHashes: Object.fromEntries(['run.mjs', 'growth-patch.mjs', 'src/lib.rs', 'build.mjs', 'Cargo.toml', 'Cargo.lock'].filter((f) => existsSync(join(here, f))).map((f) => [f, hash(readFileSync(join(here, f)))])),
  conditions: quick ? 'QUICK (smoke): not for results' : 'Fresh page per cold sample and per timing round; variant order rotates and reverses per round. timeOps: 7 samples, 20 ms target, 100 ms warmup. CPU: OS CPU time of every process descended from the runner (the browser and its helpers), around a fixed iteration count. Background activity uncontrolled.',
  engines: {},
}

const types = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm' }
const server = createServer((req, res) => {
  const name = req.url.split('?')[0].slice(1) || 'index.html'
  if (!artifacts[name]) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': types[extname(name)], 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cache-Control': 'no-store' })
  res.end(readFileSync(join(frozen, name)))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/`

// CPU time (ms) or resident memory (bytes) of every process below this one (ps: 10 ms CPU resolution on macOS).
function treeRSS() {
  return tree('rss=', (rss) => Number(rss) * 1024)
}
function treeCPUms() {
  return tree('time=', (time) => time.split(':').map(Number).reduce((total, part) => total * 60 + part, 0) * 1000)
}
// WebKit's helper processes (WebContent, where the page and its workers run) are started by launchd, not by this
// process: those under Playwright's WebKit build count too, except any that ran before this run began.
const helpers = () => execFileSync('ps', ['-A', '-o', 'pid=,comm='], { encoding: 'utf8' }).trim().split('\n')
  .filter((l) => l.includes('ms-playwright/webkit')).map((l) => l.trim().split(/\s+/)[0])
const foreignHelpers = new Set(helpers())
report.foreignWebKitProcesses = foreignHelpers.size
function tree(column, parse) {
  const rows = execFileSync('ps', ['-A', '-o', `pid=,ppid=,${column}`], { encoding: 'utf8' }).trim().split('\n').map((l) => l.trim().split(/\s+/))
  const children = new Map()
  for (const [pid, ppid] of rows) children.set(ppid, [...(children.get(ppid) ?? []), pid])
  const launched = helpers().filter((pid) => !foreignHelpers.has(pid))
  const mine = new Set(launched), stack = [String(process.pid), ...launched]
  while (stack.length) for (const c of children.get(stack.pop()) ?? []) if (!mine.has(c)) { mine.add(c); stack.push(c) }
  let total = 0
  for (const [pid, , value] of rows) if (mine.has(pid)) total += parse(value)
  return total
}

const file = report.startedAt.replace('T', '_').replaceAll(':', '-').replace(/\.\d+Z$/, '') + `_wasm-file-service${quick ? '-quick' : ''}${testsOnly ? '-tests' : ''}.json`
const save = () => writeFileSync(join(repo, 'benchmarks', file), JSON.stringify(report, null, 2) + '\n') // after each engine

const rotate = (round) => {
  const order = VARIANTS.map((_, i) => VARIANTS[(i + round) % VARIANTS.length])
  return round % 2 ? order.reverse() : order
}
const { chromium, webkit } = createRequire(join(repo, 'apps/demo/package.json'))('@playwright/test')
let failures = 0
try {
  for (const name of engines) {
    const engine = { chromium, webkit }[name]
    const browser = await engine.launch(name === 'chromium' ? { args: ['--enable-blink-features=ForceEagerMeasureMemory'] } : {})
    const result = (report.engines[name] = { version: browser.version(), tests: {}, cold: [], rounds: [], memory: [] })
    const open = async () => {
      const page = await browser.newPage()
      page.on('pageerror', (e) => console.log(name, 'pageerror', e.message))
      await page.goto(url)
      await page.waitForFunction(() => window.ready)
      if (!(await page.evaluate(() => self.crossOriginIsolated))) throw new Error('page not cross-origin isolated')
      return page
    }
    // A call that hangs fails after 120 s instead of stalling the run (one earlier full run stalled in WebKit's cold
    // pass with no CPU use; it didn't recur).
    const ask = (page, command, args) => Promise.race([page.evaluate(([c, a]) => window.ask(c, a), [command, args]),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`${command} ${args.variant}: no answer in 120 s`)), 120000))])
    try {
      // Correctness first; no timing for an engine where any variant fails.
      for (const variant of VARIANTS) {
        const page = await open()
        try {
          result.tests[variant] = await ask(page, 'test', { variant })
        } catch (error) {
          result.tests[variant] = { harness: { ok: false, error: String(error) } }
        } finally {
          await page.close()
        }
        const failed = Object.entries(result.tests[variant]).filter(([, r]) => !r.ok)
        console.log(name, variant, 'tests', failed.length ? `FAILED ${JSON.stringify(failed)}` : `${Object.keys(result.tests[variant]).length} passed`)
        failures += failed.length
      }
      if (testsOnly || Object.values(result.tests).some((t) => Object.values(t).some((r) => !r.ok))) {
        result.skipped = testsOnly ? 'tests only' : 'timing skipped: a correctness test failed'
        continue
      }
      const rounds = quick ? 1 : 4
      for (let round = 0; round < rounds; round++) {
        for (const variant of rotate(round)) {
          const page = await open()
          try {
            result.cold.push({ round, variant, ...(await ask(page, 'cold', { variant })) })
            console.log(name, 'cold', round, variant, JSON.stringify(result.cold.at(-1)))
          } finally {
            await page.close()
          }
        }
      }
      for (let round = 0; round < rounds; round++) {
        const page = await open()
        const order = rotate(round)
        const entry = { round, order, timing: {}, cpu: {} }
        result.rounds.push(entry)
        try {
          for (const variant of order) {
            entry.timing[variant] = await ask(page, 'time', { variant, options: quick ? { loops: 2, sampleMS: 5, warmupTargetMS: 5 } : {} })
            const errors = Object.entries(entry.timing[variant]).filter(([, r]) => r.status !== 'ok')
            if (errors.length) { failures += errors.length; console.log(name, variant, 'timing errors', JSON.stringify(errors)) }
            console.log(name, round, variant, JSON.stringify(Object.fromEntries(Object.entries(entry.timing[variant]).map(([k, r]) => [k.split(':')[0], r.medianUS && +r.medianUS.toFixed(1)]))))
          }
          // OS CPU around ~300 ms of each operation, in the same order; first the harness alone (no iterations).
          for (let i = 0; i < 3; i++) {
            const cpuBefore = treeCPUms()
            await ask(page, 'repeat', { variant: order[0], name: Object.keys(entry.timing[order[0]])[0], iterations: 0 })
            ;(entry.cpuHarnessOnlyMS ??= []).push(treeCPUms() - cpuBefore)
          }
          for (const variant of order) {
            entry.cpu[variant] = {}
            for (const [op, timed] of Object.entries(entry.timing[variant])) {
              const iterations = Math.max(1, Math.round((quick ? 30000 : 300000) / timed.medianUS))
              const cpuBefore = treeCPUms()
              const { wallMS } = await ask(page, 'repeat', { variant, name: op, iterations })
              entry.cpu[variant][op] = { iterations, wallMS, cpuMS: treeCPUms() - cpuBefore }
            }
          }
        } finally {
          await page.close()
        }
      }
      // Retained memory: a fresh page per variant holding 8 × 1 MiB files built from 4 KiB appends.
      for (let round = 0; round < (quick ? 1 : 2); round++) {
        for (const variant of rotate(round)) {
          const page = await open()
          try {
            await ask(page, 'cold', { variant })
            await new Promise((r) => setTimeout(r, 500))
            const rssBefore = treeRSS()
            const accounted = await ask(page, 'retain', { variant })
            await new Promise((r) => setTimeout(r, 500))
            const rssAfter = treeRSS()
            const measured = await Promise.race([page.evaluate(() => window.memory()), new Promise((r) => setTimeout(() => r({ unavailable: 'no answer in 60 s' }), 60000))])
            result.memory.push({ round, variant, accounted, measured, rssBefore, rssAfter, rssDelta: rssAfter - rssBefore })
            console.log(name, 'memory', variant, JSON.stringify(accounted), 'rss delta', ((rssAfter - rssBefore) / 1048576).toFixed(1), 'MiB', measured.bytes ?? measured.unavailable)
          } finally {
            await page.close()
          }
        }
      }
    } finally {
      await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 30000))])
      save()
    }
  }
} finally {
  server.close()
}
console.log('benchmarks/' + file)
process.exit(failures ? 1 : 0) // keep-alive connections would hold the server open
