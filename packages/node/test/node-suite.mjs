// Node's own tests (test/parallel, at the Node version the runtime reports) run in the runtime in a browser, each as
// `node test/parallel/<test>` through @repogo/runtime's exec, as a terminal or RepoGo runs node. A test passes when
// its process exits 0, as Node's own tools/test.py has it. Every selected test runs on this Mac's Node first: one that
// fails there (the wrong Node, or this harness) is left out of the counts, so a failure is the runtime's.
//   node test/node-suite.mjs path events url             tests named test-<category>[-…], in Playwright's Chromium
//   node test/node-suite.mjs buffer --browser webkit     in Playwright's WebKit
//   node test/node-suite.mjs --tests test-path-join.js   these tests only (comma-separated)
//   node test/node-suite.mjs path --node                 the real-Node baseline only
// Options: --concurrency <n> (4) processes at once, --timeout <ms> (30000) per test, --verbose every failure's output.
// Needs Node's tests in .repos/node (`bun run repos` from the repo's root) and the shipped runtime
// (Sources/WebRuntime/Runtime/node, `bun run ship`); it bundles @repogo/runtime's source for its page with Bun.
// Saves benchmarks/<date>_<time>_node-suite-<browser>.json: every test's result, with the commit and the browser.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const root = path.join(import.meta.dirname, '..', '..', '..')
const nodeRepo = path.join(root, '.repos', 'node')
const testRoot = path.join(nodeRepo, 'test')
const runtimeFolder = path.join(root, 'Sources', 'WebRuntime', 'Runtime', 'node')
const sdkSource = path.join(root, 'packages', 'runtime', 'src', 'index.ts')
// The checks every run starts with, in test/.repogo-harness: the harness must see a pass as a pass and each kind of
// failure as one, mustCall's check at exit included, before its counts mean anything.
const HARNESS = '.repogo-harness'
const checks = {
  'pass.js': ["require('../common')\nconsole.log('ok')\n", 'pass'],
  'must-call.js': ["const common = require('../common')\ncommon.mustCall(() => {})\n", 'fail'],
  'late-throw.js': ["require('../common')\nsetTimeout(() => { throw new Error('late') }, 10)\n", 'fail'],
  'exit-code.js': ["require('../common')\nprocess.exitCode = 3\n", 'fail'],
  'assert.js': ["require('../common')\nrequire('assert').strictEqual(1, 2)\n", 'fail'],
}

const argv = process.argv.slice(2)
const option = (name, fallback) => {
  const at = argv.indexOf(`--${name}`)
  return at === -1 ? fallback : argv[at + 1]
}
const valued = new Set(['--browser', '--concurrency', '--timeout', '--tests'])
const categories = argv.filter((arg, at) => !arg.startsWith('--') && !valued.has(argv[at - 1]))
const browserName = option('browser', 'chromium')
const concurrency = Number(option('concurrency', 4))
const timeout = Number(option('timeout', 30_000))
const nodeOnly = argv.includes('--node')
const verbose = argv.includes('--verbose')

const reported = /NODE_VERSION = '([\d.]+)'/.exec(fs.readFileSync(path.join(root, 'packages/node/src/process.js'), 'utf8'))[1]
if (!fs.existsSync(path.join(testRoot, 'parallel'))) throw new Error('No Node tests in .repos/node: run `bun run repos` from the repo root')
const testsVersion = execFileSync('git', ['-C', nodeRepo, 'describe', '--tags'], { encoding: 'utf8' }).trim()
if (testsVersion !== `v${reported}`) throw new Error(`.repos/node is ${testsVersion}, the runtime reports v${reported}: run \`bun run repos\``)
if (process.version !== `v${reported}`) console.warn(`This Mac's Node is ${process.version}, not v${reported}: the baseline may differ`)

// MARK: selection

const all = fs.readdirSync(path.join(testRoot, 'parallel')).filter((name) => /^test-.*\.(c|m)?js$/.test(name)).sort()
const named = option('tests', '')
const selected = named
  ? named.split(',').map((name) => (/\.(c|m)?js$/.test(name) ? name : `${name}.js`))
  : all.filter((name) => categories.some((category) => name.startsWith(`test-${category}-`) || name.startsWith(`test-${category}.`)))
if (selected.length === 0) throw new Error('No tests selected: name categories (path, buffer) or --tests')
const categoryOf = (name) => categories.find((category) => name.startsWith(`test-${category}-`) || name.startsWith(`test-${category}.`)) ?? 'named'

