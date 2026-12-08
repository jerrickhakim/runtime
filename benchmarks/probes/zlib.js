export default async (require, time) => {
  const zlib = require('zlib'); const { Buffer } = require('buffer')
  const kb64 = Buffer.alloc(64 << 10, 98); const gz = zlib.gzipSync(kb64)
  // wait for rust to load
  for (let i = 0; i < 50; i++) { zlib.gzipSync(kb64); await new Promise((r) => setTimeout(r, 20)) }
  return { gunzip: await time('gunzip', 300, () => zlib.gunzipSync(gz)), gzip: await time('gzip', 100, () => zlib.gzipSync(kb64)) }
}
