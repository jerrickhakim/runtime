// The runtime's fs in a browser worker against NodeFS's real routes, compared case by case with Node's
// own fs on the same folder. Then times sync calls, the cost every Node tool pays.
//   node test/e2e.mjs             the system's WebKit (WKWebView, as on the iPhone) through nodefs-serve --open;
//                            needs a logged-in GUI session, so run it from Terminal
//   node test/e2e.mjs --chromium  Playwright's Chromium; also needs a GUI session
//   node test/e2e.mjs --sim       Mobile Safari on the booted iOS simulator (iOS WebKit); the page POSTs its report
//   node test/e2e.mjs --node      fs.js in Node itself, each sync call sent with curl: the routes and the module
//                            without a browser, so it runs anywhere; no timings
// Add --cached to answer through cached.js (tree and packs) instead of one request per call.
// Add --modules <folder> to require every package in its node_modules with our require and with Node's,
// compared package by package, after rendering React from them to HTML.
// Add --next <folder> to start Next's server on a production build there (`next build` first) and request a
// few pages, compared with Node running the same build.
// Add --tailwind <folder> to compile its src/app/globals.css with @tailwindcss/postcss, compared with Node.
// Add --walk <folder> to walk a whole project instead (a Next app with node_modules, say): every folder
// listed, every file stat'ed and read, from the worker and from Node on this Mac, and timed.
import { execFileSync, spawn } from 'node:child_process'
import nodeFS from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cached } from '../src/cached.js'
import { memory } from '../src/memory.js'
import { createFS } from '../src/fs.js'
import { createRuntime } from '../src/runtime.js'
import { PAGES, assetsOf, bodyText, servePages } from './next.js'
import { packageNames, probe, render } from './packages.js'
import { compileTailwind } from './tailwind.js'
import { cases, escape } from './cases.js'
import { run } from './run.js'
import { walk } from './walk.js'

// The package folder: scripts/ and dist/ are built there, and nodefs-serve serves it as static files.
const packageRoot = path.join(path.dirname(new URL(import.meta.url).pathname), '..')
const cache = process.argv.includes('--cached')
const routes = process.argv.includes('--routes') ? process.argv[process.argv.indexOf('--routes') + 1] : undefined
const pageQuery = (suite) => `suite=${suite}${cache ? '&cache' : ''}${routes ? '&routes=' + encodeURIComponent(routes) : ''}`
const swiftPackage = path.join(packageRoot, '../..')

function fixture() {
  const base = nodeFS.realpathSync(nodeFS.mkdtempSync(path.join(os.tmpdir(), 'node-runtime-')))
  const root = path.join(base, 'site')
  const write = (file, data) => {
    nodeFS.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    nodeFS.writeFileSync(path.join(root, file), data)
  }
  write('package.json', '{"name":"fixture"}\n')
  write('src/index.js', 'export default 1\n')
  write('src/util/a.js', 'a')
  write('.env', 'KEY=é')
  write('with space.txt', 'spaced')
  write('héllo.txt', 'unicode name')
  write('bytes.bin', Buffer.from(Array.from({ length: 256 }, (_, i) => i)))
  write('large.bin', Buffer.alloc(1 << 20, 7))
  nodeFS.mkdirSync(path.join(root, 'empty'))
  nodeFS.symlinkSync('src/index.js', path.join(root, 'link.js'))
  nodeFS.symlinkSync('src', path.join(root, 'srcLink'))
  nodeFS.symlinkSync('missing.js', path.join(root, 'broken'))
  nodeFS.mkdirSync(path.join(base, 'outside'))
  nodeFS.writeFileSync(path.join(base, 'outside/secret.txt'), 'secret')
  nodeFS.symlinkSync('../outside', path.join(root, 'escape'))
  return { base, root }
}

// Node's own fs, with the runtime's paths mapped onto the folder and its answers mapped back.
function rooted(root) {
  const inRoot = (arg) => (typeof arg === 'string' && arg.startsWith('/') ? root + (arg === '/' ? '' : arg) : arg)
  const unroot = (value) => {
    if (typeof value === 'string') return value === root ? '/' : value.replaceAll(root, '')
    if (Array.isArray(value)) return value.map(unroot)
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, unroot(v)]))
    return value
  }
  return async ([name, ...args]) => unroot(await run(nodeFS, [name, ...args.map(inRoot)]))
}

