import {test} from 'node:test'
import assert from 'node:assert/strict'
import {installReadableStreamIterator} from './readable-stream.mjs'
function legacy(source) {
  class Legacy { constructor() { this.stream = new ReadableStream(source) } getReader() { return this.stream.getReader() } }
  installReadableStreamIterator(Legacy)
  return new Legacy()
}
test('iterator reads chunks in order and releases the reader', async () => {
  const stream = legacy({start(c) { c.enqueue('a'); c.enqueue('b'); c.close() }})
  const chunks = []; for await (const value of stream) chunks.push(value)
  assert.deepEqual(chunks, ['a','b']); assert.equal(stream.stream.locked, false)
})
test('early exit cancels unless preventCancel is requested', async () => {
  for (const preventCancel of [false,true]) {
    let cancelled = false
    const stream = legacy({start(c) { c.enqueue('a') },cancel() { cancelled = true }})
    for await (const value of stream.values({preventCancel})) { assert.equal(value,'a'); break }
    assert.equal(cancelled,!preventCancel);assert.equal(stream.stream.locked,false)
  }
})
test('existing native iterator is preserved', () => {
  const original = ReadableStream.prototype[Symbol.asyncIterator]
  installReadableStreamIterator();assert.equal(ReadableStream.prototype[Symbol.asyncIterator],original)
})
