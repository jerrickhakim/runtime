// Node's zlib for the runtime, over pako (zlib's deflate in JavaScript): gzip, deflate and raw deflate, and
// unzip (gzip or deflate, by header), as one-shot calls (sync and callback) and as Transform streams, plus
// crc32 and the constants. Brotli isn't here: its functions are, so code that wraps them as it loads
// (`promisify(zlib.brotliCompress)`) loads, but calling one fails.
import pako from 'pako'
import { Buffer } from './buffer.js'
import { backgroundWasm } from './wasm.js'
import stream from 'readable-stream/lib/ours/browser.js'

const { Transform } = stream

// The one-shot calls (gzipSync and the rest, and their callback forms) on Rust's zlib-rs compiled to WebAssembly
// (zlib-rs/, app/zlib-rs.wasm) instead of pako, once it has loaded: 2-4x pako's speed on real JavaScript in Chromium
// and WebKit (TIMELINE.md, "wasm-zlib"). Off (false) puts every call back on pako.
const RUST_ZLIB = true

// What Rust takes: the format's number (0 gzip, 1 zlib, 2 raw deflate) and whether it decompresses. Unzip, which
// detects gzip or zlib by header, stays on pako.
const RUST_FORMATS = { Gzip: [0, false], Deflate: [1, false], DeflateRaw: [2, false], Gunzip: [0, true], Inflate: [1, true], InflateRaw: [2, true] }
// Options Rust honors: a level, and chunkSize, which doesn't change a one-shot result. Anything else (windowBits,
// memLevel, strategy, dictionary, info, finishFlush, maxOutputLength) goes to pako, which has them.
const RUST_OPTIONS = new Set(['level', 'chunkSize'])

// zlib-rs.wasm, loaded in the background the first time a one-shot call asks (wasm.js): until it's ready, pako answers.
const rust = backgroundWasm('zlib-rs.wasm')

// One call through Rust: the output bytes, or null when it failed (pako then answers, with Node's error).
function rustTransform(exported, input, format, decompress, level) {
  const at = exported.allocate(input.byteLength)
  let output = 0
  let length = 0
  try {
    new Uint8Array(exported.memory.buffer, at, input.byteLength).set(input)
    output = exported.transform(at, input.byteLength, format, Number(decompress), level)
    if (!output) return null
    length = exported.output_len()
    // Out of Rust's memory, which a later call may grow and move.
    return new Uint8Array(exported.memory.buffer, output, length).slice()
  } finally {
    if (output) exported.release(output, length)
    exported.release(at, input.byteLength)
  }
}

// Loads it ahead and answers whether it loaded; `bytes` instead of the served file, for tests.
export const preloadRustZlib = (bytes) => (RUST_ZLIB ? rust.ready(bytes) : Promise.resolve(false))

// How many calls Rust answered, for tests.
export const rustAnswers = { count: 0 }

function rustRun(format, data, options) {
  const take = RUST_FORMATS[format]
  if (!RUST_ZLIB || !take || Object.keys(options ?? {}).some((key) => options[key] !== undefined && !RUST_OPTIONS.has(key))) return null
  const level = options?.level === undefined || options.level === -1 ? 6 : options.level
  if (!Number.isInteger(level) || level < 0 || level > 9) return null
  const input = bytesOf(data)
  // Nothing to decompress is Node's error, which pako gives; Rust's gzip reader takes it for no members.
  if (take[1] && input.length === 0) return null
  const exported = rust.now()
  if (!exported) return null
  const output = rustTransform(exported, input, take[0], take[1], level)
  if (!output) return null
  rustAnswers.count++
  return Buffer.from(output.buffer, output.byteOffset, output.byteLength)
}

// What each format is to pako: the class and the options that pick the format.
const FORMATS = {
  Gzip: [pako.Deflate, { gzip: true }],
  Gunzip: [pako.Inflate, {}],
  Deflate: [pako.Deflate, {}],
  Inflate: [pako.Inflate, {}],
  DeflateRaw: [pako.Deflate, { raw: true }],
  InflateRaw: [pako.Inflate, { raw: true }],
  // pako's Inflate reads gzip and zlib headers both, as Node's unzip does.
  Unzip: [pako.Inflate, {}],
}

// Only the options given: pako reads an undefined one as a value, not as "use the default".
function engine(format, options = {}) {
  const [Engine, picked] = FORMATS[format]
  const given = Object.fromEntries(['level', 'windowBits', 'memLevel', 'strategy', 'chunkSize']
    .filter((key) => options[key] !== undefined).map((key) => [key, options[key]]))
  return new Engine({ ...picked, ...given })
}

