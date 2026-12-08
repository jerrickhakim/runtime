// node experiments/opfs-file-read/run.mjs            Chromium and WebKit (Playwright, persistent temporary profiles)
// node experiments/opfs-file-read/run.mjs --phone ID Runtime Lab on a connected iPhone (Lab must be installed)
// Saves benchmarks/<date>_<time>_opfs-file-read[-ios].json and prints a table for benchmarks/LOG.md.
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve, join } from 'node:path'
import { tmpdir, cpus, platform, release } from 'node:os'
// node experiments/opfs-file-read/run.mjs --phone ID --lab-result DIR   re-reads an earlier Lab result instead of running
const folder = import.meta.dirname, repo = resolve(folder, '../..'), phone = process.argv[2] === '--phone' ? process.argv[3] : null
const labResult = process.argv[4] === '--lab-result' ? resolve(process.argv[5]) : null
const median = (a) => { const s = [...a].sort((a, b) => a - b); return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 }
const summarize = (a) => ({ median: median(a), min: Math.min(...a), max: Math.max(...a) })
const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim(), hash = (b) => createHash('sha256').update(b).digest('hex')
const frozen = Object.fromEntries(['index.html', 'worker.js', 'readers.js', 'holder.js'].map((n) => [n, readFileSync(join(folder, n))]))
for (const n of ['store.js', 'store-worker.js', 'store-file.js']) frozen[n] = readFileSync(join(repo, 'packages/node/app', n))
const stamp = new Date().toISOString(), out = join(folder, 'dist', stamp.replaceAll(':', '-'))
mkdirSync(out, { recursive: true })
for (const [n, b] of Object.entries(frozen)) writeFileSync(join(out, n), b)
const report = { schema: 1, experiment: 'opfs-file-read', finding: 'opfs-file-reads', startedAt: stamp, commit: git('rev-parse', 'HEAD'), workingTree: git('status', '--short', '--', 'packages/node/app', 'experiments/opfs-file-read'),
  node: process.version, host: { cpu: cpus()[0]?.model, platform: platform(), release: release() },
  artifacts: Object.fromEntries(Object.entries(frozen).map(([name, b]) => [name, { bytes: b.length, sha256: hash(b) }])), frozenDirectory: out, engines: {} }

