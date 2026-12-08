// SHA-1 and MD5 for createHash, written for the browser's engines: the state in local variables, the message schedule
// in one Int32Array reused across blocks, words read from the bytes by shifts (no DataView), and input buffered only
// for a partial block. Each is { update(bytes), digest() → Uint8Array, clone() }. Against @noble/hashes in Chromium /
// WebKit (benchmarks/micro): MD5 3.0-4.6x / 2.4-2.6x, SHA-1 1.1-1.5x / 1.5-1.6x faster; a hand-rolled SHA-256 was
// no faster than noble's, which crypto.js keeps, as it does for HMAC.

// The shared part: 64-byte blocks, a partial one kept, the length counted, and the padding at the end.
class Blocks {
  constructor(littleEndian) {
    this.pending = new Uint8Array(64)
    this.pendingLength = 0
    this.length = 0
    this.littleEndian = littleEndian
  }
  update(bytes) {
    let at = 0
    this.length += bytes.length
    if (this.pendingLength) {
      const take = Math.min(64 - this.pendingLength, bytes.length)
      this.pending.set(bytes.subarray(0, take), this.pendingLength)
      this.pendingLength += take
      at = take
      if (this.pendingLength < 64) return this
      this.block(this.pending, 0)
      this.pendingLength = 0
    }
    for (; at + 64 <= bytes.length; at += 64) this.block(bytes, at)
    if (at < bytes.length) {
      this.pending.set(bytes.subarray(at), 0)
      this.pendingLength = bytes.length - at
    }
    return this
  }
  // The same state, to go on separately (Hash.copy()).
  clone() {
    const copy = new this.constructor()
    copy.pending.set(this.pending)
    copy.pendingLength = this.pendingLength
    copy.length = this.length
    copy.h.set(this.h)
    return copy
  }
  finish() {
    const tail = new Uint8Array(this.pendingLength < 56 ? 64 : 128)
    tail.set(this.pending.subarray(0, this.pendingLength))
    tail[this.pendingLength] = 0x80
    const bits = this.length * 8
    const high = Math.floor(bits / 0x100000000)
    const low = bits >>> 0
    const end = tail.length
    if (this.littleEndian) {
      for (let i = 0; i < 4; i++) tail[end - 8 + i] = low >>> (8 * i)
      for (let i = 0; i < 4; i++) tail[end - 4 + i] = high >>> (8 * i)
    } else {
      for (let i = 0; i < 4; i++) tail[end - 1 - i] = low >>> (8 * i)
      for (let i = 0; i < 4; i++) tail[end - 5 - i] = high >>> (8 * i)
    }
    for (let at = 0; at < end; at += 64) this.block(tail, at)
  }
}

function bigEndianOut(words) {
  const out = new Uint8Array(words.length * 4)
  for (let i = 0; i < words.length; i++) {
    out[i * 4] = words[i] >>> 24
    out[i * 4 + 1] = words[i] >>> 16
    out[i * 4 + 2] = words[i] >>> 8
    out[i * 4 + 3] = words[i]
  }
  return out
}

export class Sha1 extends Blocks {
  constructor() {
    super(false)
    this.h = new Int32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0])
    this.w = new Int32Array(80)
  }
  block(bytes, at) {
    const w = this.w
    const h = this.h
    for (let i = 0; i < 16; i++, at += 4) w[i] = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]
    for (let i = 16; i < 80; i++) {
      const x = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]
      w[i] = (x << 1) | (x >>> 31)
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4]
    // One loop for all 80 rounds: split into four (as MD5's are) it was slower in WebKit and no faster in Chromium.
    for (let i = 0; i < 80; i++) {
      const f = i < 20 ? ((b & c) | (~b & d)) + 0x5a827999 : i < 40 ? (b ^ c ^ d) + 0x6ed9eba1 : i < 60 ? ((b & c) | (b & d) | (c & d)) + 0x8f1bbcdc : (b ^ c ^ d) + 0xca62c1d6
      const t = (((a << 5) | (a >>> 27)) + f + e + w[i]) | 0
      e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0; h[4] = (h[4] + e) | 0
  }
  digest() {
    this.finish()
    return bigEndianOut(this.h)
  }
}

const MD5_S = new Int32Array([7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21])
const MD5_K = new Int32Array(64).map((_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) | 0)

export class Md5 extends Blocks {
  constructor() {
    super(true)
    this.h = new Int32Array([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476])
    this.w = new Int32Array(16)
  }
  block(bytes, at) {
    const w = this.w
    const h = this.h
    for (let i = 0; i < 16; i++, at += 4) w[i] = bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)
    let a = h[0], b = h[1], c = h[2], d = h[3], x = 0, s = 0
    // One loop per group of 16 rounds: no test of which group inside the loop.
    for (let i = 0; i < 16; i++) {
      x = (a + ((b & c) | (~b & d)) + MD5_K[i] + w[i]) | 0
      s = MD5_S[i]; a = d; d = c; c = b; b = (b + ((x << s) | (x >>> (32 - s)))) | 0
    }
    for (let i = 16; i < 32; i++) {
      x = (a + ((d & b) | (~d & c)) + MD5_K[i] + w[(5 * i + 1) & 15]) | 0
      s = MD5_S[i]; a = d; d = c; c = b; b = (b + ((x << s) | (x >>> (32 - s)))) | 0
    }
    for (let i = 32; i < 48; i++) {
      x = (a + (b ^ c ^ d) + MD5_K[i] + w[(3 * i + 5) & 15]) | 0
      s = MD5_S[i]; a = d; d = c; c = b; b = (b + ((x << s) | (x >>> (32 - s)))) | 0
    }
    for (let i = 48; i < 64; i++) {
      x = (a + (c ^ (b | ~d)) + MD5_K[i] + w[(7 * i) & 15]) | 0
      s = MD5_S[i]; a = d; d = c; c = b; b = (b + ((x << s) | (x >>> (32 - s)))) | 0
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0
  }
  digest() {
    this.finish()
    const out = new Uint8Array(16)
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) out[i * 4 + j] = this.h[i] >>> (8 * j)
    return out
  }
}