function bytesOf(data) {
  if (typeof data === 'string') return Buffer.from(data)
  if (data instanceof Uint8Array) return data
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  return new Uint8Array(data)
}

function failure(state) {
  const error = new Error(state.msg || 'zlib failed')
  error.code = state.err === -3 ? 'Z_DATA_ERROR' : 'Z_BUF_ERROR'
  error.errno = state.err
  return error
}

// The whole input through one engine: a Buffer of the output.
function run(format, data, options) {
  const fromRust = rustRun(format, data, options)
  if (fromRust) return fromRust
  const state = engine(format, options)
  const chunks = []
  state.onData = (chunk) => chunks.push(chunk)
  state.push(bytesOf(data), true)
  if (state.err) throw failure(state)
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)))
}

// A Transform that feeds chunks through as they come, and finishes the stream at the end: the engine's own when it can
// be (nativeStreamFor), pako's otherwise.
function streamFor(format, options) {
  const native = nativeStreamFor(format, options)
  if (native) return withNodeMethods(native)
  const state = engine(format, options)
  const out = new Transform({
    transform(chunk, encoding, done) {
      state.push(bytesOf(typeof chunk === 'string' ? Buffer.from(chunk, encoding) : chunk), false)
      done(state.err ? failure(state) : null)
    },
    flush(done) {
      state.push(new Uint8Array(0), true)
      done(state.err ? failure(state) : null)
    },
  })
  state.onData = (chunk) => out.push(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength))
  return withNodeMethods(out)
}

// What a zlib stream has beside a Transform's: flush (which Next calls for a streamed page) answers at once, as before.
function withNodeMethods(out) {
  out.bytesWritten = 0
  out.close = (done) => out.destroy() && done?.()
  out.flush = (kind, done) => (typeof kind === 'function' ? kind : done)?.()
  out.params = (level, strategy, done) => done?.()
  out.reset = () => {}
  return out
}

// The engine's own gzip and deflate (CompressionStream, DecompressionStream) for a stream in a format they have, with
// the default level and no window, memory or strategy settings: the native compressor, 1.9-2.8x pako's speed for a
// megabyte in WebKit and Chromium, 4x for decompressing. Next compresses each response through createGzip. The
// output is gzip all the same (within ~1% of pako's size); the one-shot calls stay on pako, since the native ones are
// asynchronous. null when a stream can't be native.
const NATIVE_FORMATS = { Gzip: ['gzip', true], Deflate: ['deflate', true], DeflateRaw: ['deflate-raw', true],
  Gunzip: ['gzip', false], Inflate: ['deflate', false], InflateRaw: ['deflate-raw', false] }
function nativeStreamFor(format, options = {}) {
  const [kind, compress] = NATIVE_FORMATS[format] ?? []
  if (!kind || typeof CompressionStream === 'undefined' || typeof DecompressionStream === 'undefined') return null
  const level = options.level
  if (level !== undefined && level !== -1 && level !== 6) return null
  if (['windowBits', 'memLevel', 'strategy', 'dictionary'].some((key) => options[key] !== undefined)) return null
  const native = compress ? new CompressionStream(kind) : new DecompressionStream(kind)
  const writer = native.writable.getWriter()
  const reader = native.readable.getReader()
  const asNodeError = (error) => {
    const failed = new Error(compress ? (error?.message ?? 'zlib failed') : 'incorrect header check')
    failed.code = compress ? 'Z_BUF_ERROR' : 'Z_DATA_ERROR'
    failed.errno = compress ? -5 : -3
    return failed
  }
  let failed = null
  const out = new Transform({
    transform(chunk, encoding, done) {
      writer.write(bytesOf(typeof chunk === 'string' ? Buffer.from(chunk, encoding) : chunk))
        .then(() => done(), (error) => done(asNodeError(failed ?? error)))
    },
    flush(done) {
      writer.close().then(() => pumped).then(() => done(failed ? asNodeError(failed) : null), (error) => done(asNodeError(failed ?? error)))
    },
  })
  // What comes out is read as it comes, so the compressor never waits on a full queue.
  const pumped = (async () => {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return
      out.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
    }
  })().catch((error) => {
    failed = error
  })
  return out
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})

function crc32(data, value = 0) {
  let crc = (value ^ 0xffffffff) >>> 0
  for (const byte of bytesOf(data)) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)) >>> 0
  return (crc ^ 0xffffffff) >>> 0
}