// The worker loads runtime.js bundled for the browser.
function bundle() {
  execFileSync('bun', ['scripts/bundle.mjs'], { cwd: packageRoot, stdio: 'inherit' })
}

// Release, so the timings measure the transport rather than a debug server.
function serve(root, args) {
  bundle()
  execFileSync('swift', ['build', '-c', 'release', '--package-path', swiftPackage, '--product', 'nodefs-serve'], { stdio: 'inherit' })
  const bin = execFileSync('swift', ['build', '-c', 'release', '--package-path', swiftPackage, '--show-bin-path']).toString().trim()
  return spawn(path.join(bin, 'nodefs-serve'), ['--root', root, '--static', packageRoot, ...args], { stdio: ['ignore', 'pipe', 'inherit'] })
}

// What the page reported, from the "result <json>" line nodefs-serve prints before it exits.
function reported(server) {
  let output = ''
  server.stdout.on('data', (data) => (output += data))
  return new Promise((resolve, reject) => {
    server.on('exit', (code) => {
      const line = output.split('\n').find((l) => l.startsWith('result '))
      line ? resolve(JSON.parse(line.slice('result '.length))) : reject(new Error(`nodefs-serve exited ${code}:\n${output}`))
    })
  })
}

// nodefs-serve loads the page in a WKWebView and prints what it reports.
function webkitPage(root, suite) {
  return reported(serve(root, ['--open', `/test/page.html?${pageQuery(suite)}`]))
}

// Mobile Safari on the booted simulator opens the page, which POSTs its report to nodefs-serve.
async function simPage(root, suite) {
  const server = serve(root, [])
  const report = reported(server)
  const port = await listening(server)
  execFileSync('xcrun', ['simctl', 'openurl', 'booted', `http://127.0.0.1:${port}/test/page.html?${pageQuery(suite)}&post`])
  const timeout = setTimeout(() => server.kill(), 600_000)
  try {
    return await report
  } finally {
    clearTimeout(timeout)
  }
}

function listening(server) {
  return new Promise((resolve, reject) => {
    server.stdout.on('data', (data) => {
      const port = /ready (\d+)/.exec(String(data))?.[1]
      if (port) resolve(port)
    })
    server.on('exit', (code) => reject(new Error(`nodefs-serve exited ${code}`)))
  })
}

async function chromiumPage(root, suite) {
  const { chromium } = await import('playwright')
  const server = serve(root, [])
  const port = await listening(server)
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage()
    await page.goto(`http://127.0.0.1:${port}/test/page.html?${pageQuery(suite)}`)
    return await (await page.waitForFunction(() => window.result, null, { timeout: 600_000 })).jsonValue()
  } finally {
    await browser.close()
    server.kill()
  }
}