// What test.py wouldn't run here, or can't with `node <test>` alone: parallel.status's SKIPs for every system and
// macOS, and tests with `// Flags:` (Node's own flags, which the runtime's node takes few of).
const skips = new Map()
let section = true
for (const line of fs.readFileSync(path.join(testRoot, 'parallel', 'parallel.status'), 'utf8').split('\n')) {
  const header = /^\[(.*)\]/.exec(line)
  if (header) section = header[1] === 'true' || /^\$system==macos$/.test(header[1].trim())
  const entry = /^(test-[\w-]+)\s*:\s*(.*)$/.exec(line)
  if (section && entry && /SKIP/.test(entry[2])) skips.set(entry[1], 'parallel.status: SKIP')
}
const plan = selected.map((name) => {
  const source = fs.readFileSync(path.join(testRoot, 'parallel', name), 'utf8')
  const flags = /^\/\/ Flags: (.*)$/m.exec(source)?.[1]
  const skip = skips.get(name.replace(/\.(c|m)?js$/, '')) ?? (flags ? `flags: ${flags}` : null)
  return { name, category: categoryOf(name), source, skip }
})
const runnable = plan.filter((test) => !test.skip)

// MARK: real Node

// Node walks up from a test to the nearest package.json for its module type, and above .repos/node is this repo's,
// "type": "module": a checkout of Node alone would find none, so the tests are CommonJS.
if (!fs.existsSync(path.join(nodeRepo, 'package.json'))) fs.writeFileSync(path.join(nodeRepo, 'package.json'), '{ "type": "commonjs" }\n')
fs.mkdirSync(path.join(testRoot, HARNESS), { recursive: true })
for (const [name, [source]] of Object.entries(checks)) fs.writeFileSync(path.join(testRoot, HARNESS, name), source)
const checkPaths = Object.keys(checks).map((name) => `test/${HARNESS}/${name}`)

async function pool(items, limit, run) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async (_, slot) => {
    while (next < items.length) {
      const at = next++
      results[at] = await run(items[at], slot)
    }
  }))
  return results
}

function runNode(file, slot) {
  return new Promise((resolve) => {
    const start = performance.now()
    const child = spawn(process.execPath, [file], { cwd: nodeRepo, env: { ...process.env, NODE_TEST_WORKER_ID: String(slot) } })
    let output = ''
    child.stdout.on('data', (chunk) => (output = (output + chunk).slice(-8000)))
    child.stderr.on('data', (chunk) => (output = (output + chunk).slice(-8000)))
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout)
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      resolve({ code: signal ? null : code, timedOut: signal === 'SIGKILL', ms: Math.round(performance.now() - start), output })
    })
  })
}

