export default async (require, time) => {
  const { Buffer } = require('buffer')
  const P = Buffer.prototype
  const out = {}
  // --- pool, as Node's (8 KB, 8-byte aligned)
  const POOL = 8192
  let pool = new ArrayBuffer(POOL), used = 0
  const fromPool = (size) => {
    if (size > POOL >>> 1) return Object.setPrototypeOf(new Uint8Array(size), P)
    if (used + size > POOL) { pool = new ArrayBuffer(POOL); used = 0 }
    const b = Object.setPrototypeOf(new Uint8Array(pool, used, size), P)
    used = (used + size + 7) & ~7
    return b
  }
  out.allocUnsafe1k = await time('', 20000, () => Buffer.allocUnsafe(1024))
  out.allocUnsafe1kPool = await time('', 20000, () => fromPool(1024))
  out.alloc1k = await time('', 20000, () => Buffer.alloc(1024))
  out.alloc1kPoolFill = await time('', 20000, () => fromPool(1024).fill(0))
  out.newU8_1k = await time('', 20000, () => new Uint8Array(1024))
  out.newU8_1k_proto = await time('', 20000, () => Object.setPrototypeOf(new Uint8Array(1024), P))
  out.view1k = await time('', 20000, () => new Uint8Array(pool, 0, 1024))
  // --- concat
  const buffers = Array.from({ length: 10 }, (_, i) => Buffer.alloc(100, i))
  const concatPool = (list) => {
    let total = 0; for (let i = 0; i < list.length; i++) total += list[i].length
    const target = fromPool(total); let at = 0
    for (let i = 0; i < list.length; i++) { target.set(list[i], at); at += list[i].length }
    return target
  }
  const concatNew = (list) => {
    let total = 0; for (let i = 0; i < list.length; i++) total += list[i].length
    const target = Object.setPrototypeOf(new Uint8Array(total), P); let at = 0
    for (let i = 0; i < list.length; i++) { target.set(list[i], at); at += list[i].length }
    return target
  }
  out.concat = await time('', 20000, () => Buffer.concat(buffers))
  out.concatNew = await time('', 20000, () => concatNew(buffers))
  out.concatPool = await time('', 20000, () => concatPool(buffers))
  // --- from(utf8)
  const text = 'héllo wörld, '.repeat(8)
  const enc = new TextEncoder()
  out.fromUtf8 = await time('', 20000, () => Buffer.from(text))
  out.encodeOnly = await time('', 20000, () => enc.encode(text))
  out.fromUtf8Pool = await time('', 20000, () => { const b = fromPool(Buffer.byteLength(text)); enc.encodeInto(text, b); return b })
  const jsEncode = (s) => {
    const n = s.length; let len = 0
    for (let i = 0; i < n; i++) { const c = s.charCodeAt(i); len += c < 0x80 ? 1 : c < 0x800 ? 2 : (c >= 0xd800 && c <= 0xdbff) ? (i++, 4) : 3 }
    const b = fromPool(len); let o = 0
    for (let i = 0; i < n; i++) {
      let c = s.charCodeAt(i)
      if (c < 0x80) b[o++] = c
      else if (c < 0x800) { b[o++] = 0xc0 | (c >> 6); b[o++] = 0x80 | (c & 63) }
      else { b[o++] = 0xe0 | (c >> 12); b[o++] = 0x80 | ((c >> 6) & 63); b[o++] = 0x80 | (c & 63) }  // (surrogates not handled in probe)
    }
    return b
  }
  out.fromUtf8JS = await time('', 20000, () => jsEncode(text))
  const ascii = 'hello world, this is a plain ascii string of moderate size!!'
  out.fromAscii60 = await time('', 20000, () => Buffer.from(ascii))
  out.fromAscii60JS = await time('', 20000, () => jsEncode(ascii))
  // --- base64 16 B
  const b64 = Buffer.alloc(16, 97).toString('base64')
  out.fromB64_16 = await time('', 20000, () => Buffer.from(b64, 'base64'))
  out.fromB64_16direct = await time('', 20000, () => Object.setPrototypeOf(Uint8Array.fromBase64(b64), P))
  // --- indexOf byte, 1 KB, not found
  const kb = Buffer.alloc(1024, 97)
  const nativeIndexOf = Uint8Array.prototype.indexOf
  out.indexOf = await time('', 20000, () => kb.indexOf(98))
  out.indexOfNative = await time('', 20000, () => nativeIndexOf.call(kb, 98))
  const loopIndexOf = (b, v, from = 0) => { for (let i = from, n = b.length; i < n; i++) if (b[i] === v) return i; return -1 }
  out.indexOfLoop = await time('', 20000, () => loopIndexOf(kb, 98))
  // --- equals distinct 1KB
  const eq = Buffer.from(kb)
  out.equals = await time('', 20000, () => kb.equals(eq))
  const f64eq = (a, b) => { // compare via Float64 bit patterns is unsafe (NaN); use two Int32 per step unrolled
    const n = a.length >> 2, x = new Int32Array(a.buffer, a.byteOffset, n), y = new Int32Array(b.buffer, b.byteOffset, n)
    let i = 0; for (; i + 4 <= n; i += 4) if ((x[i] ^ y[i]) | (x[i + 1] ^ y[i + 1]) | (x[i + 2] ^ y[i + 2]) | (x[i + 3] ^ y[i + 3])) return false
    for (; i < n; i++) if (x[i] !== y[i]) return false
    return true }
  out.equalsUnrolled = await time('', 20000, () => f64eq(kb, eq))
  return out
}