async function nodePage(root, suite) {
  if (suite === 'walk') throw new Error('--node sends each call through curl, too slow to walk a project')
  if (suite === 'modules' && !cache) throw new Error('--node --modules needs --cached: without it every call is a curl')
  const server = serve(root, [])
  const port = await listening(server)
  try {
    const send = (op, file) => {
      const url = `http://127.0.0.1:${port}/__repogo/node/fs/${op}?path=${encodeURIComponent(file)}`
      // Room for a whole pack, which can reach NodeFS's 32 MB limit.
      const output = execFileSync('curl', ['-s', '-w', '\n%{http_code}', url], { maxBuffer: 64 << 20 })
      const end = output.lastIndexOf(10)
      return { status: Number(String(output.subarray(end + 1))), body: new Uint8Array(output.subarray(0, end)) }
    }
    const curl = { send, sendAsync: async (op, file) => send(op, file) }
    // Next's cache folders reach the disk as they do on the phone, so a second run finds webpack's cache.
    const persist = (op, file, query = {}, bytes) => {
      const fields = new URLSearchParams({ path: file, ...query })
      execFileSync('curl', ['-s', '-o', '/dev/null', '-X', 'POST', '--data-binary', '@-',
        `http://127.0.0.1:${port}/__repogo/node/fs/persist/${op}?${fields}`], { input: bytes ?? new Uint8Array(0) })
    }
    const transport = memory(cache ? cached(curl) : curl, { persist })
    const fs = createFS({ send: transport.send, sendAsync: transport.sendAsync, cwd: () => '/' })
    if (suite === 'next' || suite === 'next-dev') {
      const dev = suite === 'next-dev'
      const runtime = createRuntime({ send: transport.send, sendAsync: transport.sendAsync, changes: transport.changes,
        env: { NODE_ENV: dev ? 'development' : 'production', NEXT_TELEMETRY_DISABLED: '1',
          // NEXT_STACKS=1 shows the stack frames Next hides as its own.
          ...(process.env.NEXT_STACKS ? { __NEXT_SHOW_IGNORE_LISTED: 'true' } : {}),
          // NEXT_DEBUG=<namespaces> turns on Next's debug logging (the `debug` package's DEBUG).
          ...(process.env.NEXT_DEBUG ? { DEBUG: process.env.NEXT_DEBUG } : {}) } })
      // --edit: the page's heading changed on disk once the pages are in, to see the dev server pick it up.
      const page = nodeFS.existsSync(`${root}/src/app/page.tsx`) ? `${root}/src/app/page.tsx` : `${root}/app/page.tsx`
      const original = flag('--edit') ? nodeFS.readFileSync(page, 'utf8') : null
      const edit = original === null ? undefined : async () => {
        const marker = `Edited ${Date.now()}`
        nodeFS.writeFileSync(page, original.replace(/(<h1[^>]*>)[^<]*/, `$1${marker}`))
        return marker
      }
      try {
        const next = await servePages(runtime, { dev, edit, paths: routes?.split(',') })
        // LINGER=<seconds> keeps the server up after the pages, as on the phone, so webpack saves its cache.
        if (process.env.LINGER) await new Promise((done) => setTimeout(done, Number(process.env.LINGER) * 1000))
        return { next, userAgent: `Node ${process.version}, our runtime over curl, cached` }
      } finally {
        if (original !== null) nodeFS.writeFileSync(page, original)
      }
    }
    if (suite === 'tailwind') {
      const runtime = createRuntime({ send: transport.send, sendAsync: transport.sendAsync, env: { NODE_ENV: 'development' } })
      const start = performance.now()
      const css = await compileTailwind(runtime.require)
      return { tailwind: { css, seconds: (performance.now() - start) / 1000 }, userAgent: `Node ${process.version}, our runtime over curl, cached` }
    }
    if (suite === 'modules') {
      const runtime = createRuntime({ send: transport.send, sendAsync: transport.sendAsync, env: { NODE_ENV: 'production' } })
      const start = performance.now()
      let html
      try {
        html = render(runtime.require)
      } catch (error) {
        html = { error: `${error.code ?? 'Error'}: ${error.message}` }
      }
      const renderSeconds = (performance.now() - start) / 1000
      const names = packageNames(runtime.fs)
      const packages = probe(runtime.require, names)
      return {
        modules: { html, renderSeconds, names, packages, seconds: (performance.now() - start) / 1000, touched: [...runtime.builtins.touched] },
        userAgent: `Node ${process.version}, our runtime over curl, cached`,
      }
    }
    const results = []
    for (const one of cases) results.push(await run(fs, one))
    return { results, escape: await run(fs, escape), times: {}, userAgent: `Node ${process.version}, curl transport${cache ? ', cached' : ''}` }
  } finally {
    server.kill()
  }
}

const flag = (name) => process.argv.includes(name)
const engine = flag('--sim') ? simPage : flag('--chromium') ? chromiumPage : flag('--node') ? nodePage : webkitPage