// A test that skips itself (common.skip: "1..0 # Skipped: <why>", exit 0) is a skip, as Node's tools/test.py counts
// it: on this Mac's Node that leaves it out; in the runtime it means a feature the test looks for is missing.
const verdict = ({ code, timedOut, crashed, output = '' }) =>
  crashed ? 'crash' : timedOut ? 'timeout' : code === 0 ? (/^1\.\.0 # Skipped/m.test(output) ? 'skip' : 'pass') : 'fail'
function checkHarness(results, where) {
  const wrong = Object.entries(checks).filter(([, [, expected]], at) => verdict(results[at]) !== expected)
  if (wrong.length) {
    for (const [name] of wrong) {
      const result = results[Object.keys(checks).indexOf(name)]
      console.error(`${where}: ${name} was ${verdict(result)} (exit ${result.code}):\n${result.output.slice(-2000)}`)
    }
    throw new Error(`${where}: the harness's checks failed, so its counts can't be trusted`)
  }
}

console.log(`${plan.length} tests (${runnable.length} to run, ${plan.length - runnable.length} skipped), Node ${testsVersion}'s, on this Mac's Node first`)
checkHarness(await pool(checkPaths, concurrency, runNode), 'Node')
const baseline = await pool(runnable, concurrency, (test, slot) => runNode(`test/parallel/${test.name}`, slot))
runnable.forEach((test, at) => (test.node = { verdict: verdict(baseline[at]), ms: baseline[at].ms }))
const counted = runnable.filter((test) => test.node.verdict === 'pass')
console.log(`Node: ${counted.length} of ${runnable.length} pass; the ${runnable.length - counted.length} that don't are left out`)

// MARK: the browser

let browserInfo = null
if (!nodeOnly) {
  // The files the tests read: common/ whole, and the fixtures (52 MB in all) their sources name, each entry up to 8 MB.
  const files = { ...treeOf('common') }
  // The one change to Node's tests, in the browser's copy only: common's check at exit that no global leaked takes a
  // browser worker's own globals (postMessage, indexedDB), which a blank Worker in the same browser lists
  // (REPOGO_HOST_GLOBALS, from the page), as known. Its allowlist holds values, so NODE_TEST_KNOWN_GLOBALS can't name
  // them. Whatever else the runtime puts on the global still fails it.
  files['test/common/index.js'] = { text: `${fs.readFileSync(files['test/common/index.js'], 'utf8')}
` +
    "if (process.env.REPOGO_HOST_GLOBALS) module.exports.allowGlobals(...process.env.REPOGO_HOST_GLOBALS.split(',').map((name) => globalThis[name]))\n" }
  for (const name of Object.keys(checks)) files[`test/${HARNESS}/${name}`] = path.join(testRoot, HARNESS, name)
  for (const test of counted) files[`test/parallel/${test.name}`] = path.join(testRoot, 'parallel', test.name)
  const literals = new Set()
  for (const source of [...counted.map((test) => test.source), ...Object.values(treeOf('common')).map((file) => fs.readFileSync(file, 'utf8'))]) {
    for (const match of source.matchAll(/['"`]([^'"`\n]{1,200})['"`]/g)) for (const part of match[1].split('/')) literals.add(part)
  }
  for (const entry of fs.readdirSync(path.join(testRoot, 'fixtures'))) {
    if (!literals.has(entry)) continue
    const tree = treeOf(`fixtures/${entry}`)
    const bytes = Object.values(tree).reduce((sum, file) => sum + fs.statSync(file).size, 0)
    if (bytes <= 8 * 1024 * 1024) Object.assign(files, tree)
  }

  const sdk = await bundleSDK()
  const { server, port } = await serve(files, sdk)
  const { chromium, webkit } = await import('playwright')
  const browser = await { chromium, webkit }[browserName].launch()
  browserInfo = { name: browserName, version: browser.version() }
  console.log(`${browserName} ${browser.version()}: ${counted.length} tests, ${Object.keys(files).length} files`)
  // Each result comes back as its test ends, so a page that crashes (out of memory: some tests allocate gigabytes)
  // loses only the tests it was running. Those are recorded as crashes, and a new page runs the rest.
  const run = async (tests) => {
    const results = new Map()
    while (results.size < tests.length) {
      const running = new Set()
      const page = await browser.newPage()
      page.on('pageerror', (error) => console.error(`page: ${error.message}`))
      await page.exposeFunction('suiteStarted', (test) => running.add(test))
      await page.exposeFunction('suiteEnded', (test, result) => (running.delete(test), results.set(test, result)))
      try {
        await page.goto(`http://localhost:${port}/`)
        if (!(await page.evaluate(() => crossOriginIsolated))) throw new Error('The suite page is not cross-origin isolated')
        await page.evaluate(([origin, tests, concurrency, timeout]) => window.runSuite({ origin, tests, concurrency, timeout }),
          [`http://suite.localhost:${port}`, tests.filter((test) => !results.has(test)), concurrency, timeout])
      } catch (error) {
        // Chromium says the target crashed; WebKit may say the page's context was destroyed.
        if (!/crash|closed|destroyed/i.test(error.message)) throw error
        console.error(`The page crashed with ${running.size} tests running; a new page runs the rest`)
        for (const test of running) results.set(test, { code: null, crashed: true, ms: 0, output: 'The page crashed while this test ran' })
      } finally {
        await page.close().catch(() => {})
      }
    }
    return tests.map((test) => results.get(test))
  }
  try {
    checkHarness(await run(checkPaths), browserName)
    const results = await run(counted.map((test) => `test/parallel/${test.name}`))
    counted.forEach((test, at) => (test.browser = { verdict: verdict(results[at]), code: results[at].code, ms: results[at].ms,
      error: firstError(results[at].output), output: results[at].output }))
  } finally {
    await browser.close()
    server.close()
  }
}

// MARK: report

const rows = new Map()
for (const test of plan) {
  const row = rows.get(test.category) ?? { tests: 0, skipped: 0, nodeFails: 0, pass: 0, fail: 0, timeout: 0, skip: 0, crash: 0 }
  rows.set(test.category, row)
  row.tests++
  if (test.skip) row.skipped++
  else if (test.node.verdict !== 'pass') row.nodeFails++
  else if (test.browser) row[test.browser.verdict]++
}
console.log(`\n${'category'.padEnd(16)} tests  skip  node✗  ${nodeOnly ? '' : 'pass  fail  timeout  skips itself  crash'}`)
for (const [category, row] of rows) {
  const rate = nodeOnly ? '' : `${String(row.pass).padStart(4)}  ${String(row.fail).padStart(4)}  ${String(row.timeout).padStart(7)}  ${String(row.skip).padStart(12)}  ${String(row.crash).padStart(5)}   ${Math.round((100 * row.pass) / Math.max(1, row.tests - row.skipped - row.nodeFails))}%`
  console.log(`${category.padEnd(16)} ${String(row.tests).padStart(5)}  ${String(row.skipped).padStart(4)}  ${String(row.nodeFails).padStart(5)}  ${rate}`)
}
if (!nodeOnly) {
  const failed = counted.filter((test) => test.browser.verdict !== 'pass')
  if (failed.length) console.log('\nFailures:')
  for (const test of failed) {
    console.log(`  ${test.name}: ${test.browser.verdict === 'timeout' ? `timed out after ${timeout} ms` : `exit ${test.browser.code}`}: ${test.browser.error}`)
    if (verbose) console.log(test.browser.output.replace(/^/gm, '    '))
  }
}

const commit = execFileSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()
const dirty = execFileSync('git', ['-C', root, 'status', '--short'], { encoding: 'utf8' }).trim()
const stamp = new Date().toISOString().replace('T', '_').replace(/:/g, '-').slice(0, 19)
const out = path.join(root, 'benchmarks', `${stamp}_node-suite-${nodeOnly ? 'node' : browserName}.json`)
fs.writeFileSync(out, JSON.stringify({
  commit: dirty ? `${commit}+wt` : commit, uncommitted: dirty ? dirty.split('\n') : [], runtime: fs.readFileSync(path.join(runtimeFolder, 'version'), 'utf8').trim(),
  tests: testsVersion, node: process.version, browser: browserInfo, platform: `${os.platform()} ${os.arch()}`, concurrency, timeout, categories, named: named || null,
  summary: Object.fromEntries(rows),
  results: plan.map(({ name, category, skip, node, browser }) => ({ name, category, skip, node, browser: browser && { ...browser, output: browser.verdict === 'pass' ? undefined : browser.output } })),
}, null, 2))
console.log(`\nSaved ${path.relative(root, out)}`)

// MARK: helpers

function treeOf(folder) {
  const tree = {}
  if (fs.statSync(path.join(testRoot, folder)).isFile()) return { [`test/${folder}`]: path.join(testRoot, folder) }
  const walk = (relative) => {
    for (const entry of fs.readdirSync(path.join(testRoot, relative), { withFileTypes: true })) {
      const child = `${relative}/${entry.name}`
      if (entry.isDirectory()) walk(child)
      else if (entry.isFile()) tree[`test/${child}`] = path.join(testRoot, child)
    }
  }
  walk(folder)
  return tree
}

function firstError(output) {
  // Not the exec's own banner, "Running node <test>: …", which names the test.
  const lines = output.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('Running node '))
  return (lines.find((line) => /Error|error:|assert|Cannot|not a function|is not|Unexpected/.test(line)) ?? lines.at(-1) ?? 'no output').slice(0, 240)
}

// @repogo/runtime for the page, from source: its dist imports xterm by name, which a page can't resolve.
async function bundleSDK() {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'node-suite-'))
  execFileSync('bun', ['build', sdkSource, '--target', 'browser', '--format', 'esm', '--outfile', path.join(out, 'sdk.js')], { stdio: 'pipe' })
  return fs.readFileSync(path.join(out, 'sdk.js'))
}

