// SHA-1, SHA-256 and MD5 written for the browser's engines: the state in local variables, the message schedule in
// one Int32Array reused across blocks, words read from the bytes by shifts (no DataView), and input buffered only for
// a partial block. Each is { update(bytes), digest() → Uint8Array }, as @noble/hashes' are.

const K256 = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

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

export class Sha256 extends Blocks {
  constructor() {
    super(false)
    this.h = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
    this.w = new Int32Array(64)
  }
  block(bytes, at) {
    const w = this.w
    const h = this.h
    for (let i = 0; i < 16; i++, at += 4) w[i] = (bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15]
      const b = w[i - 2]
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3)
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], k = h[7]
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const t1 = (k + S1 + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0
      k = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + k) | 0
  }
  digest() {
    this.finish()
    return bigEndianOut(this.h)
  }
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
