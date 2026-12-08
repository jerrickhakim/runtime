// Functional checks against the shipped runtime and Wasm in both desktop engines.
// Run bun run ship first, then node packages/node/test/buffer-rs.browser.mjs.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'

const root = new URL('../../../Sources/WebRuntime/Runtime/node/', import.meta.url)
const server = createServer(async (req, res) => {
  const file = new URL(req.url, 'http://localhost').pathname.slice(1)
  if (!file) { res.end('<!doctype html>'); return }
  if (!['runtime.js', 'buffer.wasm'].includes(file)) { res.writeHead(404).end(); return }
  try {
    const bytes = await readFile(new URL(file, root))
    res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'text/javascript')
    res.end(bytes)
  } catch { res.writeHead(404).end() }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      for (const mode of ['loaded', 'missing', 'invalid']) {
        const page = await browser.newPage()
        if (mode !== 'loaded') await page.route('**/buffer.wasm', route => route.fulfill({
          status: mode === 'missing' ? 404 : 200, contentType: 'application/wasm', body: 'invalid wasm',
        }))
        await page.goto(origin)
        const result = await page.evaluate(async (mode) => {
          const calls = { is_ascii: 0, is_utf8: 0 }
          // Observe actual Rust calls without adding diagnostics to the public Buffer API.
          const instantiate = WebAssembly.instantiate.bind(WebAssembly)
          WebAssembly.instantiate = async (...args) => {
            const result = await instantiate(...args)
            if (!result.instance?.exports.is_utf8) return result
            const exports = { ...result.instance.exports }
            for (const name of Object.keys(calls)) {
              const original = exports[name]
              exports[name] = (...args) => { calls[name]++; return original(...args) }
            }
            return { ...result, instance: { exports } }
          }
          const { createRuntime } = await import('/runtime.js')
          const runtime = createRuntime({ send: () => { throw new Error('Unexpected filesystem call') } })
          const { isAscii, isUtf8 } = runtime.require('node:buffer')
          const bytes = new Uint8Array(65536).fill(65)
          const first = [isAscii(bytes), isUtf8(bytes), { ...calls }]
          // The first call starts the fetch. Wait for its completion, including compilation.
          for (let i = 0; i < 200; i++) {
            await new Promise(resolve => setTimeout(resolve, 10))
            isUtf8(bytes)
            if (calls.is_utf8 || mode !== 'loaded' && i >= 10) break
          }
          const valid = [isAscii(bytes), isUtf8(bytes)]
          bytes[65534] = 0xc3; bytes[65535] = 0xa9
          const multibyte = [isAscii(bytes), isUtf8(bytes)]
          bytes[65535] = 0xff
          const invalid = [isAscii(bytes), isUtf8(bytes)]
          const before = { ...calls }
          const small = isUtf8(bytes.subarray(0, 100))
          const large = isAscii(new Uint8Array((1 << 20) + 1))
          bytes[0] = 0xff
          const early = [isAscii(bytes), isUtf8(bytes)]
          return { first, valid, multibyte, invalid, small, large, early, before, calls }
        }, mode)
        assert.deepEqual(result.first, [true, true, { is_ascii: 0, is_utf8: 0 }])
        assert.deepEqual(result.valid, [true, true])
        assert.deepEqual(result.multibyte, [false, true])
        assert.deepEqual(result.invalid, [false, false])
        assert.equal(result.small, true)
        assert.equal(result.large, true)
        assert.deepEqual(result.early, [false, false])
        assert.deepEqual(result.before, result.calls)
        assert.equal(result.calls.is_ascii > 0 && result.calls.is_utf8 > 0, mode === 'loaded')
        console.log(`${engine.name()} ${browser.version()}: ${mode} passed`)
        await page.close()
      }
    } finally { await browser.close() }
  }
} finally { await new Promise(resolve => server.close(resolve)) }