// localhost:<port> is the suite's page, cross-origin isolated, with the test files under /tree/; suite.localhost:<port>
// is the session's origin, serving the shipped runtime as apps/demo's lib/node-site.ts does.
function serve(files, sdk) {
  const isolated = { 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Opener-Policy': 'same-origin', 'Cache-Control': 'no-store' }
  const types = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', wasm: 'application/wasm', svg: 'image/svg+xml' }
  const server = http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost')
    const host = (request.headers.host ?? '').split(':')[0]
    const send = (status, headers, body) => {
      response.writeHead(status, headers)
      response.end(body)
    }
    if (host === 'suite.localhost') {
      const name = pathname.startsWith('/__repogo/node/runtime/') ? pathname.slice('/__repogo/node/runtime/'.length) : null
      const file = name && !name.includes('/') && path.join(runtimeFolder, name)
      if (!file || !fs.existsSync(file)) return send(404, { 'Content-Type': 'text/plain' }, 'Not found')
      return send(200, { 'Content-Type': types[path.extname(file).slice(1)] ?? 'application/octet-stream', 'Cache-Control': 'no-cache',
        'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Resource-Policy': 'cross-origin',
        ...(name === 'sw.js' && { 'Service-Worker-Allowed': '/' }) }, fs.readFileSync(file))
    }
    if (pathname === '/') return send(200, { ...isolated, 'Content-Type': types.html }, suitePage())
    if (pathname === '/sdk.js') return send(200, { ...isolated, 'Content-Type': types.js }, sdk)
    if (pathname === '/files.json') return send(200, { ...isolated, 'Content-Type': 'application/json' }, JSON.stringify(Object.keys(files)))
    if (pathname.startsWith('/tree/')) {
      const file = files[decodeURIComponent(pathname.slice('/tree/'.length))]
      if (!file) return send(404, isolated, 'Not found')
      return send(200, { ...isolated, 'Content-Type': 'application/octet-stream' }, typeof file === 'string' ? fs.readFileSync(file) : file.text)
    }
    send(404, isolated, 'Not found')
  })
  return new Promise((resolve) => server.listen(0, 'localhost', () => resolve({ server, port: server.address().port })))
}

