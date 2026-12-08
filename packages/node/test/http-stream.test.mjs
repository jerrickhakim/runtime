import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHTTP } from '../src/http.js'

const text = (bytes) => new TextDecoder().decode(bytes)

test('HTTP sends headers and first bytes while the handler is still open', async () => {
  const http = createHTTP()
  let res
  const server = http.module.createServer((_, response) => {
    res = response
    response.setHeader('content-type', 'text/plain')
    response.flushHeaders()
    response.write('shell')
  })
  const response = await http.dispatchStream(server, { method: 'GET', url: '/' })
  assert.equal(response.headers['content-type'], 'text/plain')
  const reader = response.body.getReader()
  assert.equal(text((await reader.read()).value), 'shell')
  assert.equal(res.writableFinished, false)
  res.end('tail')
  assert.equal(text((await reader.read()).value), 'tail')
  assert.equal((await reader.read()).done, true)
})

test('HTTP backpressure holds the Node write callback until the reader drains', async () => {
  const http = createHTTP()
  let res, written = false
  const server = http.module.createServer((_, response) => {
    res = response
    response.write(new Uint8Array(64 << 10), () => { written = true })
  })
  const response = await http.dispatchStream(server, { url: '/' })
  assert.equal(written, false)
  const reader = response.body.getReader()
  assert.equal((await reader.read()).value.length, 64 << 10)
  await Promise.resolve()
  assert.equal(written, true)
  res.end()
  assert.equal((await reader.read()).done, true)
})

test('cancelling an open response closes the producer and releases the request queue', async () => {
  const http = createHTTP()
  let first
  const server = http.module.createServer((req, res) => {
    if (req.url === '/open') { first = res; res.write('hello') }
    else res.end('next')
  })
  const response = await http.dispatchStream(server, { url: '/open' })
  const next = http.dispatch(server, { url: '/next' })
  await response.body.cancel()
  assert.equal(first.destroyed, true)
  assert.equal(text((await next).body), 'next')
})

test('producer errors after headers reject reads instead of reporting a complete body', async () => {
  const http = createHTTP()
  let res
  const server = http.module.createServer((_, response) => { res = response; res.flushHeaders() })
  const response = await http.dispatchStream(server, { url: '/' })
  const read = response.body.getReader().read()
  res.destroy(new Error('render failed'))
  await assert.rejects(read, /render failed/)
})

test('HEAD and no-body status responses do not stream accidental writes', async () => {
  for (const [method, status] of [['HEAD', 200], ['GET', 204], ['GET', 304]]) {
    const http = createHTTP()
    const server = http.module.createServer((_, res) => { res.statusCode = status; res.end('ignored') })
    const response = await http.dispatchStream(server, { method, url: '/' })
    assert.equal((await response.body.getReader().read()).done, true)
  }
})

test('abort before headers cancels an active request and a queued request', async () => {
  const http = createHTTP()
  const active = new AbortController(), queued = new AbortController()
  let calls = 0
  const server = http.module.createServer(() => { calls++ })
  const first = http.dispatchStream(server, { url: '/' }, { signal: active.signal })
  const second = http.dispatchStream(server, { url: '/' }, { signal: queued.signal })
  const rejected = [assert.rejects(first, /cancelled/), assert.rejects(second, /cancelled/)]
  await Promise.resolve()
  queued.abort()
  active.abort()
  await Promise.all(rejected)
  assert.equal(calls, 1)
})
