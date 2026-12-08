// createHash('sha256') on Rust (app/sha256.wasm, src/crypto.js RUST_SHA256) against Node's own: whole, in pieces of
// every size (past the megabyte the scratch buffer takes at once), after copy(), in every encoding; a second digest
// refused; noble's until the module has loaded.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import nodeCrypto from 'node:crypto'
import { createCrypto, preloadRustSha256, rustSha256Answers } from '../src/crypto.js'

const crypto = createCrypto()
// RUST_SHA256 off (src/crypto.js): the module isn't used, so only the noble tests run.
const off = { skip: /const RUST_SHA256 = false/.test(readFileSync(new URL('../src/crypto.js', import.meta.url), 'utf8')) && 'RUST_SHA256 is off' }
const node = (data) => nodeCrypto.createHash('sha256').update(data).digest('hex')

test('before the module loads, noble answers, the same', () => {
  const before = rustSha256Answers.count
  assert.equal(crypto.createHash('sha256').update('abc').digest('hex'), node('abc'))
  assert.equal(rustSha256Answers.count, before)
})

test('the Rust module loads', off, async () => {
  assert.equal(await preloadRustSha256(readFileSync(new URL('../app/sha256.wasm', import.meta.url))), true)
})

test('Rust gives Node\'s digests: block boundaries, pieces, past a megabyte, copy, encodings', off, () => {
  const before = rustSha256Answers.count
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 128, 1000, 65536, (1 << 20) + 3, 3 * (1 << 20) + 17]) {
    const data = nodeCrypto.randomBytes(length)
    assert.equal(crypto.createHash('sha256').update(data).digest('hex'), node(data), `whole ${length}`)
    const pieces = crypto.createHash('sha256')
    for (let at = 0; at < length;) {
      const step = 1 + ((at * 7919) % 5000)
      pieces.update(data.subarray(at, at + step))
      at += step
    }
    const copy = pieces.copy()
    assert.equal(pieces.digest('hex'), node(data), `pieces ${length}`)
    assert.equal(copy.update('more').digest('base64'), nodeCrypto.createHash('sha256').update(data).update('more').digest('base64'), `copy ${length}`)
  }
  assert.equal(crypto.createHash('SHA-256').update('héllo wörld', 'utf8').digest('hex'), node('héllo wörld'))
  assert.equal(crypto.hash('sha256', 'abc'), node('abc'))
  assert.deepEqual([...crypto.createHash('sha256').update('abc').digest()], [...nodeCrypto.createHash('sha256').update('abc').digest()])
  assert.equal(rustSha256Answers.count - before, 14 * 2 + 3, 'Rust answered every createHash')
})

test('a second digest is refused, as Node refuses it', off, () => {
  const hash = crypto.createHash('sha256').update('abc')
  hash.digest()
  assert.throws(() => hash.digest(), { code: 'ERR_CRYPTO_HASH_FINALIZED' })
  assert.throws(() => hash.update('more'), { code: 'ERR_CRYPTO_HASH_FINALIZED' })
})

test('HMAC-SHA256 stays on noble, unchanged', () => {
  assert.equal(crypto.createHmac('sha256', 'key').update('abc').digest('hex'), nodeCrypto.createHmac('sha256', 'key').update('abc').digest('hex'))
})