// Node itself serving the same build, in its own process so its patches (fetch, globals) stay out of ours.
function nodePages(folder) {
  const script = `
    const http = require('http')
    const { config } = require('./.next/required-server-files.json')
    process.env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify({ ...config, compress: false })
    const app = require('next')({ dev: false, dir: process.cwd(), conf: { ...config, compress: false }, quiet: true })
    app.prepare().then(() => {
      const server = http.createServer(app.getRequestHandler()).listen(0, async () => {
        const pages = []
        const urls = ${JSON.stringify(PAGES)}
        const assetsOf = ${assetsOf.toString()}
        const bodyText = ${bodyText.toString()}
        for (const url of urls) {
          const response = await fetch('http://localhost:' + server.address().port + url, { headers: { accept: 'text/html,*/*', 'user-agent': 'repogo-node' }, redirect: 'manual' })
          const body = bodyText(response.headers.get('content-type'), new Uint8Array(await response.arrayBuffer()))
          if (url === '/') urls.push(...assetsOf(body))
          pages.push({ url, status: response.status, type: response.headers.get('content-type'), link: response.headers.get('link') ?? '', body })
        }
        // To a file: on a pipe, a large write can be cut short when the process exits.
        require('fs').writeFileSync(${JSON.stringify(path.join(os.tmpdir(), 'next-node-pages.json'))}, JSON.stringify(pages))
        process.exit(0)
      })
    })`
  execFileSync('node', ['-e', script], { cwd: folder, env: { ...process.env, NODE_ENV: 'production' }, stdio: 'ignore' })
  return JSON.parse(nodeFS.readFileSync(path.join(os.tmpdir(), 'next-node-pages.json'), 'utf8'))
}

if (flag('--next')) {
  const folder = nodeFS.realpathSync(process.argv[process.argv.indexOf('--next') + 1])
  const page = await engine(folder, 'next')
  if (page.error) throw new Error(`page: ${page.error}`)
  const ours = page.next
  const theirs = nodePages(folder)
  console.log(page.userAgent)
  console.log(`Next started in ${ours.started.toFixed(2)} s`)
  for (const mine of ours.pages) {
    const node = theirs.find((page) => page.url === mine.url)
    // Assets only our page links to (the font preloads React put in the HTML); Node's page names them in a header.
    if (!node) {
      console.log(`\nours only ${mine.url}: ${mine.error ?? `${mine.status} ${mine.type} ${mine.body.length} bytes in ${mine.seconds.toFixed(2)} s`}`)
      continue
    }
    if (mine.error) {
      console.log(`\nFAIL ${mine.url}: ${mine.error}\n${mine.stack}`)
      continue
    }
    const same = mine.status === node.status && mine.body === node.body && mine.link === node.link
    // React puts font preloads in the Link header when it learns of them before the head goes out, else in
    // the HTML; in WebKit the hints arrive just after. The same fonts are preloaded either way.
    const fontPreloads = /<link rel="preload" href="[^"]+" as="font" crossorigin="" type="font\/woff2"\/>/g
    const samePage = !same && mine.status === node.status && mine.body.replace(fontPreloads, '') === node.body &&
      !mine.link && /as="font"/.test(node.link)
    if (samePage) {
      console.log(`\nsame ${mine.url}, but for where the font preloads go (ours: the HTML; node: the Link header): ours ${mine.status} ${mine.body.length} bytes in ${mine.seconds.toFixed(2)} s`)
      continue
    }
    if (mine.link !== node.link) console.log(`  Link header:\n    ours: ${mine.link}\n    node: ${node.link}`)
    console.log(`\n${same ? 'same' : 'DIFF'} ${mine.url}: ours ${mine.status} ${mine.type} ${mine.body.length} bytes in ${mine.seconds.toFixed(2)} s; node ${node.status} ${node.type} ${node.body.length} bytes`)
    if (!same) {
      const name = mine.url.replace(/\W+/g, '_')
      nodeFS.writeFileSync(path.join(os.tmpdir(), `next${name}.ours.html`), mine.body)
      nodeFS.writeFileSync(path.join(os.tmpdir(), `next${name}.node.html`), node.body)
      console.log(`  both bodies: ${path.join(os.tmpdir(), `next${name}.{ours,node}.html`)}`)
      let at = 0
      while (at < mine.body.length && mine.body[at] === node.body[at]) at++
      console.log(`  first difference at ${at}:\n  ours: ${JSON.stringify(mine.body.slice(Math.max(0, at - 60), at + 140))}\n  node: ${JSON.stringify(node.body.slice(Math.max(0, at - 60), at + 140))}`)
    }
  }
  if (ours.touched.length) console.log(`\nbuilt-ins used that aren't here yet: ${ours.touched.join(', ')}`)
  process.exit(0)
}

