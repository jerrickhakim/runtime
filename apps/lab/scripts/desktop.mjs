// Diagnostic fallback using the same staged sources/runtime; never a physical-phone result.
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { spawn } from 'node:child_process'
import { chromium, webkit } from '../../../packages/node/node_modules/playwright/index.mjs'

const folder = path.resolve(process.argv[2])
const engine = process.argv[3] || 'webkit'
if (!['chromium', 'webkit'].includes(engine)) throw Error('Engine must be chromium or webkit')
// Diagnostic only: bypass an unsupported package script without changing upstream source.
const directNext = process.argv.includes('--next-dev')
// Diagnostic only: wait this many ms after the server starts before the first navigation (work a dev server does in
// the background, such as Contentlayer's generation). Reported, so such a run isn't mistaken for a plain one.
// The worker reads NodeFS with synchronous XHRs to the page's own host, and the site's requests go to that host too.
// WebKit allows six connections per host: once the site's pending requests (each waiting on the worker) hold them, a
// read the worker needs never gets one, and both wait for good (vercel/nextjs-portfolio-starter's preloaded font).
// --split-fs-host serves NodeFS on localhost while the site stays on 127.0.0.1 (same server, CORS for the reads), to
// test the runtime without that deadlock. Reported, as it doesn't match how RepoGo serves both from one host.
const splitFSHost = process.argv.includes('--split-fs-host')
const settleMS = process.argv.includes('--settle') ? Number(process.argv[process.argv.indexOf('--settle') + 1]) : 0
const config = JSON.parse(fs.readFileSync(path.join(folder, 'case.json'), 'utf8'))
const root = path.join(folder, 'project')
const output = path.join(folder, 'desktop-' + engine + '-' + Date.now())
fs.mkdirSync(output)
const started = performance.now()
const events = [], phases = []
let browser, server, child, timeout, page
let stage = 'server'
const report = { platform: 'desktop-' + engine, id: config.id, runtimeHash: config.runtimeHash, projectHash: config.projectHash, status: 'failed', phases, events }
report.command = directNext ? 'next dev (script bypassed; INIT_CWD set to directory)' : 'npm run dev'
report.checks = config.checks
if (settleMS) report.settleMS = settleMS
if (splitFSHost) report.splitFSHost = true
report.localStorage = config.localStorage || {}
report.limitations = ['No WebSocket upgrade forwarding; HMR is not tested', 'Desktop ephemeral browser context, not physical iOS', 'Dependencies installed by Bun during staging, not by the browser installer']
try {
  child = spawn(path.resolve('.build/release/nodefs-serve'), ['--root', root, '--static', path.join(folder, 'runtime/node')], { stdio: ['ignore', 'pipe', 'pipe'] })
  child.stderr.on('data', bytes => events.push({ kind: 'nodefs', text: String(bytes).slice(0, 4000) }))
  const port = await new Promise((resolve, reject) => {
    let output = ''
    child.stdout.on('data', bytes => { output += bytes; const match = /ready (\d+)/.exec(output); if (match) resolve(match[1]) })
    child.on('exit', code => reject(Error(`NodeFS exited ${code}`)))
    child.on('error', reject)
  })
  stage = 'browser'
  browser = await ({ chromium, webkit }[engine]).launch()
  report.browserVersion = browser.version()
  const context = await browser.newContext()
  if (config.localStorage) await context.addInitScript(values => {
    for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value)
  }, config.localStorage)
  const control = await context.newPage()
  await control.addInitScript(() => { window.webkit = { messageHandlers: { nodeLog: { postMessage: text => console.log(text) } } } })
  control.on('console', message => { if (events.length < 10000) events.push({ kind: 'runtime', text: message.text(), ms: performance.now() - started }) })
  control.on('pageerror', error => events.push({ kind: 'runtime-error', text: error.message, stack: error.stack }))
  server = http.createServer(async (req, res) => {
    try {
      const chunks = []; for await (const bytes of req) chunks.push(bytes)
      const body = Buffer.concat(chunks)
      if (req.url.startsWith('/__repogo/node/runtime/')) {
        const name = new URL(req.url, 'http://local').pathname.split('/').pop()
        res.setHeader('content-type', name.endsWith('.html') ? 'text/html' : name.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
        res.end(fs.readFileSync(path.join(folder, 'runtime/node', name)))
      } else if (req.url.startsWith('/__repogo/node/fs/')) {
        if (splitFSHost) {
          res.setHeader('Access-Control-Allow-Origin', '*')
          res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
          if (req.method === 'OPTIONS') {
            res.setHeader('Access-Control-Allow-Methods', '*')
            res.setHeader('Access-Control-Allow-Headers', '*')
            res.end()
            return
          }
        }
        const response = await fetch(`http://127.0.0.1:${port}${req.url}`, { method: req.method, body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body })
        res.writeHead(response.status, { 'content-type': response.headers.get('content-type') })
        res.end(Buffer.from(await response.arrayBuffer()))
      } else if (req.url === '/__repogo/node/fetch') {
        const described = JSON.parse(Buffer.from(req.headers['x-repogo-fetch'], 'base64').toString())
        const response = await fetch(described.url, { method: described.method, headers: described.headers.filter(([name]) => !['host','content-length','connection','accept-encoding'].includes(name.toLowerCase())), redirect: described.redirect,
          body: ['GET','HEAD'].includes(described.method) ? undefined : body })
        const headers = [...response.headers].filter(([name]) => !['content-encoding','content-length','transfer-encoding','connection'].includes(name))
        res.setHeader('x-repogo-fetch', Buffer.from(JSON.stringify({ status: response.status, statusText: response.statusText, url: response.url, redirected: response.redirected, headers })).toString('base64'))
        res.end(Buffer.from(await response.arrayBuffer()))
      } else {
        const answer = await control.evaluate(async request => {
          const response = await window.repogoStreamOpen(request)
          const chunks = []
          for (let part = response; ; part = await window.repogoStreamRead(response.stream)) {
            if (part.body) chunks.push(atob(part.body))
            if (part.done) break
          }
          return { ...response, body: btoa(chunks.join('')) }
        }, { method: req.method, url: req.url, headers: req.headers, body: body.toString('base64') })
        events.push({ kind: 'http', status: answer.status, path: req.url.split('?')[0], bytes: answer.body.length * 3 / 4, ...(answer.status >= 400 ? {errorBody: Buffer.from(answer.body, 'base64').toString().slice(0,4000)} : {}) })
        res.writeHead(answer.status, Object.fromEntries(answer.headers.filter(([name]) => !['content-length','transfer-encoding','connection'].includes(name.toLowerCase()))))
        res.end(Buffer.from(answer.body, 'base64'))
      }
    } catch (error) { events.push({ kind: 'bridge-error', text: error.message }); if (!res.headersSent) res.writeHead(500); res.end(error.message) }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = `http://127.0.0.1:${server.address().port}`
  timeout = setTimeout(() => browser.close(), 240000)
  await control.goto(origin + '/__repogo/node/runtime/host.html')
  stage = 'prepare'
  const cold = performance.now()
  await control.evaluate(async ({ directory, directNext, splitFSHost }) => {
    await window.repogoMount(splitFSHost ? { fs: { url: location.origin.replace('127.0.0.1', 'localhost') + '/__repogo/node/fs/' } } : undefined)
    await window.repogoSpawn(directNext ? 'next' : 'npm', directNext ? ['dev'] : ['run', 'dev'], directNext ? { INIT_CWD: directory } : {}, directory)
  }, { directory: config.directory, directNext, splitFSHost })
  if (settleMS) await new Promise(resolve => setTimeout(resolve, settleMS))
  page = await context.newPage()
  page.on('pageerror', error => events.push({ kind: 'page-error', text: error.message, stack: error.stack }))
  page.on('console', message => { if (message.type() === 'error') events.push({ kind: 'console-error', text: message.text() }) })
  for (const name of ['cold','warm']) {
    stage = name
    const start = name === 'cold' ? cold : performance.now()
    const response = await page.goto(origin + config.route, { waitUntil: 'load', timeout: 180000 })
    if (!response.ok()) throw Error(`HTTP ${response.status()} loading route`)
    for (const check of config.checks) {
      if (check.click) await page.locator(check.click).first().click({ timeout: 30000 })
      else {
        await page.locator(check.selector).first().waitFor({ timeout: 30000 })
        if (check.text) await page.waitForFunction(({selector,text}) => document.querySelector(selector)?.textContent.includes(text), check, { timeout: 30000 })
      }
    }
    const checksMS = performance.now() - start
    phases.push({ phase: name, checksMS, checks: config.checks.length })
    await page.screenshot({ path: path.join(output, `${name}.png`) })
  }
  // A case's `knownErrors`: page errors native Node gives too (the blog template's hydration mismatch), by text,
  // reported apart rather than failing the run.
  const known = (event) => event.kind === 'page-error' && (config.knownErrors ?? []).some(text => event.text?.includes(text))
  report.knownErrors = events.filter(known).map(event => event.text.split('\n')[0])
  const failures = events.filter(event => (event.kind === 'page-error' && !known(event)) || event.kind === 'runtime-error' || event.kind === 'bridge-error' ||
    (event.kind === 'http' && event.status >= 400 && event.path.replace(/\/$/, '') !== '/_next/webpack-hmr'))
  if (failures.length) throw Error(`${failures.length} browser, bridge or HTTP errors; see events`)
  report.status = config.checks.length ? 'checks-passed' : 'unverified'
} catch (error) {
  report.error = error.message
  report.stage = stage
  // What the page showed when it failed, for diagnosis: its DOM and a screenshot, best effort.
  try {
    fs.writeFileSync(path.join(output, 'failure.html'), await page.content({ timeout: 5000 }))
    await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 })
  } catch {}
} finally {
  clearTimeout(timeout)
  await browser?.close()
  server?.closeAllConnections(); server?.close(); child?.kill()
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ status: report.status, error: report.error, stage: report.stage, phases, output }, null, 2))
  if (report.status === 'failed') process.exitCode = 1
}