export const constants = {
  Z_NO_FLUSH: 0, Z_PARTIAL_FLUSH: 1, Z_SYNC_FLUSH: 2, Z_FULL_FLUSH: 3, Z_FINISH: 4, Z_BLOCK: 5, Z_OK: 0,
  Z_STREAM_END: 1, Z_NEED_DICT: 2, Z_ERRNO: -1, Z_STREAM_ERROR: -2, Z_DATA_ERROR: -3, Z_MEM_ERROR: -4,
  Z_BUF_ERROR: -5, Z_VERSION_ERROR: -6, Z_NO_COMPRESSION: 0, Z_BEST_SPEED: 1, Z_BEST_COMPRESSION: 9,
  Z_DEFAULT_COMPRESSION: -1, Z_FILTERED: 1, Z_HUFFMAN_ONLY: 2, Z_RLE: 3, Z_FIXED: 4, Z_DEFAULT_STRATEGY: 0,
  Z_MIN_WINDOWBITS: 8, Z_MAX_WINDOWBITS: 15, Z_DEFAULT_WINDOWBITS: 15, Z_MIN_LEVEL: -1, Z_MAX_LEVEL: 9,
  Z_DEFAULT_LEVEL: -1, Z_MIN_MEMLEVEL: 1, Z_MAX_MEMLEVEL: 9, Z_DEFAULT_MEMLEVEL: 8, Z_MIN_CHUNK: 64,
  Z_DEFAULT_CHUNK: 16384,
  // Brotli's, for the options code builds even though it can't compress here.
  BROTLI_DECODE: 8, BROTLI_ENCODE: 9, BROTLI_OPERATION_PROCESS: 0, BROTLI_OPERATION_FLUSH: 1, BROTLI_OPERATION_FINISH: 2,
  BROTLI_OPERATION_EMIT_METADATA: 3, BROTLI_PARAM_MODE: 0, BROTLI_MODE_GENERIC: 0, BROTLI_MODE_TEXT: 1, BROTLI_MODE_FONT: 2,
  BROTLI_DEFAULT_MODE: 0, BROTLI_PARAM_QUALITY: 1, BROTLI_MIN_QUALITY: 0, BROTLI_MAX_QUALITY: 11, BROTLI_DEFAULT_QUALITY: 11,
  BROTLI_PARAM_LGWIN: 2, BROTLI_MIN_WINDOW_BITS: 10, BROTLI_MAX_WINDOW_BITS: 24, BROTLI_LARGE_MAX_WINDOW_BITS: 30,
  BROTLI_DEFAULT_WINDOW: 22, BROTLI_PARAM_LGBLOCK: 3, BROTLI_MIN_INPUT_BLOCK_BITS: 16, BROTLI_MAX_INPUT_BLOCK_BITS: 24,
  BROTLI_PARAM_DISABLE_LITERAL_CONTEXT_MODELING: 4, BROTLI_PARAM_SIZE_HINT: 5, BROTLI_PARAM_LARGE_WINDOW: 6,
  BROTLI_PARAM_NPOSTFIX: 7, BROTLI_PARAM_NDIRECT: 8,
}

function noBrotli(name) {
  const error = new Error(`zlib.${name}: Brotli is not available in the iPhone runtime yet`)
  error.code = 'ERR_NOT_AVAILABLE_ON_IPHONE'
  return error
}

export function createZlib() {
  const zlib = { constants, crc32, ...constants }
  for (const format of Object.keys(FORMATS)) {
    const lower = format[0].toLowerCase() + format.slice(1)
    zlib[`${lower}Sync`] = (data, options) => run(format, data, options)
    zlib[lower] = (data, options, done) => {
      if (typeof options === 'function') [options, done] = [undefined, options]
      queueMicrotask(() => {
        let result
        try {
          result = run(format, data, options)
        } catch (error) {
          return done(error)
        }
        done(null, result)
      })
    }
    zlib[`create${format}`] = (options) => streamFor(format, options)
    zlib[format] = function (options) {
      return streamFor(format, options)
    }
  }
  for (const format of ['BrotliCompress', 'BrotliDecompress']) {
    const lower = format[0].toLowerCase() + format.slice(1)
    zlib[`${lower}Sync`] = () => {
      throw noBrotli(`${lower}Sync`)
    }
    zlib[lower] = (data, options, done) => {
      const error = noBrotli(lower)
      queueMicrotask(() => (typeof options === 'function' ? options : done)(error))
    }
    zlib[`create${format}`] = () => {
      throw noBrotli(`create${format}`)
    }
    zlib[format] = function () {
      throw noBrotli(format)
    }
  }
  return zlib
}