// The dev server in the runtime: what each page answered and how long it took. Dev pages carry timestamps
// and ids that change per run, so this reports rather than compares byte for byte.
if (flag('--next-dev')) {
  const folder = nodeFS.realpathSync(process.argv[process.argv.indexOf('--next-dev') + 1])
  const page = await engine(folder, 'next-dev')
  if (page.error) throw new Error(`page: ${page.error}`)
  console.log(page.userAgent)
  console.log(`Next dev started in ${page.next.started.toFixed(2)} s`)
  for (const one of page.next.pages) {
    if (one.error) console.log(`\nFAIL ${one.url}: ${one.error}\n${one.stack}`)
    else console.log(`\n${one.status} ${one.url}: ${one.type} ${one.body.length} bytes in ${one.seconds.toFixed(2)} s` +
      (one.type?.startsWith('text/html') ? ` · title ${JSON.stringify(/<title>([^<]*)/.exec(one.body)?.[1] ?? null)}` : ''))
    // For a stylesheet, which of the page's Tailwind classes it styles.
    if (one.type?.startsWith('text/css')) {
      const classes = ['flex', 'min-h-screen', 'text-zinc-600', 'dark\\:text-zinc-400', 'rounded-lg', 'p-8', 'font-semibold']
      console.log(`  Tailwind classes styled: ${classes.filter((name) => one.body.includes(`.${name}`)).join(', ') || 'none'}`)
    }
    // A failed page's text, which in dev carries the error.
    if (one.status >= 500) console.log(`  ${one.body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600)}`)
  }
  if (page.next.edited !== undefined) {
    console.log(page.next.edited === null ? '\nFAIL the edit to the page never showed' : `\nThe edit to the page showed after ${page.next.edited.toFixed(1)} s`)
  }
  if (page.next.touched.length) console.log(`\nbuilt-ins used that aren't here yet: ${page.next.touched.join(', ')}`)
  process.exit(0)
}

if (flag('--tailwind')) {
  const folder = nodeFS.realpathSync(process.argv[process.argv.indexOf('--tailwind') + 1])
  const page = await engine(folder, 'tailwind')
  if (page.error) throw new Error(`page: ${page.error}`)
  const { createRequire } = await import('node:module')
  const theirs = await compileTailwind(createRequire(path.join(folder, 'package.json')), folder)
  const ours = page.tailwind.css
  console.log(page.userAgent)
  console.log(`Tailwind compiled in ${page.tailwind.seconds.toFixed(2)} s: ours ${ours.length} bytes, node ${theirs.length} bytes: ${ours === theirs ? 'same' : 'DIFFERENT'}`)
  if (ours !== theirs) {
    nodeFS.writeFileSync(path.join(os.tmpdir(), 'tailwind.ours.css'), ours)
    nodeFS.writeFileSync(path.join(os.tmpdir(), 'tailwind.node.css'), theirs)
    console.log(`  both: ${path.join(os.tmpdir(), 'tailwind.{ours,node}.css')}`)
  }
  process.exit(ours === theirs ? 0 : 1)
}

