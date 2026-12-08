export default async (require, time) => {
  const { Buffer } = require('buffer')
  const P = Buffer.prototype
  class FastBuffer extends Uint8Array {}
  Object.setPrototypeOf(FastBuffer.prototype, P)
  Object.defineProperty(FastBuffer.prototype, 'constructor', { value: Buffer, writable: true, configurable: true })
  const POOL = 8192
  let pool = new ArrayBuffer(POOL), used = 0
  const fromPool = (size) => {
    if (size >= POOL >>> 1) return new FastBuffer(size)
    if (used + size > POOL) { pool = new ArrayBuffer(POOL); used = 0 }
    const b = new FastBuffer(pool, used, size)
    used = (used + size + 7) & ~7
    return b
  }
  const out = {}
  const enc = new TextEncoder()
  out.allocUnsafe1k = [await time('', 20000, () => Buffer.allocUnsafe(1024)), await time('', 20000, () => fromPool(1024))]
  out.allocUnsafe64 = [await time('', 20000, () => Buffer.allocUnsafe(64)), await time('', 20000, () => fromPool(64))]
  const buffers = Array.from({ length: 10 }, (_, i) => Buffer.alloc(100, i))
  const concat = (list) => { let total = 0; for (let i = 0; i < list.length; i++) total += list[i].length
    const t = fromPool(total); let at = 0; for (let i = 0; i < list.length; i++) { t.set(list[i], at); at += list[i].length } return t }
  out.concat10x100 = [await time('', 20000, () => Buffer.concat(buffers)), await time('', 20000, () => concat(buffers))]
  const text = 'héllo wörld, '.repeat(8)
  const ascii = 'hello world, this is a plain ascii string of moderate size!!'
  // short strings: encodeInto a pool slice sized at 3x, then trim (Node does the same: write to pool, trim)
  const fromString = (s) => {
    const max = s.length * 3
    if (max >= POOL >>> 1) return Object.setPrototypeOf(enc.encode(s), P)
    if (used + max > POOL) { pool = new ArrayBuffer(POOL); used = 0 }
    const { written } = enc.encodeInto(s, new Uint8Array(pool, used, max))
    const b = new FastBuffer(pool, used, written); used = (used + written + 7) & ~7; return b
  }
  out.fromUtf8_104 = [await time('', 20000, () => Buffer.from(text)), await time('', 20000, () => fromString(text))]
  out.fromAscii60 = [await time('', 20000, () => Buffer.from(ascii)), await time('', 20000, () => fromString(ascii))]
  const b64 = Buffer.alloc(16, 97).toString('base64')
  const fromB64 = (s) => { const bytes = Uint8Array.fromBase64(s); return new FastBuffer(bytes.buffer, bytes.byteOffset, bytes.length) }
  out.fromBase64_16 = [await time('', 20000, () => Buffer.from(b64, 'base64')), await time('', 20000, () => fromB64(b64))]
  const kb = Buffer.alloc(1024, 97)
  out.subarray = [await time('', 50000, (i) => kb.subarray(i & 255, 512)), await time('', 50000, (i) => new FastBuffer(kb.buffer, kb.byteOffset + (i & 255), 512 - (i & 255)))]
  const hex = Buffer.from('héllo wörld, '.repeat(8)).toString('hex')
  const fromHex = (s) => { const bytes = Uint8Array.fromHex(s); return new FastBuffer(bytes.buffer, bytes.byteOffset, bytes.length) }
  out.fromHex = [await time('', 20000, () => Buffer.from(hex, 'hex')), await time('', 20000, () => fromHex(hex))]
  return out
}
