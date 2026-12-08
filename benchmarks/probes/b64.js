export default async (require, time) => {
  const { Buffer } = require('buffer')
  const P = Buffer.prototype
  const out = {}
  for (const size of [16, 1024]) {
    const b64 = Buffer.alloc(size, 97).toString('base64'), hex = Buffer.alloc(size, 97).toString('hex')
    out[`base64 ${size}`] = [await time('', 20000, () => Buffer.from(b64, 'base64')), await time('', 20000, () => Object.setPrototypeOf(Uint8Array.fromBase64(b64), P))]
    out[`hex ${size}`] = [await time('', 20000, () => Buffer.from(hex, 'hex')), await time('', 20000, () => Object.setPrototypeOf(Uint8Array.fromHex(hex), P))]
  }
  return out
}