if (flag('--modules')) {
  const folder = nodeFS.realpathSync(process.argv[process.argv.indexOf('--modules') + 1])
  const page = await engine(folder, 'modules')
  if (page.error) throw new Error(`page: ${page.error}`)
  const ours = page.modules
  // Node's own require, from the project's root, with paths written as the runtime's.
  process.env.NODE_ENV = 'production'
  const { createRequire } = await import('node:module')
  const nodeRequire = createRequire(path.join(folder, 'package.json'))
  const unroot = (text) => (text === folder ? '/' : text.replaceAll(folder, ''))
  const nodeHTML = render(nodeRequire)
  const expected = probe(nodeRequire, ours.names, unroot)

  console.log(page.userAgent)
  console.log(`\nReact rendered in ${ours.renderSeconds.toFixed(2)} s:\n  ours: ${JSON.stringify(ours.html)}\n  node: ${JSON.stringify(nodeHTML)}`)
  console.log(`  ${JSON.stringify(ours.html) === JSON.stringify(nodeHTML) ? 'same' : 'DIFFERENT'}`)

  let resolved = 0
  let loaded = 0
  const misses = []
  for (const [i, theirs] of expected.entries()) {
    const mine = ours.packages[i]
    const sameResolve = mine.resolved === theirs.resolved && mine.resolveError === theirs.resolveError
    const sameLoad = JSON.stringify(mine.loaded) === JSON.stringify(theirs.loaded) && mine.loadError?.code === theirs.loadError?.code
    if (sameResolve) resolved++
    if (sameLoad) loaded++
    if (!sameResolve || !sameLoad) misses.push({ name: theirs.name, sameResolve, mine, theirs })
  }
  console.log(`\n${expected.length} packages in node_modules (${ours.seconds.toFixed(1)} s in the runtime)`)
  console.log(`  resolve like Node: ${resolved}/${expected.length}`)
  console.log(`  load like Node:    ${loaded}/${expected.length}`)
  if (ours.touched.length) console.log(`  built-ins used that aren't here yet: ${ours.touched.join(', ')}`)
  const report = path.join(os.tmpdir(), 'node-runtime-modules.json')
  nodeFS.writeFileSync(report, JSON.stringify(misses, null, 2))
  console.log(`  every miss in full: ${report}`)
  const why = (entry) => entry.loadError ? `${entry.loadError.code}: ${entry.loadError.message}`.slice(0, 150) : `${entry.loaded.type} [${entry.loaded.keys.join(', ')}]`.slice(0, 150)
  for (const miss of misses) {
    console.log(`\n  ${miss.name}${miss.sameResolve ? '' : `  resolve: ours ${miss.mine.resolved ?? miss.mine.resolveError}, node ${miss.theirs.resolved ?? miss.theirs.resolveError}`}`)
    console.log(`    ours: ${why(miss.mine)}\n    node: ${why(miss.theirs)}`)
  }
  process.exit(0)
}

if (flag('--walk')) {
  const folder = nodeFS.realpathSync(process.argv[process.argv.indexOf('--walk') + 1])
  const page = await engine(folder, 'walk')
  if (page.error) throw new Error(`page: ${page.error}`)
  // Node's own fs on the same folder, for scale.
  const mac = walk({
    readdirSync: (file, options) => nodeFS.readdirSync(folder + file, options),
    statSync: (file) => nodeFS.statSync(folder + file),
    readFileSync: (file, options) => nodeFS.readFileSync(folder + file, options),
  })
  const line = (label, result) => {
    const { readdir, stat, read } = result.microsecondsPerCall
    console.log(`${label}\n  next ${result.next}: ${result.folders} folders, ${result.files} files, ${result.megabytes} MB in ${result.seconds} s` +
      `\n  µs per call: readdir ${readdir}, stat ${stat}, read ${read}`)
  }
  line(`worker: ${page.userAgent}`, page.walk)
  line(`Node ${process.version} on this Mac, real fs:`, mac)
  process.exit(0)
}

const { base, root } = fixture()
let failed = 0
try {
  const page = await engine(root, 'cases')
  if (page.error) throw new Error(`page: ${page.error}`)
  console.log(page.userAgent)

  process.chdir(root)
  const node = rooted(root)
  for (const [i, one] of cases.entries()) {
    const expected = await node(one)
    const same = JSON.stringify(page.results[i]) === JSON.stringify(expected)
    if (!same) failed++
    console.log(`${same ? 'ok  ' : 'FAIL'} ${JSON.stringify(one)}`)
    if (!same) console.log(`     ours: ${JSON.stringify(page.results[i])}\n     node: ${JSON.stringify(expected)}`)
  }
  const refused = page.escape.error?.code === 'EACCES'
  if (!refused) failed++
  console.log(`${refused ? 'ok  ' : 'FAIL'} a link out of the site is refused: ${JSON.stringify(escape)}`)

  console.log('\nsync calls in the worker (loopback):')
  for (const [name, { count, microsecondsPerCall }] of Object.entries(page.times)) {
    console.log(`  ${name.padEnd(18)} ${String(microsecondsPerCall).padStart(6)} µs/call  (${count} calls)`)
  }
} finally {
  nodeFS.rmSync(base, { recursive: true, force: true })
}
console.log(failed ? `\n${failed} failed` : `\nall ${cases.length + 1} passed`)
process.exit(failed ? 1 : 0)
