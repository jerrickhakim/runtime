// The runtime's Buffer (src/buffer.js) against Node's own: UTF-8 goes through TextEncoder and TextDecoder, and must
// give the same bytes and text as Node, edge cases included; other encodings go through the port as before.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Buffer } from '../src/buffer.js'

const Node = globalThis.Buffer
const TEXTS = ['hello', 'héllo wörld', '日本語', '😀 x', '﻿bom first', 'lone \uD800 high', 'lone \uDC00 low', '', 'a'.repeat(1000) + 'é']

test('UTF-8 strings encode, measure and decode as in Node', () => {
  for (const text of TEXTS) {
    assert.deepEqual([...Buffer.from(text)], [...Node.from(text)], text)
    assert.equal(Buffer.byteLength(text), Node.byteLength(text), text)
    assert.equal(Buffer.from(text).toString(), Node.from(text).toString(), text)
    assert.equal(Buffer.from(text, 'utf8').toString('utf-8', 1, 4), Node.from(text, 'utf8').toString('utf-8', 1, 4), text)
  }
})

test('invalid UTF-8 bytes decode to U+FFFD, and a byte order mark stays, as in Node', () => {
  for (const bytes of [[0xef, 0xbb, 0xbf, 0x61], [0xff, 0x61], [0xe6, 0x97], [0xc3]]) {
    assert.equal(Buffer.from(bytes).toString(), Node.from(bytes).toString(), String(bytes))
  }
})

test('write stops at a whole character and takes offset, length and encoding as Node does', () => {
  for (const [text, size, ...args] of [['😀abc', 3], ['héllo', 4, 1], ['abc', 10, 2, 1], ['日本', 5, 0, 4], ['aGk=', 6, 1, 'base64'], ['hi', 4, 'utf8']]) {
    const ours = Buffer.alloc(size)
    const node = Node.alloc(size)
    assert.equal(ours.write(text, ...args), node.write(text, ...args), text)
    assert.deepEqual([...ours], [...node], text)
  }
})

test('other encodings still go through the port', () => {
  assert.equal(Buffer.from('aGk', 'base64url').toString(), 'hi')
  assert.equal(Buffer.from('hi').toString('base64url'), 'aGk')
  assert.equal(Buffer.from('hi').toString('hex'), '6869')
  assert.equal(Buffer.from('hé', 'latin1').toString('latin1'), 'hé')
  assert.equal(Buffer.from('hi').toString('ucs2'), Node.from('hi').toString('ucs2'))
})

test('base64 encodes as in Node, whole and by range, across the chunk size', () => {
  for (const length of [0, 1, 2, 3, 4, 100, 0x7fff, 0x8000, 0x8001, 200000]) {
    const bytes = Uint8Array.from({ length }, (_, at) => (at * 131 + 7) & 255)
    assert.equal(Buffer.from(bytes).toString('base64'), Node.from(bytes).toString('base64'), String(length))
    assert.equal(Buffer.from(bytes).toString('base64', 1, Math.max(1, length - 2)), Node.from(bytes).toString('base64', 1, Math.max(1, length - 2)), String(length))
  }
  assert.equal(Buffer.from('hi').toString('BASE64'), 'aGk=')
})

test('hex decodes pair by pair up to the first bad pair, as Node does', () => {
  for (const hex of ['', '00ff', 'DEADbeef', 'abc', 'zz00', '00zz11', '0g', ' 00', '00 11', '0x10']) {
    assert.deepEqual([...Buffer.from(hex, 'hex')], [...Node.from(hex, 'hex')], hex)
  }
})

const outcome = (run) => {
  try {
    const value = run()
    return value instanceof Uint8Array ? ['bytes', [...value], Object.getPrototypeOf(value) !== Uint8Array.prototype] : ['value', value]
  } catch (error) {
    return ['throws', error.constructor.name]
  }
}

test('subarray and slice take indices as Node does, and give a Buffer view over the same memory', () => {
  const ours = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  const node = Node.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  const indices = [undefined, 0, 3, -3, 20, -20, NaN, '2', 2.7, -2.7, Infinity, -Infinity, null]
  for (const begin of indices) for (const end of indices) {
    assert.deepEqual(outcome(() => ours.subarray(begin, end)), outcome(() => node.subarray(begin, end)), `subarray(${begin}, ${end})`)
    assert.deepEqual(outcome(() => ours.slice(begin, end)), outcome(() => node.slice(begin, end)), `slice(${begin}, ${end})`)
  }
  const view = ours.subarray(2, 5)
  view[0] = 99
  assert.equal(ours[2], 99)
  assert.ok(Buffer.isBuffer(view))
})

test('equals compares bytes as Node does, aligned or not, and takes a Uint8Array', () => {
  const memory = new Uint8Array(64).map((_, at) => at % 7)
  for (const [a, b, length] of [[0, 7, 14], [0, 0, 16], [1, 8, 13], [4, 11, 21], [0, 0, 0], [3, 3, 9]]) {
    const ours = [Buffer.from(memory.buffer, a, length), Buffer.from(memory.buffer, b, length)]
    const node = [Node.from(memory.buffer, a, length), Node.from(memory.buffer, b, length)]
    assert.equal(ours[0].equals(ours[1]), node[0].equals(node[1]), `${a} ${b} ${length}`)
  }
  assert.equal(Buffer.from('abc').equals(Buffer.from('abcd')), false)
  assert.equal(Buffer.from('abc').equals(new Uint8Array([97, 98, 99])), Node.from('abc').equals(new Uint8Array([97, 98, 99])))
  assert.throws(() => Buffer.from('abc').equals('abc'), TypeError)
})

