// One timed loop per Node API function, the same list run in Node itself and in the runtime (Chromium, WebKit):
// Node is the bar, since its core is native code, and a function far slower in the runtime than in Node is a place to
// look. `require` is Node's own or the runtime's; `fs` paths are a small project (in Node, a folder in /tmp).
// Each op is { name, n, run(i) }; run may return a promise (timers, streams), which the loop awaits.

export function makeOps(require, { root = '/app' } = {}) {
  const path = require('path')
  const events = require('events')
  const util = require('util')
  const crypto = require('crypto')
  const zlib = require('zlib')
  const fs = require('fs')
  const stream = require('stream')
  const querystring = require('querystring')
  const assert = require('assert')
  const { StringDecoder } = require('string_decoder')
  const url = require('url')
  const { Buffer } = require('buffer')
  const process = require('process')
  const { setImmediate, setTimeout } = require('timers')

  const kb = Buffer.alloc(1024, 97)
  const kb64 = Buffer.alloc(64 << 10, 98)
  const gzipped = zlib.gzipSync(kb64)
  const text = 'héllo wörld, '.repeat(8)
  const hex = Buffer.from(text).toString('hex')
  const object = { name: 'runtime', list: [1, 2, 3], nested: { a: true, b: null, c: 'x' } }
  const emitter = new events.EventEmitter()
  emitter.on('tick', () => {})
  const three = new events.EventEmitter()
  for (let i = 0; i < 3; i++) three.on('tick', () => {})
  const buffers = Array.from({ length: 10 }, (_, i) => Buffer.alloc(100, i))
  const decoder = new StringDecoder('utf8')
  const promisified = util.promisify((value, done) => done(null, value))

  const ops = [
    { name: 'path.join', n: 20000, run: (i) => path.join('/app/src', 'components', `file${i & 7}.tsx`) },
    { name: 'path.resolve', n: 20000, run: (i) => path.resolve('/app/src', '../lib', `file${i & 7}.js`) },
    { name: 'path.relative', n: 20000, run: (i) => path.relative('/app/src/a/b', `/app/lib/c${i & 7}`) },
    { name: 'path.dirname', n: 50000, run: (i) => path.dirname(`/app/src/components/file${i & 7}.tsx`) },
    { name: 'path.extname', n: 50000, run: (i) => path.extname(`/app/src/file${i & 7}.module.css`) },
    { name: 'path.normalize', n: 20000, run: (i) => path.normalize(`/app/./src//../lib/${i & 7}/`) },
    { name: 'url.fileURLToPath', n: 20000, run: (i) => url.fileURLToPath(`file:///app/src/file${i & 7}.js`) },
    { name: 'url.pathToFileURL', n: 20000, run: (i) => url.pathToFileURL(`/app/src/file${i & 7}.js`).href },
    { name: 'events.emit (1 listener)', n: 50000, run: () => emitter.emit('tick', 1) },
    { name: 'events.emit (3 listeners)', n: 50000, run: () => three.emit('tick', 1, 2) },
    { name: 'events.once + emit', n: 20000, run: () => { const e = new events.EventEmitter(); e.once('x', () => {}); e.emit('x') } },
    { name: 'Buffer.alloc(1024)', n: 20000, run: () => Buffer.alloc(1024) },
    { name: 'Buffer.concat(10×100 B)', n: 20000, run: () => Buffer.concat(buffers) },
    { name: 'Buffer.from(utf8 string)', n: 20000, run: () => Buffer.from(text) },
    { name: 'buffer.toString(utf8)', n: 20000, run: () => kb.toString('utf8') },
    { name: 'buffer.toString(hex)', n: 5000, run: () => kb.toString('hex') },
    { name: 'Buffer.from(hex)', n: 5000, run: () => Buffer.from(hex, 'hex') },
    { name: 'buffer.toString(base64) 64 KB', n: 500, run: () => kb64.toString('base64') },
    { name: 'buffer.subarray', n: 50000, run: (i) => kb.subarray(i & 255, 512) },
    { name: 'buffer.readUInt32LE', n: 50000, run: (i) => kb.readUInt32LE(i & 1019) },
    { name: 'buffer.equals(1 KB)', n: 20000, run: () => kb.equals(kb) },
    { name: 'buffer.indexOf(byte)', n: 20000, run: () => kb.indexOf(98) },
    { name: 'util.format', n: 20000, run: (i) => util.format('%s is %d and %j', 'x', i, object) },
    { name: 'util.inspect(object)', n: 5000, run: () => util.inspect(object) },
    { name: 'util.promisify call', n: 5000, run: (i) => promisified(i) },
    { name: 'JSON round trip (baseline)', n: 20000, run: () => JSON.parse(JSON.stringify(object)) },
    { name: 'crypto sha1 1 KB → hex', n: 5000, run: () => crypto.createHash('sha1').update(kb).digest('hex') },
    { name: 'crypto sha256 1 KB → hex', n: 5000, run: () => crypto.createHash('sha256').update(kb).digest('hex') },
    { name: 'crypto md5 1 KB → hex', n: 5000, run: () => crypto.createHash('md5').update(kb).digest('hex') },
    { name: 'crypto sha1 64 KB → hex', n: 200, run: () => crypto.createHash('sha1').update(kb64).digest('hex') },
    { name: 'crypto.randomBytes(16)', n: 20000, run: () => crypto.randomBytes(16) },
    { name: 'crypto.randomUUID', n: 20000, run: () => crypto.randomUUID() },
    { name: 'zlib.gzipSync 64 KB', n: 100, run: () => zlib.gzipSync(kb64) },
    { name: 'zlib.gunzipSync 64 KB', n: 300, run: () => zlib.gunzipSync(gzipped) },
    { name: 'StringDecoder.write 1 KB', n: 20000, run: () => decoder.write(kb) },
    { name: 'querystring.parse', n: 20000, run: (i) => querystring.parse(`a=${i}&b=two&c=th%20ree&d=4`) },
    { name: 'querystring.stringify', n: 20000, run: (i) => querystring.stringify({ a: i, b: 'two', c: 'th ree' }) },
    { name: 'assert.deepStrictEqual', n: 5000, run: () => assert.deepStrictEqual(object, { name: 'runtime', list: [1, 2, 3], nested: { a: true, b: null, c: 'x' } }) },
    { name: 'process.nextTick', n: 20000, run: () => new Promise((resolve) => process.nextTick(resolve)) },
    { name: 'setImmediate', n: 5000, run: () => new Promise((resolve) => setImmediate(resolve)) },
    { name: 'setTimeout 0', n: 500, run: () => new Promise((resolve) => setTimeout(resolve, 0)) },
    { name: 'stream: 100 chunks through PassThrough', n: 200, run: () => new Promise((resolve) => {
      const through = new stream.PassThrough()
      let count = 0
      through.on('data', () => { count++ })
      through.on('end', resolve)
      for (let i = 0; i < 100; i++) through.write(kb)
      through.end()
    }) },
    { name: 'stream: Readable.from 100 → Writable', n: 200, run: () => new Promise((resolve) => {
      stream.Readable.from(buffers.concat(buffers, buffers, buffers, buffers, buffers, buffers, buffers, buffers, buffers))
        .pipe(new stream.Writable({ write: (chunk, encoding, done) => done() })).on('finish', resolve)
    }) },
    { name: 'fs.statSync (exists)', n: 20000, run: (i) => fs.statSync(`${root}/src/file${i & 7}.js`) },
    { name: 'fs.statSync (missing, no throw)', n: 20000, run: (i) => fs.statSync(`${root}/src/none${i & 7}.js`, { throwIfNoEntry: false }) },
    { name: 'fs.existsSync', n: 20000, run: (i) => fs.existsSync(`${root}/src/file${i & 7}.js`) },
    { name: 'fs.readFileSync utf8 (1 KB)', n: 20000, run: (i) => fs.readFileSync(`${root}/src/file${i & 7}.js`, 'utf8') },
    { name: 'fs.readdirSync', n: 20000, run: () => fs.readdirSync(`${root}/src`) },
    { name: 'fs.writeFileSync (1 KB)', n: 5000, run: (i) => fs.writeFileSync(`${root}/out/w${i & 7}.txt`, kb) },
    { name: 'fs.promises.readFile', n: 5000, run: (i) => fs.promises.readFile(`${root}/src/file${i & 7}.js`) },
    { name: 'require (cached)', n: 50000, run: () => require('path') },
  ]
  // Distinct equal buffers exercise comparison instead of the identity fast path.
  const equal = Buffer.from(kb)
  ops.push({ name: 'buffer.equals(distinct 1 KB)', n: 20000, run: () => kb.equals(equal),
    verify: (value) => value === true })
  for (const size of [16, 1024, 65536]) {
    const bytes = Buffer.alloc(size, 97)
    const encoded = bytes.toString('base64')
    for (const encoding of ['utf8', 'hex', 'base64']) {
      ops.push({ name: `buffer.toString(${encoding}) ${size} B`, n: 1000,
        run: () => bytes.toString(encoding), verify: (value) => value === (encoding === 'utf8' ? 'a'.repeat(size) : encoding === 'hex' ? '61'.repeat(size) : encoded) })
    }
    ops.push({ name: `Buffer.from(base64) ${size} B`, n: 1000,
      run: () => Buffer.from(encoded, 'base64'), verify: (value) => value.length === size && value.every((byte) => byte === 97) })
    ops.push({ name: `buffer.copy ${size} B`, n: 1000,
      run: () => bytes.copy(Buffer.alloc(size)), verify: (value) => value === size })
    ops.push({ name: `crypto sha256 ${size} B`, n: 1000,
      run: () => crypto.createHash('sha256').update(bytes).digest('hex') })
  }
  const net = require('net')
  ops.push(
    { name: 'path.basename', n: 20000, run: (i) => path.basename(`/app/src/file${i & 7}.js`, '.js') },
    { name: 'net.isIP IPv4', n: 20000, run: () => net.isIP('127.0.0.1'), verify: (value) => value === 4 },
    { name: 'net.isIP IPv6', n: 20000, run: () => net.isIP('fe80::1'), verify: (value) => value === 6 },
    { name: 'fs.readdirSync withFileTypes', n: 5000, run: () => fs.readdirSync(`${root}/src`, { withFileTypes: true }) },
    { name: 'fs.statSync (missing, throw)', n: 5000, run: () => {
      try { fs.statSync(`${root}/src/missing.js`) } catch (error) { return error.code }
    }, verify: (value) => value === 'ENOENT' },
    { name: 'Error construct', n: 5000, run: (i) => new Error(`missing${i}`) },
    { name: 'Error stack read', n: 5000, run: (i) => new Error(`missing${i}`).stack },
    { name: 'harness.identity (overhead reference)', n: 50000, run: (i) => i },
  )
  return ops
}

export { timeOps } from './timing.js'