if (phone) {
  const checks = join(out, '..', 'checks.json')
  writeFileSync(checks, JSON.stringify([...Array.from({ length: 12 }, (_, i) => ({ selector: `#m${i + 1}` })), { selector: '#done' }]))
  const lab = join(repo, 'apps/lab/scripts/lab.mjs')
  const staged = labResult ? `(re-read ${labResult})` : execFileSync('node', [lab, 'stage', out, '--checks', checks], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim().split('\n').at(-1)
  console.log(`Staged ${staged}; running Runtime Lab on ${phone}`)
  let output
  if (labResult) output = `\n${JSON.stringify({ status: 'passed', result: labResult, reparsed: true })}`
  else try { output = execFileSync('node', [lab, 'run', staged, '--device', phone], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }) } catch (e) { output = String(e.stdout ?? ''); report.runError = String(e.message) }
  try {
    const { status, result } = JSON.parse(output.slice(output.lastIndexOf('\n{'))), file = [join(result, 'report.json'), join(result, 'artifacts/report.json')].find(existsSync)
    const labReport = JSON.parse(readFileSync(file, 'utf8')), runs = new Map()
    report.lab = { status, result, device: phone, os: labReport.os, harnessHash: labReport.harnessHash, phases: labReport.phases }
    const run = (id) => { if (!runs.has(id)) runs.set(id, { results: {} }); return runs.get(id) }
    for (const event of labReport.events ?? []) {
      const text = String(event.text ?? '')
      if (text.startsWith('opfs-file-read-case ')) { const { id, size, mode, value } = JSON.parse(text.slice(20)); (run(id).results[size] ??= {})[mode] = value }
      if (text.startsWith('opfs-file-read-init ')) { const { id, item } = JSON.parse(text.slice(20)); (run(id).initialization ??= []).push(item) }
      if (text.startsWith('opfs-file-read-done ')) {
        // An older page logged everything on this line, and Lab cut it short: keep what came before the summary.
        let body = text.slice(20)
        try { JSON.parse(body) } catch { body = body.slice(0, body.indexOf(',"summary"')) + ',"truncated":true}' }
        const { id, summary, initialization, ...done } = JSON.parse(body)
        Object.assign(run(id), done)
      }
    }
    for (const result of runs.values()) result.summary = Object.fromEntries(Object.entries(result.results).map(([size, byMode]) =>
      [size, Object.fromEntries(Object.entries(byMode).filter(([, runs]) => runs.length).map(([mode, runs]) => [mode, summarize(runs.map((r) => median(r.samplesUS)))]))]))
    let i = 0
    for (const result of runs.values()) { const phase = labReport.phases?.[i++]; report.engines[`ios-${phase?.phase ?? i}`] = { version: `iOS ${labReport.os} WKWebView (Runtime Lab)`, device: phone, thermalState: phase?.thermalState, ...result } }
    if (!runs.size || status !== 'passed') throw new Error(`Lab status ${status}; ${runs.size} captured runs`)
  } catch (error) { report.error = String(error.stack ?? error); report.labOutput = output; process.exitCode = 1 }
} else {
  const server = createServer((req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html', body = frozen[name]
    if (!body) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': name.endsWith('.html') ? 'text/html' : 'text/javascript', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' })
    res.end(body)
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const { chromium, webkit } = createRequire(join(repo, 'packages/node/package.json'))('playwright')
  try {
    for (const [name, engine] of Object.entries({ chromium, webkit })) {
      const profile = mkdtempSync(join(tmpdir(), 'opfs-file-read-profile-'))
      let context
      try {
        context = await engine.launchPersistentContext(profile)
        const page = context.pages()[0] ?? await context.newPage()
        page.on('console', (m) => m.text().startsWith('opfs-') || console.log(`[${name}] ${m.text()}`))
        await page.goto(`http://127.0.0.1:${server.address().port}/`)
        await page.waitForFunction(() => window.result || window.failure, {}, { timeout: 600000 })
        const result = await page.evaluate(() => window.result ?? { error: window.failure })
        report.engines[name] = { version: context.browser()?.version() ?? result.userAgent, storage: 'persistent temporary profile', ...result }
        if (result.error) process.exitCode = 1
      } catch (error) { report.engines[name] = { error: String(error.stack ?? error) }; process.exitCode = 1 }
      finally { await context?.close(); rmSync(profile, { recursive: true, force: true }) }
    }
  } finally { await new Promise((r) => server.close(r)) }
}
report.finishedAt = new Date().toISOString()
const filename = stamp.replace('T', '_').replaceAll(':', '-').replace(/\.\d+Z$/, '') + `_opfs-file-read${phone ? '-ios' : ''}.json`
writeFileSync(join(repo, 'benchmarks', filename), JSON.stringify(report, null, 2) + '\n')

const fmt = (v) => v ? `${v.median.toFixed(2)} [${v.min.toFixed(2)}–${v.max.toFixed(2)}]` : '—'
for (const [name, e] of Object.entries(report.engines)) {
  console.log(`\n### ${name} ${e.version ?? ''}\n`)
  if (e.error || !e.summary) { console.log(`Failed: ${e.error ?? 'no summary'}`); continue }
  const modes = Object.keys(Object.values(e.summary)[0])
  console.log(`| Bytes | ${modes.join(' | ')} |\n|---|${modes.map(() => '---:').join('|')}|`)
  for (const [size, s] of Object.entries(e.summary)) console.log(`| ${size} | ${modes.map((m) => fmt(s[m])).join(' | ')} |`)
  if (e.initialization) console.log(`\nOpen/index ms (median): ${modes.map((m) => { const a = e.initialization.filter((x) => x.mode === m).map((x) => x.openMS); return `${m} ${a.length ? median(a).toFixed(2) : '—'}` }).join(', ')}`)
  console.log(`Checks ${e.checks}; failures ${JSON.stringify(e.failures)}`)
  console.log(`Snapshot: ${JSON.stringify(e.snapshot)}`)
}
console.log(`\nSaved benchmarks/${filename}`)
