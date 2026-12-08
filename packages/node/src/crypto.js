import { nodeRequire } from './node-registry.js'
import { Buffer } from './buffer.js'
import { hmac } from '@noble/hashes/hmac'
import { md5, sha1 } from '@noble/hashes/legacy'
import { Md5, Sha1 } from './hashes.js'
import { backgroundWasm } from './wasm.js'
import { KEY_CONSTANTS, KeyObject, createPrivateKey, createPublicKey, createSecretKey, createSign, createVerify, sign, verify } from './keys.js'
import { sha224, sha256, sha384, sha512 } from '@noble/hashes/sha2'

const HASHES = { md5, sha1, sha224, sha256, sha384, sha512 }

// createHash('sha256') on RustCrypto's sha2 compiled to WebAssembly (sha256-rs/, app/sha256.wasm) once it has loaded
// (wasm.js); noble's until then: 2x noble in Chromium, 1.4x in WebKit, 1.3x on an iPhone 14 Pro
// (TIMELINE.md, "wasm-sha256"). Off (false) keeps noble. HMAC stays on noble, which composes its hashes.
const RUST_SHA256 = false
const sha256Rust = backgroundWasm('sha256.wasm')

// Input goes to Rust through one buffer in its memory, reused, rather than allocated and freed per update (the cost
// that made many small updates gain least); a bigger input goes through it a megabyte at a time.
const SCRATCH_LIMIT = 1 << 20
let scratch = { exported: null, at: 0, size: 0 }
function scratchFor(exported, length) {
  if (scratch.exported !== exported || scratch.size < length) {
    if (scratch.exported === exported && scratch.size) exported.release(scratch.at, scratch.size)
    const size = Math.min(Math.max(length, 64 << 10), SCRATCH_LIMIT)
    scratch = { exported, at: exported.allocate(size), size }
  }
  return scratch.at
}

// A hash dropped before its digest: its state in Rust's memory is freed when it's collected.
const abandoned = typeof FinalizationRegistry === 'function'
  ? new FinalizationRegistry(({ exported, state }) => exported.hash_free(state))
  : null

// How many SHA-256 hashes Rust made, for tests.
export const rustSha256Answers = { count: 0 }

function finalized() {
  const error = new Error('Digest already called')
  error.code = 'ERR_CRYPTO_HASH_FINALIZED'
  return error
}

// A SHA-256 state in Rust, as noble's states are to Digest: update, digest (once), clone.
class RustSha256 {
  constructor(exported, state = exported.hash_new()) {
    this.exported = exported
    this.handle = state
    abandoned?.register(this, { exported, state }, this)
  }
  update(bytes) {
    if (!this.handle) throw finalized()
    const exported = this.exported
    for (let offset = 0; offset < bytes.length; offset += SCRATCH_LIMIT) {
      const piece = bytes.subarray(offset, offset + SCRATCH_LIMIT)
      const at = scratchFor(exported, piece.length)
      new Uint8Array(exported.memory.buffer, at, piece.length).set(piece)
      exported.hash_update(this.handle, at, piece.length)
    }
    return this
  }
  digest() {
    if (!this.handle) throw finalized()
    const exported = this.exported
    const state = this.handle
    this.handle = 0
    abandoned?.unregister(this)
    const at = exported.hash_finish(state)
    try {
      return new Uint8Array(exported.memory.buffer, at, 32).slice()
    } finally {
      exported.release(at, 32)
    }
  }
  clone() {
    if (!this.handle) throw finalized()
    return new RustSha256(this.exported, this.exported.hash_clone(this.handle))
  }
}

// Loads sha256.wasm ahead and answers whether it loaded; `bytes` instead of the served file, for tests.
export const preloadRustSha256 = (bytes) => (RUST_SHA256 ? sha256Rust.ready(bytes) : Promise.resolve(false))

// A hash's name as Node takes it: `sha256`, `SHA256` or `sha-256`.
function hashFor(algorithm) {
  const found = HASHES[String(algorithm).toLowerCase().replace('-', '')]
  if (found) return found
  const error = new Error('Digest method not supported')
  error.code = 'ERR_OSSL_EVP_UNSUPPORTED'
  throw error
}

// A hash's running state: SHA-1 and MD5 hand-rolled for the browser's engines (hashes.js), SHA-256 Rust's once it
// has loaded, the rest noble's.
function stateFor(algorithm) {
  const hash = hashFor(algorithm)
  if (hash === sha1) return new Sha1()
  if (hash === md5) return new Md5()
  if (hash === sha256 && RUST_SHA256) {
    const exported = sha256Rust.now()
    if (exported) {
      rustSha256Answers.count++
      return new RustSha256(exported)
    }
  }
  return hash.create()
}

