// zlib's one-shot calls on Rust (app/zlib-rs.wasm, src/zlib.js RUST_ZLIB) against Node's own zlib: what Rust writes,
// Node reads back; what Node writes, Rust reads; failures throw what Node throws (pako answers them); options Rust
// doesn't take still work, through pako.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import nodeZlib from 'node:zlib'
import { randomBytes } from 'node:crypto'
import { createZlib, preloadRustZlib, rustAnswers } from '../src/zlib.js'

const zlib = createZlib()
const hex = (bytes) => Buffer.from(bytes).toString('hex')
const text = Buffer.from(readFileSync(new URL('../src/zlib.js', import.meta.url), 'utf8').repeat(40))
const inputs = { empty: Buffer.alloc(0), one: Buffer.from([7]), random: randomBytes(70000), text, textSmall: text.subarray(0, 1000) }
const error = (run) => { try { run(); return null } catch (failed) { return failed.code } }

test('the Rust module loads', async () => {
  assert.equal(await preloadRustZlib(readFileSync(new URL('../app/zlib-rs.wasm', import.meta.url))), true)
})

test('gzip, deflate and raw deflate from Rust: Node reads every one back, at every level', () => {
  const before = rustAnswers.count
  for (const [name, data] of Object.entries(inputs)) {
    assert.equal(hex(nodeZlib.gunzipSync(zlib.gzipSync(data))), hex(data), `gzip ${name}`)
    assert.equal(hex(nodeZlib.inflateSync(zlib.deflateSync(data))), hex(data), `deflate ${name}`)
    assert.equal(hex(nodeZlib.inflateRawSync(zlib.deflateRawSync(data))), hex(data), `raw ${name}`)
    for (let level = 0; level <= 9; level++) assert.equal(hex(nodeZlib.gunzipSync(zlib.gzipSync(data, { level }))), hex(data), `gzip ${name} level ${level}`)
  }
  assert.equal(rustAnswers.count - before, 5 * 13, 'Rust answered every one')
})

test('what Node compresses, Rust decompresses: gzip members joined, zlib, raw', () => {
  const before = rustAnswers.count
  for (const [name, data] of Object.entries(inputs)) {
    assert.equal(hex(zlib.gunzipSync(nodeZlib.gzipSync(data))), hex(data), `gunzip ${name}`)
    assert.equal(hex(zlib.inflateSync(nodeZlib.deflateSync(data))), hex(data), `inflate ${name}`)
    assert.equal(hex(zlib.inflateRawSync(nodeZlib.deflateRawSync(data))), hex(data), `inflateRaw ${name}`)
  }
  const joined = Buffer.concat([nodeZlib.gzipSync('first, '), nodeZlib.gzipSync('second')])
  assert.equal(zlib.gunzipSync(joined).toString(), nodeZlib.gunzipSync(joined).toString())
  assert.ok(rustAnswers.count - before >= 3 * 4)
})

test('bad input fails with Node\'s codes; options Rust doesn\'t take go to pako', () => {
  // Each format's own stream, cut short. (A gzip stream given to inflate fails with Z_BUF_ERROR here where Node says
  // Z_DATA_ERROR, as before Rust: pako answers both.)
  for (const [format, compress, decompress] of [['gunzip', nodeZlib.gzipSync, 'gunzipSync'], ['inflate', nodeZlib.deflateSync, 'inflateSync'], ['inflateRaw', nodeZlib.deflateRawSync, 'inflateRawSync']]) {
    const whole = compress(text)
    for (const [name, bytes] of Object.entries({ empty: Buffer.alloc(0), truncated: whole.subarray(0, whole.length >> 1), corrupt: Buffer.from('not compressed at all') })) {
      assert.equal(error(() => zlib[decompress](bytes)), error(() => nodeZlib[decompress](bytes)), `${format} ${name}`)
    }
  }
  assert.equal(hex(nodeZlib.inflateRawSync(zlib.deflateRawSync(text, { windowBits: 10, memLevel: 4 }), { windowBits: 10 })), hex(text))
  assert.equal(hex(nodeZlib.unzipSync(zlib.gzipSync(text))), hex(text))
  assert.equal(hex(zlib.unzipSync(nodeZlib.deflateSync(text))), hex(text))
})

test('the callback forms answer the same', async () => {
  const compressed = await new Promise((resolve, reject) => zlib.gzip(text, (failed, out) => (failed ? reject(failed) : resolve(out))))
  assert.equal(hex(nodeZlib.gunzipSync(compressed)), hex(text))
})