// The page: a session with every file handed over and shared (exec needs them shared), then each test as its own
// `node` process, `concurrency` at once, each with a NODE_TEST_WORKER_ID of its own as test.py gives them (their
// tmpdir is test/.tmp.<id>). A test that outlives `timeout` is killed.
function suitePage() {
  return `<!doctype html><meta charset="utf-8"><title>Node's tests in the runtime</title><pre id="log"></pre>
<script type="module">
import { boot } from '/sdk.js'
const say = (line) => (document.getElementById('log').textContent += line + '\\n')
async function loadFiles() {
  const names = await (await fetch('/files.json')).json()
  const files = {}
  let next = 0
  await Promise.all(Array.from({ length: 16 }, async () => {
    while (next < names.length) {
      const name = names[next++]
      files[name] = new Uint8Array(await (await fetch('/tree/' + encodeURIComponent(name))).arrayBuffer())
    }
  }))
  return files
}
let files = null
// What a blank Worker in this browser has on its global: the environment's, not the runtime's.
const hostGlobals = new Promise((resolve) => {
  const worker = new Worker(URL.createObjectURL(new Blob(['const names = []; for (const name in self) names.push(name); postMessage(names)'], { type: 'text/javascript' })))
  worker.onmessage = ({ data }) => (resolve(data.join(',')), worker.terminate())
})
let runtime = null
let session = null
async function open(origin) {
  files ??= await loadFiles()
  runtime ??= boot({ origin })
  session = await runtime.create({ files: { ...files }, sharedFiles: true })
}
window.runSuite = async ({ origin, tests, concurrency, timeout }) => {
  const results = new Array(tests.length)
  let next = 0
  await Promise.all(Array.from({ length: concurrency }, async (_, slot) => {
    while (next < tests.length) {
      const at = next++
      await window.suiteStarted?.(tests[at])
      results[at] = await runOne(origin, tests[at], slot, timeout)
      await window.suiteEnded?.(tests[at], results[at])
      say(tests[at] + ': ' + results[at].code + (results[at].timedOut ? ' (timed out)' : ''))
    }
  }))
  return results
}
let opening = null
async function runOne(origin, test, slot, timeout) {
  while (!session) await (opening ??= open(origin).finally(() => (opening = null)))
  const current = session
  const start = performance.now()
  let output = ''
  const read = async (stream) => {
    const reader = stream.getReader()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      output = (output + value).slice(-8000)
    }
  }
  let child
  try {
    child = await current.exec('node', [test], { env: { NODE_TEST_WORKER_ID: String(slot), REPOGO_HOST_GLOBALS: await hostGlobals } })
  } catch (error) {
    return { code: null, timedOut: false, ms: 0, output: 'exec failed: ' + error.message }
  }
  const streams = Promise.all([read(child.stdout), read(child.stderr)]).catch(() => {})
  let timer
  const code = await Promise.race([child.exited, new Promise((resolve) => (timer = setTimeout(() => resolve('timeout'), timeout)))])
  clearTimeout(timer)
  if (code === 'timeout') {
    // exec's kill ends this process only (session.ts), so the session runs on.
    child.kill()
    return { code: null, timedOut: true, ms: timeout, output }
  }
  await Promise.race([streams, new Promise((resolve) => setTimeout(resolve, 500))])
  return { code, timedOut: false, ms: Math.round(performance.now() - start), output }
}
</script>`
}
