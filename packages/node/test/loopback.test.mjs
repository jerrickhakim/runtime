// fs.js's transport to the app's NodeFS routes (src/loopback.js) against a fake XMLHttpRequest: a synchronous request
// that fails outright is made once more, unless doing it twice could change what it does (an append).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loopback } from '../src/loopback.js'

let failures = 0
const sent = []
globalThis.XMLHttpRequest = class {
  open(method, target) {
    this.target = target
  }
  send() {
    sent.push(this.target)
    if (failures > 0) {
      failures--
      throw new DOMException('A network error occurred.', 'NetworkError')
    }
    this.status = 200
    this.response = new ArrayBuffer(0)
    this.responseText = '[200]'
  }
}

test('a read or a write that fails outright is made once more', () => {
  failures = 1
  sent.length = 0
  assert.equal(loopback().send('read', '/package.json').status, 200)
  assert.equal(sent.length, 2)
  failures = 1
  assert.equal(loopback().persist('mkdir', '/node_modules/.cache/repogo/tmp'), 200)
  assert.equal(sent.length, 4)
})

test('a second failure throws, and an append is never made twice', () => {
  failures = 2
  assert.throws(() => loopback().send('read', '/package.json'), { name: 'NetworkError' })
  failures = 1
  sent.length = 0
  assert.throws(() => loopback().persist('write', '/.next/trace', { append: '1' }, new Uint8Array(1)), { name: 'NetworkError' })
  failures = 1
  assert.throws(() => loopback().persistBatch([['write', '/.next/trace', { append: '1' }, new Uint8Array(1)]]), { name: 'NetworkError' })
  assert.equal(sent.length, 2)
  failures = 0
})

test("an async read uses the browser's own fetch, not one the project put in its place", async () => {
  const { createServer } = await import('node:http')
  const server = createServer((request, response) => response.end(`answered ${request.url}`))
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const replaced = globalThis.fetch
  // As SvelteKit's dev server does during a render: a fetch that refuses what it doesn't like.
  globalThis.fetch = () => { throw new Error('Cannot use relative URL with global fetch') }
  try {
    const answer = await loopback(`http://127.0.0.1:${server.address().port}/__repogo/node/fs/`).sendAsync('pack', '/node_modules/clsx')
    assert.equal(answer.status, 200)
    assert.equal(new TextDecoder().decode(answer.body), 'answered /__repogo/node/fs/pack?path=%2Fnode_modules%2Fclsx')
  } finally {
    globalThis.fetch = replaced
    server.close()
  }
})
