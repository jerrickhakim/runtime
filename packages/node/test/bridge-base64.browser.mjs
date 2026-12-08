// The host page's base64 path (what the iPhone app uses: repogoStreamOpen/Read without `binary`, and a request body
// as a base64 string) against the bytes path, in Chromium and WebKit, on the demo's next-app origin (which serves
// host.html and worker.js). A `node` server answers a GET with every byte value over 300 KB (five 64 KB chunks), and
// echoes a POST body. Checks: the base64 body decodes to the same bytes as the binary one, and a body sent as base64
// comes back byte for byte. Needs the demo running on port 3000.
//   node test/bridge-base64.browser.mjs
import { createRequire } from 'node:module'
const { chromium, webkit } = createRequire(new URL('../../../apps/demo/package.json', import.meta.url))('@playwright/test')

const server = `
const http = require('http')
http.createServer((req, res) => {
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', () => {
    if (req.method === 'POST') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); return res.end(Buffer.concat(chunks)) }
    const body = Buffer.alloc(300 * 1024)
    for (let i = 0; i < body.length; i++) body[i] = (i * 7919 + (i >> 8)) & 255
    res.writeHead(200, { 'content-type': 'application/octet-stream' })
    res.end(body)
  })
}).listen(3000)
`

const inPage = async ({ server }) => {
  await window.repogoMount({ files: { '/package.json': '{"name":"probe","scripts":{"dev":"node server.js"}}', '/server.js': server } })
  const started = await window.repogoSpawn('node', ['server.js'])
  const read = async (request, binary) => {
    const opened = await window.repogoStreamOpen(request, { binary })
    const parts = []
    for (;;) {
      const answer = await window.repogoStreamRead(opened.stream, { binary })
      if (answer.done) break
      parts.push(binary ? answer.body : Uint8Array.fromBase64(answer.body))
    }
    const total = parts.reduce((sum, part) => sum + part.length, 0)
    const bytes = new Uint8Array(total)
    let at = 0
    for (const part of parts) { bytes.set(part, at); at += part.length }
    return { status: opened.status, bytes, chunks: parts.length }
  }
  const same = (a, b) => a.length === b.length && a.every((byte, index) => byte === b[index])
  const get = { method: 'GET', url: '/', headers: {} }
  const viaBytes = await read(get, true)
  const viaBase64 = await read(get, false)
  const body = new Uint8Array(70000)
  for (let i = 0; i < body.length; i++) body[i] = (i * 31) & 255
  const echoed = await read({ method: 'POST', url: '/', headers: {}, body: body.toBase64() }, true)
  return { started, toBase64: typeof Uint8Array.prototype.toBase64 === 'function',
    getStatus: [viaBytes.status, viaBase64.status], getLength: [viaBytes.bytes.length, viaBase64.bytes.length], chunks: [viaBytes.chunks, viaBase64.chunks],
    getSame: same(viaBytes.bytes, viaBase64.bytes), echoLength: echoed.bytes.length, echoSame: same(echoed.bytes, body) }
}

let failed = false
for (const [name, engine] of Object.entries({ chromium, webkit })) {
  const browser = await engine.launch()
  const page = await browser.newPage()
  const logs = []
  page.on('console', (message) => logs.push(message.text()))
  page.on('pageerror', (error) => logs.push(`pageerror ${error.message}`))
  await page.goto('http://next-app.localhost:3000/__repogo/node/runtime/host.html')
  try {
    const result = await page.evaluate(inPage, { server })
    const ok = result.getSame && result.echoSame && result.getLength[0] === 300 * 1024 && result.echoLength === 70000
    if (!ok) failed = true
    console.log(name, browser.version(), ok ? 'OK' : 'FAILED', JSON.stringify(result))
  } catch (error) {
    failed = true
    console.log(name, browser.version(), 'ERROR', error.message.split('\n')[0], logs.slice(-5))
  }
  await browser.close()
}
process.exit(failed ? 1 : 0)
