export default async (require, time) => {
  const { Buffer } = require('buffer')
  const P = Buffer.prototype
  class FastBuffer extends Uint8Array {}
  Object.setPrototypeOf(FastBuffer.prototype, P)
  Object.defineProperty(FastBuffer.prototype, 'constructor', { value: Buffer, writable: true, configurable: true })
  function NT() {} NT.prototype = P
  const pool = new ArrayBuffer(8192)
  const out = {}
  out.setProto1k = await time('', 20000, () => Object.setPrototypeOf(new Uint8Array(1024), P))
  out.fast1k = await time('', 20000, () => new FastBuffer(1024))
  out.reflect1k = await time('', 20000, () => Reflect.construct(Uint8Array, [1024], NT))
  out.setProtoView = await time('', 20000, () => Object.setPrototypeOf(new Uint8Array(pool, 64, 1024), P))
  out.fastView = await time('', 20000, () => new FastBuffer(pool, 64, 1024))
  out.reflectView = await time('', 20000, () => Reflect.construct(Uint8Array, [pool, 64, 1024], NT))
  out.setProto16 = await time('', 20000, () => Object.setPrototypeOf(new Uint8Array(16), P))
  out.fast16 = await time('', 20000, () => new FastBuffer(16))
  // method calls on each kind
  const a = Object.setPrototypeOf(new Uint8Array(1024), P), b = new FastBuffer(1024), c = Reflect.construct(Uint8Array, [1024], NT)
  out.readSetProto = await time('', 50000, (i) => a.readUInt32LE(i & 1019))
  out.readFast = await time('', 50000, (i) => b.readUInt32LE(i & 1019))
  out.readReflect = await time('', 50000, (i) => c.readUInt32LE(i & 1019))
  out.checks = [b instanceof Buffer, Buffer.isBuffer(b), b.constructor === Buffer, b.toString('hex', 0, 2), Object.getPrototypeOf(c) === P]
  return out
}
