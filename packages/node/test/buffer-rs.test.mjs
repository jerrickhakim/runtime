import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { isAscii, isUtf8 } from 'node:buffer'
import { bufferModule } from '../src/buffer.js'
import { preloadRustBuffer, rustBufferAnswers } from '../src/buffer-rust.js'
const names = { isAscii, isUtf8 }
const bytes = new Uint8Array(65536).fill(97)
function check(input) {
  for (const [name, native] of Object.entries(names)) {
    let expected, failure
    try { expected = native(input) } catch (error) { failure = error }
    if (failure) assert.throws(() => bufferModule[name](input), { name: failure.name, code: failure.code })
    else assert.equal(bufferModule[name](input), expected, name)
  }
}

test('JavaScript answers before Wasm is loaded', () => {
  check(bytes)
  assert.deepEqual(rustBufferAnswers, { isAscii: 0, isUtf8: 0 })
})
test('load the shipped SIMD Buffer module', async () => {
  assert.equal(await preloadRustBuffer(readFileSync(new URL('../app/buffer.wasm', import.meta.url))), true)
})
test('eligible inputs really use Rust, with bounded scratch growth and JS outside the range', () => {
  for (const size of [4096, 4097, 65536, 1048576, 8192]) {
    const before = { ...rustBufferAnswers }
    check(new Uint8Array(size).fill(97))
    for (const name of Object.keys(names)) assert.equal(rustBufferAnswers[name], before[name] + 1)
  }
  const before = { ...rustBufferAnswers }
  for (const size of [0, 1, 4095, 1048577]) check(new Uint8Array(size).fill(97))
  assert.deepEqual(rustBufferAnswers, before)
  const bad = bytes.slice(); bad[0] = 255
  check(bad)
  assert.deepEqual(rustBufferAnswers, before, 'obvious early failures do not copy into Wasm')
})
test('Rust matches Node across UTF-8 boundaries, malformed inputs and offset views', () => {
  const sequences = [[0],[0xc2,0x80],[0xdf,0xbf],[0xe0,0xa0,0x80],[0xed,0x9f,0xbf],[0xf0,0x90,0x80,0x80],[0xf4,0x8f,0xbf,0xbf],
    [0x80],[0xc0,0x80],[0xc2],[0xe0,0x9f,0xbf],[0xed,0xa0,0x80],[0xf0,0x8f,0xbf,0xbf],[0xf4,0x90,0x80,0x80],[0xff]]
  for (const seq of sequences) for (const offset of [0, 15, 16, 63, 64, 4095, 65533]) {
    const raw = new Uint8Array(65540).fill(97)
    raw.set(seq, offset + 1)
    check(raw.subarray(1, 65537))
  }
  for (const seq of sequences) {
    const raw = new Uint8Array(4096 + seq.length).fill(97)
    raw.set(seq, 4096)
    check(raw)
  }
  let seed = 12345
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed >>> 0 }
  for (let i = 0; i < 200; i++) {
    const data = new Uint8Array(4096 + rnd() % 8192).fill(97)
    for (let n = 0; n < 20; n++) data[1 + rnd() % (data.length - 1)] = rnd() & 255
    check(data)
  }
})
test('typed arrays, raw/shared/cross-realm buffers, invalid types and detached inputs match Node', async () => {
  const { runInNewContext } = await import('node:vm')
  for (const input of [new ArrayBuffer(8192), new SharedArrayBuffer(8192), new Uint16Array(4096), new BigInt64Array(1024),
    new Int32Array([0x41414141]), runInNewContext('new Uint8Array(8192)'), runInNewContext('new ArrayBuffer(8192)'),
    new DataView(new ArrayBuffer(8192)), runInNewContext('new DataView(new ArrayBuffer(8192))'), '', null, undefined, [], {}]) check(input)
  const array = new ArrayBuffer(8192), view = new Uint8Array(array)
  structuredClone(array, { transfer: [array] })
  check(array); check(view)
})
test('flag-off and invalid-Wasm paths stay on JavaScript without requiring the asset', async () => {
  const source = readFileSync(new URL('../src/buffer-rust.js', import.meta.url), 'utf8')
    .replace("'./wasm.js'", JSON.stringify(new URL('../src/wasm.js', import.meta.url).href))
  const disabled = await import('data:text/javascript,' + encodeURIComponent(source.replace('const RUST_BUFFER = true', 'const RUST_BUFFER = false')))
  assert.equal(await disabled.preloadRustBuffer(new Uint8Array([0])), false)
  assert.equal(disabled.validateRustBuffer(bytes, 'isUtf8'), null)
  const broken = await import('data:text/javascript,' + encodeURIComponent(source))
  assert.equal(await broken.preloadRustBuffer(new Uint8Array([0])), false)
  assert.equal(broken.validateRustBuffer(bytes, 'isUtf8'), null)
})