function bytesOf(data, encoding) {
  if (typeof data === 'string') return Buffer.from(data, encoding ?? 'utf8')
  if (data instanceof Uint8Array) return data
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  return new Uint8Array(data)
}

// crypto.Hash and crypto.Hmac: update as often as needed, then one digest, as a Buffer or in an encoding.
class Digest {
  constructor(state) {
    this.state = state
  }
  update(data, encoding) {
    this.state.update(bytesOf(data, encoding))
    return this
  }
  digest(encoding) {
    const bytes = Buffer.from(this.state.digest())
    return encoding && encoding !== 'buffer' ? bytes.toString(encoding) : bytes
  }
  copy() {
    return new Digest(this.state.clone())
  }
}

// crypto over WebCrypto (random values), @noble/hashes (hashes, HMACs) and keys.js (asymmetric keys, signatures);
// ciphers aren't here yet.
// crypto.randomInt([min, ]max[, callback]): Node's own (lib/internal/crypto/random.js), from the system's secure
// random numbers: 48-bit draws, those above the largest multiple of the range thrown away, so every value in
// [min, max) is as likely as any other.
const RAND_MAX = 0xffff_ffff_ffff
function randomInt(min, max, callback) {
  const minNotSpecified = typeof max === 'undefined' || typeof max === 'function'
  if (minNotSpecified) {
    callback = max
    max = min
    min = 0
  }
  const codes = nodeRequire('internal/errors').codes
  if (callback !== undefined && typeof callback !== 'function') throw new codes.ERR_INVALID_ARG_TYPE('callback', 'function', callback)
  if (!Number.isSafeInteger(min)) throw new codes.ERR_INVALID_ARG_TYPE('min', 'a safe integer', min)
  if (!Number.isSafeInteger(max)) throw new codes.ERR_INVALID_ARG_TYPE('max', 'a safe integer', max)
  if (max <= min) throw new codes.ERR_OUT_OF_RANGE('max', `greater than the value of "min" (${min})`, max)
  const range = max - min
  if (!(range <= RAND_MAX)) throw new codes.ERR_OUT_OF_RANGE(`max${minNotSpecified ? '' : ' - min'}`, `<= ${RAND_MAX}`, range)
  const limit = RAND_MAX - (RAND_MAX % range)
  const bytes = new Uint8Array(6)
  let x
  do {
    globalThis.crypto.getRandomValues(bytes)
    x = bytes.reduce((value, byte) => value * 256 + byte, 0)
  } while (x >= limit)
  const n = (x % range) + min
  if (callback === undefined) return n
  queueMicrotask(() => callback(undefined, n))
}

export function createCrypto() {
  const randomBytes = (size, callback) => {
    const bytes = Buffer.alloc(size)
    for (let offset = 0; offset < size; offset += 65536) {
      globalThis.crypto.getRandomValues(bytes.subarray(offset, Math.min(offset + 65536, size)))
    }
    if (!callback) return bytes
    queueMicrotask(() => callback(null, bytes))
  }
  return {
    createHash: (algorithm) => new Digest(stateFor(algorithm)),
    createHmac: (algorithm, key) => new Digest(hmac.create(hashFor(algorithm), bytesOf(key))),
    // Node 21's one-shot crypto.hash, hex by default.
    hash: (algorithm, data, encoding = 'hex') => new Digest(stateFor(algorithm)).update(data).digest(encoding),
    getHashes: () => Object.keys(HASHES),
    // No ciphers here yet, and no FIPS mode: what Node answers for a build without them.
    getCiphers: () => [],
    getFips: () => 0,
    setFips(enabled) {
      if (enabled) throw Object.assign(new Error('Cannot set FIPS mode in a non-FIPS build.'), { code: 'ERR_CRYPTO_FIPS_FORCED' })
    },
    randomBytes,
    pseudoRandomBytes: randomBytes,
    randomFillSync: (buffer) => {
      globalThis.crypto.getRandomValues(buffer)
      return buffer
    },
    randomUUID: () => globalThis.crypto.randomUUID(),
    randomInt,
    getRandomValues: (array) => globalThis.crypto.getRandomValues(array),
    webcrypto: globalThis.crypto,
    subtle: globalThis.crypto.subtle,
    timingSafeEqual: (a, b) => {
      if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length')
      let difference = 0
      for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i]
      return difference === 0
    },
    KeyObject,
    createPrivateKey,
    createPublicKey,
    createSecretKey,
    createSign,
    createVerify,
    sign,
    verify,
    constants: { ...KEY_CONSTANTS },
  }
}
