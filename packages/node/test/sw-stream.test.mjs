import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const { injectHTML } = vm.runInNewContext(
  readFileSync(new URL('../app/sw.js', import.meta.url), 'utf8') + '\n;({ injectHTML: pageScripts })',
  { self: { addEventListener() {} }, TransformStream, TextDecoder, TextEncoder },
)

test('HTML script injection preserves a split head tag, doctype and multibyte characters', async () => {
  const bytes = new TextEncoder().encode('<!doctype html><html><head><title>🌍</title></head><body>café</body></html>')
  const stream = new ReadableStream({ start(controller) {
    for (const byte of bytes) controller.enqueue(new Uint8Array([byte]))
    controller.close()
  } }).pipeThrough(injectHTML())
  const output = await new Response(stream).text()
  assert.ok(output.startsWith('<!doctype html><html><head><script>'))
  assert.ok(output.includes('<title>🌍</title>'))
  assert.ok(output.includes('<body>café</body>'))
  assert.equal(output.match(/const Native = WebSocket/g).length, 1)
})

test('HTML fragments are forwarded before the response ends', async () => {
  let input
  const stream = new ReadableStream({ start(controller) { input = controller } }).pipeThrough(injectHTML())
  const reader = stream.getReader()
  input.enqueue(new TextEncoder().encode('<p>first</p>'))
  const first = new TextDecoder().decode((await reader.read()).value)
  assert.ok(first.endsWith('<p>first</p>'))
  input.enqueue(new TextEncoder().encode('<p>last</p>'))
  input.close()
  assert.equal(new TextDecoder().decode((await reader.read()).value), '<p>last</p>')
  assert.equal((await reader.read()).done, true)
})