test('copy clips, overlaps and refuses as Node does', () => {
  const cases = [[], [0], [2], [2, 1], [2, 1, 4], [0, 0, 100], [8], [9], [20], [0, 5], [0, 9], [0, 3, 2], [0, 3, 3], [1, 0, 0],
    [-1], [0, -1], [0, 0, -1], [0, 20], [1.5], [0, NaN], ['2'], [null, null, null]]
  for (const args of cases) {
    for (const same of [false, true]) {
      const ours = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9])
      const node = Node.from([1, 2, 3, 4, 5, 6, 7, 8, 9])
      const oursTarget = same ? ours : Buffer.alloc(8)
      const nodeTarget = same ? node : Node.alloc(8)
      assert.deepEqual(outcome(() => ours.copy(oursTarget, ...args)), outcome(() => node.copy(nodeTarget, ...args)), `${same ? 'same ' : ''}copy(${args})`)
      assert.deepEqual([...oursTarget], [...nodeTarget], `${same ? 'same ' : ''}copy(${args}) target`)
    }
  }
})

test('Buffers are FastBuffers with Buffer.prototype, as in Node, however they are made', async () => {
  const { isPooled } = await import('../src/buffer.js')
  const made = [Buffer.alloc(4), Buffer.alloc(3, 'ab'), Buffer.allocUnsafe(10), Buffer.allocUnsafeSlow(10), Buffer.from('hi'),
    Buffer.from('a'.repeat(5000)), Buffer.from('6869', 'hex'), Buffer.from('aGk=', 'base64'), Buffer.from(new Uint8Array([1, 2])),
    Buffer.from(new ArrayBuffer(8), 2, 4), Buffer.concat([Buffer.from('a'), Buffer.from('b')]), Buffer.alloc(8).subarray(2), Buffer.from('x', 'latin1')]
  for (const bytes of made) {
    assert.equal(Object.getPrototypeOf(bytes), Buffer.prototype)
    assert.ok(bytes instanceof Buffer && bytes instanceof Uint8Array && Buffer.isBuffer(bytes))
    assert.equal(bytes.constructor, Buffer)
  }
  assert.equal(Buffer.isBuffer(Buffer.prototype), false)
  assert.equal(Buffer.alloc(3, 'ab').toString(), 'aba')
  // Small ones share Node's pool (in V8, as here), each its own bytes; a large one has its own memory.
  const a = Buffer.from('first')
  const b = Buffer.from('second')
  assert.equal(a.buffer, b.buffer)
  assert.ok(isPooled(a.buffer))
  assert.equal(a.byteOffset % 8, 0)
  assert.equal(b.byteOffset % 8, 0)
  assert.equal(a.toString() + b.toString(), 'firstsecond')
  assert.ok(!isPooled(Buffer.allocUnsafe(8192).buffer))
  assert.ok(!isPooled(Buffer.alloc(8).buffer))
})

test('concat, copies and views of ArrayBuffers take arguments and fail as Node does', () => {
  const parts = [Node.from('abc'), Node.from('de')]
  for (const length of [undefined, 0, 3, 5, 9]) {
    assert.deepEqual([...Buffer.concat(parts, length)], [...Node.concat(parts, length)], String(length))
  }
  // Past the parts' total is zeros, even from the pool's used memory.
  for (let i = 0; i < 50; i++) Buffer.from('xxxxxxxxxxxxxxxx')
  assert.deepEqual([...Buffer.concat([Buffer.from('a')], 6)], [97, 0, 0, 0, 0, 0])
  assert.deepEqual([...Buffer.concat([new Uint8Array([1]), Buffer.from([2])])], [1, 2])
  assert.equal(Buffer.concat([]).length, 0)
  assert.throws(() => Buffer.concat('nope'), TypeError)
  assert.throws(() => Buffer.concat([1]), TypeError)
  const source = new Uint8Array([1, 2, 3])
  const copy = Buffer.from(source)
  source[0] = 9
  assert.deepEqual([...copy], [1, 2, 3])
  const memory = new ArrayBuffer(8)
  const view = Buffer.from(memory, 2, 3)
  new Uint8Array(memory)[2] = 7
  assert.equal(view[0], 7)
  assert.equal(view.length, 3)
  assert.equal(Buffer.from(memory, 6).length, 2)
  assert.throws(() => Buffer.from(memory, 9), RangeError)
  assert.throws(() => Buffer.from(memory, 4, 8), RangeError)
  assert.throws(() => Buffer.alloc(-1), RangeError)
  assert.throws(() => Buffer.allocUnsafe('8'), TypeError)
  assert.equal(Buffer.allocUnsafe(1.5).length, 1)
  assert.deepEqual([...Buffer.from('ff00zz', 'hex')], [255, 0])
  assert.deepEqual([...Buffer.from('-_8', 'base64url')], [...Node.from('-_8', 'base64url')])
})
