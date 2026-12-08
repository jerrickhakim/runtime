// node benchmarks/micro/memory-directories.mjs <baseline node folder> <change node folder>
// Two independent pages/build/engine, alternating baseline/change/baseline/change.
// Saves full samples; the summary is also recorded manually in LOG.md with both build identities.
import { createServer } from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { cpus, release, arch } from 'node:os'
const repo = resolve(import.meta.dirname, '../..')
const [base, change] = process.argv.slice(2)
if (!base || !change) throw new Error('Expected baseline and change runtime folders')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const builds = Object.fromEntries(Object.entries({ base, change }).map(([name, folder]) => {
  const bytes = readFileSync(join(resolve(folder), 'runtime.js'))
  return [name, { folder: resolve(folder), bytes, sha256: hash(bytes) }]
}))
const page = `<!doctype html><script type="module">
import { timeOps } from '/timing.js';
import { memoryDirectoryOps } from '/memory-directory-ops.js';
window.run = async (side) => {
 const R = await import('/' + side + '/runtime.js');
 const results = await timeOps(memoryDirectoryOps(R), { loops: 7, sampleMS: 30, warmupTargetMS: 150 });
 return { results, userAgent: navigator.userAgent };
};
</script>`
const files = { '/': page, '/base/runtime.js': builds.base.bytes, '/change/runtime.js': builds.change.bytes }
for (const name of ['timing.js', 'memory-directory-ops.js']) files['/' + name] = readFileSync(join(import.meta.dirname, name))
const report = { finding: 'memory-directory-index', startedAt: new Date().toISOString(),
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
  workingTree: execFileSync('git', ['status', '--short'], { cwd: repo, encoding: 'utf8' }).trim(),
  host: { cpu: cpus()[0]?.model, os: release(), arch: arch() },
  builds: Object.fromEntries(Object.entries(builds).map(([k, { bytes, ...rest }]) => [k, rest])),
  harnessSHA256: hash(readFileSync(import.meta.filename) + readFileSync(join(import.meta.dirname, 'memory-directory-ops.js')) + readFileSync(join(import.meta.dirname, 'timing.js'))),
  conditions: 'Sequential engines; four fresh pages each in base/change/base/change order. 7 samples, 30 ms target, >=150 ms warmup. Production files() + memory(), 16 children/directory, 16/2048/8192 total files. No Node/Swift disk transport, install, forced GC or OS CPU measurement. Other machine activity uncontrolled.',
  skipped: { ios: 'Desktop candidate experiment; no release or phone deployment.' }, engines: {} }
const server = createServer((req, res) => {
  const body = files[new URL(req.url, 'http://localhost').pathname]
  if (body === undefined) return res.writeHead(404).end()
  res.writeHead(200, { 'Content-Type': req.url === '/' ? 'text/html' : 'text/javascript', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' }); res.end(body)
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
let failures = 0
try {
 const { chromium, webkit } = createRequire(join(repo, 'apps/demo/package.json'))('@playwright/test')
 for (const [name, engine] of Object.entries({ chromium, webkit })) {
  const browser = await engine.launch()
  const runs = []
  report.engines[name] = { version: browser.version(), runs }
  try {
   for (const side of ['base', 'change', 'base', 'change']) {
    const page = await browser.newPage()
    try {
     await page.goto(`http://127.0.0.1:${server.address().port}/`)
     await page.waitForFunction(() => window.run)
     const result = await page.evaluate((side) => Promise.race([window.run(side), new Promise((_, reject) => setTimeout(() => reject(Error('120 second timeout')), 120000))]), side)
     runs.push({ side, ...result })
     failures += Object.values(result.results).filter((x) => x.status !== 'ok').length
     console.log(name, side, JSON.stringify(Object.fromEntries(Object.entries(result.results).map(([key, value]) => [key, value.status === 'ok' ? +value.medianUS.toFixed(3) : value.error]))))
    } catch (error) { runs.push({ side, error: String(error.stack ?? error) }); failures++ }
    finally { await page.close() }
   }
  } finally { await browser.close() }
 }
} finally { await new Promise((done) => server.close(done)) }
report.finishedAt = new Date().toISOString()
const file = report.startedAt.replace('T','_').replaceAll(':','-').replace(/\.\d+Z$/, '') + '_memory-directories.json'
writeFileSync(join(repo, 'benchmarks', file), JSON.stringify(report, null, 2) + '\n')
console.log('Saved benchmarks/' + file)
if (failures) process.exitCode = 1
