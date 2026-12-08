// Node's buffer module: the `buffer` port (by file, so Node doesn't give its own), with what Node added since:
// indexOf, lastIndexOf and includes take any Uint8Array, and isUtf8 and isAscii exist. The patches are on the
// port's Buffer itself, so other code bundled with it (readable-stream) gets them too.
import * 
as port from 'buffer/index.js'
import { validateRustBuffer } from './buffer-rust.js'
import { invalidArgType, outOfRange } from './node-errors.js'
import { nodeRequire, registerBuiltin } from './node-registry.js'
import { captureCallSites } from './stack.js'

// Node's Buffer function once this file has made it (NodeBuffer, at the end); the port's until then.
export let Buffer = port.Buffer
// A bundler may rename the port's constructor to avoid a clash; code reads Buffer.name.
Object.defineProperty(Buffer, 'name', { value: 'Buffer' })

// Node's FastBuffer: Buffers made as a subclass of Uint8Array, whose prototype becomes Buffer.prototype (the port's
// methods moved onto it), instead of a Uint8Array given Buffer's prototype afterwards. Setting a typed array's
// prototype is what a Buffer cost in Chromium: a view over existing memory took 0.021 µs, 0.055 once its prototype
// was set (benchmarks/LOG.md, 2026-10-08 probes). The port still makes some itself (its own fromString for latin1
// and the like): those keep setPrototypeOf, with the same prototype.
class FastBuffer extends Uint8Array {}
for (const key of Reflect.ownKeys(Buffer.prototype)) {
  if (key !== 'constructor') Object.defineProperty(FastBuffer.prototype, key, Object.getOwnPropertyDescriptor(Buffer.prototype, key))
}
Object.defineProperty(FastBuffer.prototype, 'constructor', { value: Buffer, writable: true, configurable: true })
Buffer.prototype = FastBuffer.prototype

// V8: Chromium, whose pages and workers have Intl.v8BreakIterator (WebKit's don't), or Node itself, for the tests
// (process.versions.v8; the runtime's own process has no v8). The pool below is for it alone: WebKit makes views on a
// shared buffer more slowly than small fresh arrays (allocUnsafe(1024) 0.186 → 0.275 µs pooled).
const V8 = (typeof Intl === 'object' && typeof Intl.v8BreakIterator === 'function') ||
  typeof globalThis.process?.versions?.v8 === 'string'
// Node's pool: small Buffers (allocUnsafe, concat, from a string or a copy) are views on one 8 KB ArrayBuffer, a new
// one when it's full, each start aligned to 8. In Chromium a pooled 1 KB Buffer took 0.197 µs against 0.465, a 60
// character string's 0.168 against 0.515. As in Node, such a Buffer's .buffer is the pool, and isPooled says so, so
// worker_threads copies it instead of transferring (and detaching) every other Buffer on it.
const POOL_SIZE = 8192
let pool = null
let poolUsed = POOL_SIZE
const pools = new WeakSet()
export const isPooled = (value) => pools.has(value)
function poolRoom(size) {
  if (poolUsed + size > POOL_SIZE) {
    pool = new ArrayBuffer(POOL_SIZE)
    pools.add(pool)
    poolUsed = 0
  }
}
function pooled(size) {
  poolRoom(size)
  const bytes = new FastBuffer(pool, poolUsed, size)
  poolUsed = (poolUsed + size + 7) & ~7
  return bytes
}
// allocUnsafe's memory, not zeroed when pooled (as Node's); `size` already checked.
const unsafe = (size) => (V8 && size < POOL_SIZE >>> 1 ? pooled(size) : new FastBuffer(size))

const nativeIndexOf = Uint8Array.prototype.indexOf
for (const name of ['indexOf', 'lastIndexOf', 'includes']) {
  const original = Buffer.prototype[name]
  Buffer.prototype[name] = function (value, ...rest) {
    // A byte, from an integer offset: the engine's own search (Node takes the number's low byte, as `& 255` does).
    if (name !== 'lastIndexOf' && typeof value === 'number' && rest.length <= 1 && (rest[0] === undefined || Number.isInteger(rest[0]))) {
      const found = nativeIndexOf.call(this, value & 255, rest[0])
      return name === 'includes' ? found !== -1 : found
    }
    const asBuffer = value instanceof Uint8Array && !Buffer.isBuffer(value) ? Buffer.from(value.buffer, value.byteOffset, value.byteLength) : value
    return original.call(this, asBuffer, ...rest)
  }
}

// base64url (Node 15.7), which the port doesn't know: read and written through base64, its `-` and `_` as
// `+` and `/`, without padding. Next encodes ids with it.
const toBase64 = (text) => text.replace(/-/g, '+').replace(/_/g, '/')
const isBase64URL = (encoding) => typeof encoding === 'string' && encoding.toLowerCase() === 'base64url'
const { toString, write } = Buffer.prototype
const { from, byteLength, isEncoding } = Buffer
Buffer.prototype.toString = function (encoding, ...range) {
  if (!isBase64URL(encoding)) return toString.call(this, encoding, ...range)
  return toString.call(this, 'base64', ...range).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
Buffer.prototype.write = function (string, ...rest) {
  const at = rest.findIndex(isBase64URL)
  if (at < 0) return write.call(this, string, ...rest)
  rest[at] = 'base64'
  return write.call(this, toBase64(string), ...rest)
}
Buffer.from = function (value, encoding, length) {
  return typeof value === 'string' && isBase64URL(encoding) ? from.call(this, toBase64(value), 'base64') : from.call(this, value, encoding, length)
}
Buffer.byteLength = function (value, encoding) {
  return typeof value === 'string' && isBase64URL(encoding) ? byteLength.call(this, toBase64(value), 'base64') : byteLength.call(this, value, encoding)
}
Buffer.isEncoding = (encoding) => isBase64URL(encoding) || isEncoding(encoding)

// UTF-8, the encoding nearly everything uses (webpack's sources and source maps, readFileSync's text), through the
// engine's own TextEncoder and TextDecoder: the port encodes and decodes it a character at a time in JavaScript,
// over a second of a Next start. Same bytes and text as Node: lone surrogates become U+FFFD, a byte order mark stays
// in the text (`ignoreBOM`), invalid bytes decode to U+FFFD, and a write that doesn't fit stops at a whole character.
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { ignoreBOM: true })
const isUtf8Name = (encoding) => encoding === undefined || encoding === 'utf8' || encoding === 'utf-8' ||
  (typeof encoding === 'string' && /^utf-?8$/i.test(encoding))
const { from: portFrom, byteLength: portByteLength } = Buffer
const { toString: portToString, write: portWrite } = Buffer.prototype
// hex and base64 the same way where the engine has fromHex/toHex/fromBase64 (Chromium 140, Safari 18.2). Their
// decoders are strict where Node's are lenient (an odd hex digit, a URL-safe or stray base64 character, padding
// inside): anything they refuse goes to the port, which decodes it as Node does.
const isHexName = (encoding) => typeof encoding === 'string' && /^hex$/i.test(encoding)
// Node's hex decoding: pair by pair, up to the first pair that isn't two hex digits (the port's parseInt read '0g' as 0).
function hexPairs(value) {
  const digit = (code) => (code >= 48 && code <= 57 ? code - 48 : code >= 97 && code <= 102 ? code - 87 : code >= 65 && code <= 70 ? code - 55 : -1)
  const bytes = new Uint8Array(value.length >> 1)
  let length = 0
  for (; length < bytes.length; length++) {
    const high = digit(value.charCodeAt(length * 2))
    const low = digit(value.charCodeAt(length * 2 + 1))
    if (high < 0 || low < 0) break
    bytes[length] = high * 16 + low
  }
  return bytes.subarray(0, length)
}
function decodeStrict(decode, value) {
  try {
    return decode(value)
  } catch {
    return null
  }
}
// An array the engine made (TextEncoder, fromHex, fromBase64) as a Buffer. In WebKit, the array itself, its prototype
// changed: a second view over it cost as much again (from(hex) 16 B 0.209 → 0.041 µs, base64 0.227 → 0.079). In
// Chromium, a FastBuffer over its memory, no slower there, so every Buffer has the one shape.
const adopt = V8 ? (bytes) => new FastBuffer(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  : (bytes) => Object.setPrototypeOf(bytes, Buffer.prototype)
const isArrayBuffer = (value) => value instanceof ArrayBuffer || (typeof SharedArrayBuffer === 'function' && value instanceof SharedArrayBuffer)
Buffer.from = function (value, encoding, length) {
  if (this !== Buffer) return portFrom.call(this, value, encoding, length)
  if (typeof value === 'string') {
    if (isHexName(encoding)) return adopt((typeof Uint8Array.fromHex === 'function' && decodeStrict(Uint8Array.fromHex, value)) || hexPairs(value))
    if (isBase64Name(encoding) && typeof Uint8Array.fromBase64 === 'function') {
      const bytes = decodeStrict(Uint8Array.fromBase64, value)
      if (bytes) return adopt(bytes)
    }
    if (isUtf8Name(encoding)) {
      // A short string straight into the pool, as Node writes it: room for its longest encoding, then what it took.
      if (V8 && value.length * 3 < POOL_SIZE >>> 1) {
        poolRoom(value.length * 3)
        const { written } = encoder.encodeInto(value, new Uint8Array(pool, poolUsed, value.length * 3))
        const bytes = new FastBuffer(pool, poolUsed, written)
        poolUsed = (poolUsed + written + 7) & ~7
        return bytes
      }
      return adopt(encoder.encode(value))
    }
  } else if (value instanceof Uint8Array) {
    // A copy, as the port's (which made one, then a second view over it).
    const bytes = unsafe(value.length)
    bytes.set(value)
    return bytes
  } else if (isArrayBuffer(value)) {
    // A view on it, with the port's checks and errors.
    if (encoding < 0 || value.byteLength < encoding) throw new RangeError('"offset" is outside of buffer bounds')
    if (value.byteLength < encoding + (length || 0)) throw new RangeError('"length" is outside of buffer bounds')
    if (encoding === undefined && length === undefined) return new FastBuffer(value)
    return length === undefined ? new FastBuffer(value, encoding) : new FastBuffer(value, encoding, length)
  }
  return portFrom.call(this, value, encoding, length)
}

// alloc, allocUnsafe and concat as FastBuffers (allocUnsafe and concat pooled in Chromium); anything the port would
// refuse goes to it, for its errors.
const { alloc: portAlloc, allocUnsafe: portAllocUnsafe, concat: portConcat } = Buffer
const isSize = (size) => typeof size === 'number' && size >= 0 && size < port.kMaxLength
Buffer.alloc = function (size, fill, encoding) {
  if (!isSize(size)) return portAlloc.call(this, size, fill, encoding)
  const bytes = new FastBuffer(size)
  if (fill === undefined || size === 0) return bytes
  return typeof encoding === 'string' ? bytes.fill(fill, encoding) : bytes.fill(fill)
}
Buffer.allocUnsafe = function (size) {
  return isSize(size) ? unsafe(size | 0) : portAllocUnsafe.call(this, size)
}
Buffer.allocUnsafeSlow = function (size) {
  return isSize(size) ? new FastBuffer(size | 0) : portAllocUnsafe.call(this, size)
}
Buffer.concat = function (list, length) {
  if (!Array.isArray(list) || (length !== undefined && !isSize(length))) return portConcat.call(this, list, length)
  let total = 0
  for (let i = 0; i < list.length; i++) {
    if (!(list[i] instanceof Uint8Array)) return portConcat.call(this, list, length)
    total += list[i].length
  }
  const size = length === undefined ? total : length | 0
  const bytes = unsafe(size)
  let at = 0
  for (let i = 0; i < list.length && at < size; i++) {
    const item = list[i]
    if (at + item.length > size) {
      bytes.set(item.subarray(0, size - at), at)
      at = size
    } else {
      bytes.set(item, at)
      at += item.length
    }
  }
  // A length past the parts' total is zeros, as Node's (a pooled Buffer isn't).
  if (at < size) bytes.fill(0, at)
  return bytes
}
Buffer.byteLength = function (value, encoding) {
  if (typeof value !== 'string' || !isUtf8Name(encoding)) return portByteLength.call(this, value, encoding)
  let length = value.length
  for (let at = 0; at < value.length; at++) {
    const code = value.charCodeAt(at)
    if (code < 0x80) continue
    if (code < 0x800) length += 1
    else if (code >= 0xd800 && code <= 0xdbff && at + 1 < value.length && (value.charCodeAt(at + 1) & 0xfc00) === 0xdc00) {
      length += 2
      at++
    } else length += 2
  }
  return length
}
// Base64 the same way, through the engine where it has toBase64 (Chromium 140, Safari 18.2), else btoa: source maps
// travel as base64 (webpack's eval-source-map embeds every module's), and the port encodes it in JavaScript too.
// A view of Buffer type over bytes, directly: the port's subarray and slice go through Buffer's own constructor (2-3x
// the time in Chromium and WebKit). A FastBuffer, as alloc and from make them (with Reflect.construct, Buffers had two
// shapes, and calls that saw both, like readUInt32LE after a subarray, were slower in Chromium).
const bufferView = (buffer, offset, length) => new FastBuffer(buffer, offset, length)
const relativeIndex = (value, length) => {
  let index = Math.trunc(Number(value))
  if (index !== index) index = 0
  return index < 0 ? Math.max(length + index, 0) : Math.min(index, length)
}
Buffer.prototype.subarray = function (begin, end) {
  const length = this.length
  const from = begin === undefined ? 0 : relativeIndex(begin, length)
  const to = end === undefined ? length : relativeIndex(end, length)
  return bufferView(this.buffer, this.byteOffset + from, Math.max(to - from, 0))
}
// Node's slice is subarray (a view, not a copy).
Buffer.prototype.slice = Buffer.prototype.subarray

// equals compares four bytes at a time where both views are aligned to four (6-7x the port's, which goes through
// compare a byte at a time). A Uint8Array is compared too, as Node does; anything else throws as the port does.
const portEquals = Buffer.prototype.equals
Buffer.prototype.equals = function (other) {
  if (this === other) return true
  if (!(other instanceof Uint8Array)) return portEquals.call(this, other)
  const length = this.length
  if (length !== other.length) return false
  let at = 0
  if ((this.byteOffset & 3) === 0 && (other.byteOffset & 3) === 0) {
    const words = length >> 2
    const mine = new Int32Array(this.buffer, this.byteOffset, words)
    const theirs = new Int32Array(other.buffer, other.byteOffset, words)
    for (let i = 0; i < words; i++) if (mine[i] !== theirs[i]) return false
    at = words << 2
  }
  for (; at < length; at++) if (this[at] !== other[at]) return false
  return true
}

// copy as Node's (lib/buffer.js copyImpl): its argument rules and errors, then one set or copyWithin (12-16x the port's
// for small copies, and the port's rules differed: a start past the end copied nothing, fractions counted fractions).
const portCopy = Buffer.prototype.copy
const toInteger = (value, fallback) => {
  const number = +value
  if (number !== number || number < Number.MIN_SAFE_INTEGER || number > Number.MAX_SAFE_INTEGER) return fallback
  return number % 1 === 0 ? number : Math.floor(number)
}
Buffer.prototype.copy = function (target, targetStart, sourceStart, sourceEnd) {
  if (!(target instanceof Uint8Array)) return portCopy.call(this, target, targetStart, sourceStart, sourceEnd)
  let to = 0
  if (targetStart !== undefined) {
    to = Number.isInteger(targetStart) ? targetStart : toInteger(targetStart, 0)
    if (to < 0) throw outOfRange('targetStart', '>= 0', to)
  }
  let from = 0
  if (sourceStart !== undefined) {
    from = Number.isInteger(sourceStart) ? sourceStart : toInteger(sourceStart, 0)
    if (from < 0 || from > this.length) throw outOfRange('sourceStart', `>= 0 && <= ${this.length}`, from)
  }
  let end = this.length
  if (sourceEnd !== undefined) {
    end = Number.isInteger(sourceEnd) ? sourceEnd : toInteger(sourceEnd, 0)
    if (end < 0) throw outOfRange('sourceEnd', '>= 0', end)
  }
  if (to >= target.length || from >= end) return 0
  const count = Math.min(end - from, target.length - to, this.length - from)
  if (count <= 0) return 0
  if (this === target) this.copyWithin(to, from, from + count)
  else Uint8Array.prototype.set.call(target, new Uint8Array(this.buffer, this.byteOffset + from, count), to)
  return count
}

const isBase64Name = (encoding) => typeof encoding === 'string' && /^base64$/i.test(encoding)
function encodeBase64(bytes) {
  if (typeof bytes.toBase64 === 'function') return Uint8Array.prototype.toBase64.call(bytes)
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000))
  return btoa(binary)
}
Buffer.prototype.toString = function (encoding, start, end) {
  if (isHexName(encoding) && typeof this.toHex === 'function') {
    const from = Math.max(0, Math.trunc(Number(start) || 0))
    const to = end === undefined || end > this.length ? this.length : Math.trunc(Number(end) || 0)
    return to <= from ? '' : Uint8Array.prototype.toHex.call(new Uint8Array(this.buffer, this.byteOffset + from, to - from))
  }
  if (isBase64Name(encoding)) {
    const from = Math.max(0, Math.trunc(Number(start) || 0))
    const to = end === undefined || end > this.length ? this.length : Math.trunc(Number(end) || 0)
    return to <= from ? '' : encodeBase64(new Uint8Array(this.buffer, this.byteOffset + from, to - from))
  }
  if (!isUtf8Name(encoding)) return portToString.call(this, encoding, start, end)
  if (start === undefined && end === undefined) return decoder.decode(this)
  const from = Math.max(0, Math.trunc(Number(start) || 0))
  const to = end === undefined || end > this.length ? this.length : Math.trunc(Number(end) || 0)
  return to <= from ? '' : decoder.decode(new Uint8Array(this.buffer, this.byteOffset + from, to - from))
}
// write(string[, offset[, length]][, encoding]), as Node takes it.
Buffer.prototype.write = function (string, ...rest) {
  let [offset, length, encoding] = rest
  if (typeof offset === 'string') [offset, length, encoding] = [0, undefined, offset]
  else if (typeof length === 'string') [length, encoding] = [undefined, length]
  if (typeof string !== 'string' || !isUtf8Name(encoding)) return portWrite.call(this, string, ...rest)
  const at = offset === undefined ? 0 : offset >>> 0
  if (at > this.length) throw new RangeError('Attempt to access memory outside buffer bounds')
  const room = Math.min(this.length - at, length === undefined ? Infinity : length >>> 0)
  return encoder.encodeInto(string, this.subarray(at, at + room)).written
}

// Node accepts typed arrays and (shared) ArrayBuffers, but not DataView or arbitrary array-like objects.
const typedLength = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype), 'byteLength').get
const arrayLength = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get
const sharedLength = typeof SharedArrayBuffer === 'function'
  ? Object.getOwnPropertyDescriptor(SharedArrayBuffer.prototype, 'byteLength').get : null
const emptyBytes = new Uint8Array()
function validationBytes(input) {
  let length
  if (ArrayBuffer.isView(input)) {
    try { length = typedLength.call(input) } catch { throw invalidValidationInput() }
    // Node treats a detached typed-array view like an empty one.
    return length ? new Uint8Array(input.buffer, input.byteOffset, length) : emptyBytes
  }
  try { length = arrayLength.call(input) } catch {
    try {
      if (!sharedLength) throw new TypeError()
      length = sharedLength.call(input)
    } catch { throw invalidValidationInput() }
  }
  try { return new Uint8Array(input, 0, length) } catch {
    throw Object.assign(new Error('Cannot validate on a detached buffer'), { code: 'ERR_INVALID_STATE' })
  }
}
function invalidValidationInput() {
  return Object.assign(new TypeError('The "input" argument must be an instance of Buffer, TypedArray, or ArrayBuffer'), { code: 'ERR_INVALID_ARG_TYPE' })
}
function isUtf8(input) {
  const bytes = validationBytes(input)
  // Preserve the obvious early failure without copying a large input to Wasm.
  const first = bytes[0]
  if (first >= 0x80 && (first < 0xc2 || first > 0xf4)) return false
  const rust = validateRustBuffer(bytes, 'isUtf8')
  if (rust !== null) return rust
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}
function isAscii(input) {
  const bytes = validationBytes(input)
  if (bytes[0] >= 0x80) return false
  const rust = validateRustBuffer(bytes, 'isAscii')
  return rust === null ? bytes.every((byte) => byte < 0x80) : rust
}

// Node's per-encoding methods (lib/internal/buffer.js addBufferPrototypeMethods), which its own code calls: inspect
// reads hexSlice. Each is toString or write for its encoding.
for (const encoding of ['ascii', 'base64', 'base64url', 'latin1', 'hex', 'ucs2', 'utf8']) {
  Object.defineProperty(Buffer.prototype, `${encoding}Slice`, {
    value(start = 0, end = this.length) {
      return this.toString(encoding, start, end)
    },
    writable: true,
    configurable: true,
  })
  Object.defineProperty(Buffer.prototype, `${encoding}Write`, {
    value(string, offset = 0, length = this.length - offset) {
      return this.write(string, offset, length, encoding)
    },
    writable: true,
    configurable: true,
  })
}

// Node's own numeric reads and writes (lib/internal/buffer.js addBufferPrototypeMethods), with its bounds and range
// errors (ERR_OUT_OF_RANGE, ERR_BUFFER_OUT_OF_BOUNDS). Each is a stand-in until one is first called, which puts all of
// Node's on the prototype, so a process that never reads a number from a Buffer doesn't load Node's code for them.
// The string methods addBufferPrototypeMethods also sets stay this file's.
const NUMBER_METHODS = ['readBigInt64BE', 'readBigInt64LE', 'readBigUInt64BE', 'readBigUInt64LE', 'readBigUint64BE', 'readBigUint64LE', 'readDoubleBE', 'readDoubleLE', 'readFloatBE', 'readFloatLE', 'readInt16BE', 'readInt16LE', 'readInt32BE', 'readInt32LE', 'readInt8', 'readIntBE', 'readIntLE', 'readUInt16BE', 'readUInt16LE', 'readUInt32BE', 'readUInt32LE', 'readUInt8', 'readUIntBE', 'readUIntLE', 'readUint16BE', 'readUint16LE', 'readUint32BE', 'readUint32LE', 'readUint8', 'readUintBE', 'readUintLE', 'writeBigInt64BE', 'writeBigInt64LE', 'writeBigUInt64BE', 'writeBigUInt64LE', 'writeBigUint64BE', 'writeBigUint64LE', 'writeDoubleBE', 'writeDoubleLE', 'writeFloatBE', 'writeFloatLE', 'writeInt16BE', 'writeInt16LE', 'writeInt32BE', 'writeInt32LE', 'writeInt8', 'writeIntBE', 'writeIntLE', 'writeUInt16BE', 'writeUInt16LE', 'writeUInt32BE', 'writeUInt32LE', 'writeUInt8', 'writeUIntBE', 'writeUIntLE', 'writeUint16BE', 'writeUint16LE', 'writeUint32BE', 'writeUint32LE', 'writeUint8', 'writeUintBE', 'writeUintLE']
const STRING_METHODS = ['ascii', 'base64', 'base64url', 'latin1', 'hex', 'ucs2', 'utf8'].flatMap((encoding) => [`${encoding}Slice`, `${encoding}Write`])
let nodeNumbers = false
function installNodeNumbers() {
  if (nodeNumbers) return
  nodeNumbers = true
  const ours = STRING_METHODS.map((name) => [name, Object.getOwnPropertyDescriptor(Buffer.prototype, name)])
  nodeRequire('internal/buffer').addBufferPrototypeMethods(Buffer.prototype)
  for (const [name, descriptor] of ours) if (descriptor) Object.defineProperty(Buffer.prototype, name, descriptor)
}
for (const name of NUMBER_METHODS) {
  Object.defineProperty(Buffer.prototype, name, {
    value: { [name](...args) {
      installNodeNumbers()
      return this[name](...args)
    } }[name],
    writable: true,
    configurable: true,
  })
}

// How util.inspect shows a Buffer: Node's own (lib/buffer.js), with the `inspect` a custom inspector is handed.
let INSPECT_MAX_BYTES = 50
const ONLY_ENUMERABLE_KEYS = (object, all) => Reflect.ownKeys(object).filter((key) =>
  !(typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key)) && (all || Object.getOwnPropertyDescriptor(object, key)?.enumerable))
Buffer.prototype[Symbol.for('nodejs.util.inspect.custom')] = function inspect(recurseTimes, ctx, utilInspect) {
  const max = INSPECT_MAX_BYTES
  const actualMax = Math.min(max, this.length)
  const remaining = this.length - max
  let str = this.hexSlice(0, actualMax).replace(/(.{2})/g, '$1 ').trim()
  if (remaining > 0) str += ` ... ${remaining} more byte${remaining > 1 ? 's' : ''}`
  // Inspect special properties as well, if possible.
  if (ctx && typeof utilInspect === 'function') {
    let extras = false
    const obj = { __proto__: null }
    for (const key of ONLY_ENUMERABLE_KEYS(this, ctx.showHidden)) {
      extras = true
      obj[key] = this[key]
    }
    if (extras) {
      if (this.length !== 0) str += ', '
      // '[Object: null prototype] {'.length === 26
      str += utilInspect(obj, { ...ctx, breakLength: Infinity, compact: true }).slice(27, -2)
    }
  }
  let constructorName = 'Buffer'
  try {
    const { constructor } = this
    if (typeof constructor === 'function' && Object.hasOwn(constructor, 'name')) constructorName = constructor.name
  } catch {}
  return `<${constructorName} ${str}>`
}
Buffer.prototype.inspect = Buffer.prototype[Symbol.for('nodejs.util.inspect.custom')]

// Node's argument checks (lib/buffer.js), in front of the methods above: the same conditions, inline, so a call that
// passes costs a few comparisons; one that fails throws Node's own error (internal/errors, loaded then), with Node's
// code and words.
const codes = () => nodeRequire('internal/errors').codes
const validators = () => nodeRequire('internal/validators')
const byteLengthOf = Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength').get
const sharedByteLengthOf = typeof SharedArrayBuffer === 'function' ? Object.getOwnPropertyDescriptor(SharedArrayBuffer.prototype, 'byteLength').get : null
// An ArrayBuffer or SharedArrayBuffer by its brand, as V8's check is: an object with ArrayBuffer's prototype isn't one.
function isAnyArrayBuffer(value) {
  if (value === null || typeof value !== 'object') return false
  for (const get of [byteLengthOf, sharedByteLengthOf]) {
    if (!get) continue
    try {
      get.call(value)
      return true
    } catch {}
  }
  return false
}
const isUint8 = (value) => value instanceof Uint8Array
const MAX_LENGTH = port.kMaxLength
// Node's validateNumber(size, 'size', 0, kMaxLength) and validateInteger(value, name, min, max), throwing only.
function checkSize(size) {
  if (typeof size !== 'number' || !(size >= 0 && size <= MAX_LENGTH)) validators().validateNumber(size, 'size', 0, MAX_LENGTH)
}
function checkOffset(value, name, min = 0, max = MAX_LENGTH) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) validators().validateInteger(value, name, min, max)
}
// The common names by a set lookup; anything else as Buffer.isEncoding answers.
const COMMON_ENCODINGS = new Set(['utf8', 'utf-8', 'hex', 'base64', 'base64url', 'latin1', 'binary', 'ascii', 'ucs2', 'ucs-2', 'utf16le', 'utf-16le'])
const knownEncoding = (encoding) => COMMON_ENCODINGS.has(encoding) || Buffer.isEncoding(encoding)
const FROM_TYPES = ['string', 'Buffer', 'ArrayBuffer', 'Array', 'Array-like Object']

const ourFrom = Buffer.from
Buffer.from = function from(value, encodingOrOffset, length) {
  if (typeof value === 'string') {
    if (encodingOrOffset && encodingOrOffset !== 'utf8' && typeof encodingOrOffset === 'string' && !knownEncoding(encodingOrOffset)) {
      throw new (codes().ERR_UNKNOWN_ENCODING)(encodingOrOffset)
    }
    return ourFrom.call(this, value, encodingOrOffset)
  }
  if (typeof value === 'object' && value !== null) {
    if (isAnyArrayBuffer(value)) {
      let byteOffset = encodingOrOffset === undefined ? 0 : +encodingOrOffset
      if (Number.isNaN(byteOffset)) byteOffset = 0
      const maxLength = value.byteLength - byteOffset
      if (maxLength < 0) throw new (codes().ERR_BUFFER_OUT_OF_BOUNDS)('offset')
      if (length !== undefined) {
        length = +length
        if (length > 0) {
          if (length > maxLength) throw new (codes().ERR_BUFFER_OUT_OF_BOUNDS)('length')
        } else {
          length = 0
        }
      }
      return ourFrom.call(this, value, byteOffset, length)
    }
    const valueOf = value.valueOf && value.valueOf()
    if (valueOf != null && valueOf !== value && (typeof valueOf === 'string' || typeof valueOf === 'object')) {
      return Buffer.from(valueOf, encodingOrOffset, length)
    }
    if (value.length !== undefined || isAnyArrayBuffer(value.buffer)) {
      return typeof value.length !== 'number' ? new FastBuffer() : ourFrom.call(this, value)
    }
    if (value.type === 'Buffer' && Array.isArray(value.data)) return ourFrom.call(this, value.data)
    if (typeof value[Symbol.toPrimitive] === 'function') {
      const primitive = value[Symbol.toPrimitive]('string')
      if (typeof primitive === 'string') return Buffer.from(primitive, encodingOrOffset)
    }
  }
  throw new (codes().ERR_INVALID_ARG_TYPE)('first argument', FROM_TYPES, value)
}

for (const name of ['alloc', 'allocUnsafe', 'allocUnsafeSlow']) {
  const ours = Buffer[name]
  Buffer[name] = { [name](size, fill, encoding) {
    checkSize(size)
    return ours.call(this, size, fill, encoding)
  } }[name]
}

const ourByteLength = Buffer.byteLength
Buffer.byteLength = function byteLength(string, encoding) {
  if (typeof string !== 'string') {
    if (ArrayBuffer.isView(string) || isAnyArrayBuffer(string)) return string.byteLength
    throw new (codes().ERR_INVALID_ARG_TYPE)('string', ['string', 'Buffer', 'ArrayBuffer'], string)
  }
  return ourByteLength.call(this, string, encoding)
}

const ourCompare = Buffer.compare
Buffer.compare = function compare(buf1, buf2) {
  if (!isUint8(buf1)) throw new (codes().ERR_INVALID_ARG_TYPE)('buf1', ['Buffer', 'Uint8Array'], buf1)
  if (!isUint8(buf2)) throw new (codes().ERR_INVALID_ARG_TYPE)('buf2', ['Buffer', 'Uint8Array'], buf2)
  return buf1 === buf2 ? 0 : ourCompare.call(this, buf1, buf2)
}

const ourConcat = Buffer.concat
Buffer.concat = function concat(list, length) {
  if (!Array.isArray(list)) validators().validateArray(list, 'list')
  if (length !== undefined) checkOffset(length, 'length')
  for (let i = 0; i < list.length; i++) {
    if (!isUint8(list[i])) throw new (codes().ERR_INVALID_ARG_TYPE)(`list[${i}]`, ['Buffer', 'Uint8Array'], list[i])
  }
  return ourConcat.call(this, list, length)
}

const ourEquals = Buffer.prototype.equals
Buffer.prototype.equals = function equals(otherBuffer) {
  if (!isUint8(otherBuffer)) throw new (codes().ERR_INVALID_ARG_TYPE)('otherBuffer', ['Buffer', 'Uint8Array'], otherBuffer)
  return this === otherBuffer || ourEquals.call(this, otherBuffer)
}

const ourProtoCompare = Buffer.prototype.compare
Buffer.prototype.compare = function compare(target, targetStart, targetEnd, sourceStart, sourceEnd) {
  if (!isUint8(target)) throw new (codes().ERR_INVALID_ARG_TYPE)('target', ['Buffer', 'Uint8Array'], target)
  if (arguments.length === 1) return ourProtoCompare.call(this, target)
  if (targetStart === undefined) targetStart = 0
  else checkOffset(targetStart, 'targetStart')
  if (targetEnd === undefined) targetEnd = target.length
  else checkOffset(targetEnd, 'targetEnd', 0, target.length)
  if (sourceStart === undefined) sourceStart = 0
  else checkOffset(sourceStart, 'sourceStart')
  if (sourceEnd === undefined) sourceEnd = this.length
  else checkOffset(sourceEnd, 'sourceEnd', 0, this.length)
  if (sourceStart >= sourceEnd) return targetStart >= targetEnd ? 0 : -1
  if (targetStart >= targetEnd) return 1
  return ourProtoCompare.call(this, target, targetStart, targetEnd, sourceStart, sourceEnd)
}

const ourCopy = Buffer.prototype.copy
Buffer.prototype.copy = function copy(target, targetStart, sourceStart, sourceEnd) {
  if (!ArrayBuffer.isView(target)) throw new (codes().ERR_INVALID_ARG_TYPE)('target', ['Buffer', 'Uint8Array'], target)
  return ourCopy.call(this, target, targetStart, sourceStart, sourceEnd)
}

const ourToString = Buffer.prototype.toString
Buffer.prototype.toString = function toString(encoding, start, end) {
  if (encoding !== undefined && encoding !== 'utf8' && !knownEncoding(encoding)) throw new (codes().ERR_UNKNOWN_ENCODING)(encoding)
  return ourToString.call(this, encoding, start, end)
}

const ourWrite = Buffer.prototype.write
Buffer.prototype.write = function write(string, offset, length, encoding) {
  if (typeof string !== 'string') throw new (codes().ERR_INVALID_ARG_TYPE)('argument', 'string', string)
  if (offset !== undefined && !(length === undefined && typeof offset === 'string')) {
    checkOffset(offset, 'offset', 0, this.length)
    if (length !== undefined && typeof length !== 'string') checkOffset(length, 'length', 0, this.length)
    else if (typeof length === 'string') encoding = length
  } else if (typeof offset === 'string') {
    encoding = offset
  }
  if (encoding && encoding !== 'utf8' && !knownEncoding(encoding)) throw new (codes().ERR_UNKNOWN_ENCODING)(encoding)
  return ourWrite.call(this, string, offset, length, encoding)
}

for (const name of ['indexOf', 'lastIndexOf', 'includes']) {
  const ours = Buffer.prototype[name]
  Buffer.prototype[name] = { [name](value, byteOffset, encoding) {
    if (typeof value !== 'number' && typeof value !== 'string' && !isUint8(value)) {
      throw new (codes().ERR_INVALID_ARG_TYPE)('value', ['number', 'string', 'Buffer', 'Uint8Array'], value)
    }
    if (typeof value === 'string') {
      const named = typeof byteOffset === 'string' ? byteOffset : encoding
      if (named !== undefined && !knownEncoding(named)) throw new (codes().ERR_UNKNOWN_ENCODING)(named)
    }
    return byteOffset === undefined ? ours.call(this, value) : encoding === undefined ? ours.call(this, value, byteOffset) : ours.call(this, value, byteOffset, encoding)
  } }[name]
}

const ourConcatChecked = Buffer.concat
Buffer.concat = function concat(list, length) {
  // An empty list is an empty Buffer, whatever length says.
  if (Array.isArray(list) && list.length === 0) {
    if (length !== undefined) checkOffset(length, 'length')
    return new FastBuffer()
  }
  return ourConcatChecked.call(this, list, length)
}

// Where a search starts, as Node's native IndexOfOffset answers it: counted from the end if negative; past the end,
// the end for an empty needle, nothing for indexOf, everything for lastIndexOf. -1 is no match.
function searchStart(length, offset, needleLength, forward) {
  if (offset < 0) {
    if (offset + length >= 0) return length + offset
    return forward || needleLength === 0 ? 0 : -1
  }
  if (offset + needleLength <= length) return offset
  if (needleLength === 0) return length
  return forward ? -1 : length - 1
}
// The byteOffset argument as Node reads it (bidirectionalIndexOf): a string is the encoding, clamped to 32 bits,
// NaN the whole buffer.
function searchOffset(byteOffset, length, forward) {
  let offset = typeof byteOffset === 'string' ? undefined : byteOffset
  if (offset > 0x7fffffff) offset = 0x7fffffff
  else if (offset < -0x80000000) offset = -0x80000000
  offset = +offset
  return Number.isNaN(offset) ? (forward ? 0 : length) : Math.trunc(offset)
}
const isUCS2 = (encoding) => typeof encoding === 'string' && /^(ucs-?2|utf-?16le)$/i.test(encoding)
// UTF-16 searches go by 16-bit units, as Node's native one does, and never read past the end.
function ucs2Search(haystack, needle, start, forward) {
  const units = haystack.length >>> 1
  const width = needle.length >>> 1
  if (haystack.length < 2 || width < 1) return -1
  const matches = (unit) => {
    for (let k = 0; k < width * 2; k++) if (haystack[unit * 2 + k] !== needle[k]) return false
    return true
  }
  let unit = Math.floor(start / 2)
  if (forward) {
    for (; unit + width <= units; unit++) if (matches(unit)) return unit * 2
  } else {
    for (unit = Math.min(unit, units - width); unit >= 0; unit--) if (matches(unit)) return unit * 2
  }
  return -1
}
for (const [name, forward] of [['indexOf', true], ['lastIndexOf', false], ['includes', true]]) {
  const ours = Buffer.prototype[name]
  // A function, not a method, as Node's are: `new buf.indexOf()` gets as far as the check of `this`.
  Buffer.prototype[name] = { [name]: function (value, byteOffset, encoding) {
    if (!ArrayBuffer.isView(this)) throw new (codes().ERR_INVALID_ARG_TYPE)('buffer', ['Buffer', 'TypedArray', 'DataView'], this)
    const named = typeof byteOffset === 'string' ? byteOffset : encoding
    if ((typeof value === 'string' || isUint8(value)) && (value.length === 0 || isUCS2(named))) {
      const needle = typeof value === 'string' ? Buffer.from(value, named) : value
      const start = searchStart(this.length, searchOffset(byteOffset, this.length, forward), needle.length, forward)
      const at = start === -1 ? -1 : needle.length === 0 ? start : ucs2Search(this, needle, start, forward)
      return name === 'includes' ? at !== -1 : at
    }
    return byteOffset === undefined ? ours.call(this, value) : encoding === undefined ? ours.call(this, value, byteOffset) : ours.call(this, value, byteOffset, encoding)
  } }[name]
}

// Node's SlowBuffer (lib/buffer.js): allocUnsafeSlow with Node's size check, a function with Uint8Array's prototype.
function SlowBuffer(size) {
  checkSize(size)
  return Buffer.allocUnsafeSlow(size)
}
Object.setPrototypeOf(SlowBuffer.prototype, Uint8Array.prototype)
Object.setPrototypeOf(SlowBuffer, Uint8Array)

// Node's bounds on the per-encoding writes (lib/internal/buffer.js, and its native ones): ERR_BUFFER_OUT_OF_BOUNDS.
for (const encoding of ['ascii', 'base64', 'base64url', 'latin1', 'hex', 'ucs2', 'utf8']) {
  const name = `${encoding}Write`
  const ours = Buffer.prototype[name]
  Object.defineProperty(Buffer.prototype, name, {
    value: { [name](string, offset = 0, length = this.byteLength - offset) {
      if (offset < 0 || offset > this.byteLength) throw new (codes().ERR_BUFFER_OUT_OF_BOUNDS)('offset')
      if (length < 0 || length > this.byteLength - offset) throw new (codes().ERR_BUFFER_OUT_OF_BOUNDS)('length')
      return ours.call(this, string, offset, length)
    } }[name],
    writable: true,
    configurable: true,
  })
}

// Node 19.8's Buffer.copyBytesFrom (lib/buffer.js): a copy of a typed array's bytes, from its offset'th element.
Buffer.copyBytesFrom = function copyBytesFrom(view, offset, length) {
  if (!ArrayBuffer.isView(view) || view instanceof DataView) throw new (codes().ERR_INVALID_ARG_TYPE)('view', ['TypedArray'], view)
  const viewLength = view.length
  if (viewLength === 0) return Buffer.alloc(0)
  if (offset !== undefined || length !== undefined) {
    if (offset !== undefined) {
      checkOffset(offset, 'offset', 0, Number.MAX_SAFE_INTEGER)
      if (offset >= viewLength) return Buffer.alloc(0)
    } else {
      offset = 0
    }
    let end
    if (length !== undefined) {
      checkOffset(length, 'length', 0, Number.MAX_SAFE_INTEGER)
      end = offset + length
    } else {
      end = viewLength
    }
    view = view.slice(offset, end)
  }
  return ourFrom.call(Buffer, new Uint8Array(view.buffer, view.byteOffset, view.byteLength))
}

// Node's Buffer function (lib/buffer.js): Buffer(number) allocates, anything else is Buffer.from; the first such call
// from outside node_modules warns DEP0005 once, as Node's does. It has the port's prototype and statics.
const BUFFER_WARNING = 'Buffer() is deprecated due to security and usability issues. Please use the Buffer.alloc(), ' +
  'Buffer.allocUnsafe(), or Buffer.from() methods instead.'
let bufferWarned = false
let nodeModulesChecks = 0
function showFlaggedDeprecation() {
  if (bufferWarned || ++nodeModulesChecks > 10000) return
  // Inside node_modules if a caller in the top 100 frames is.
  if (captureCallSites(NodeBuffer, 100).some((site) => /[\\/]node_modules[\\/]/.test(site.getFileName?.() ?? ''))) return
  bufferWarned = true
  globalThis.process?.emitWarning?.(BUFFER_WARNING, 'DeprecationWarning', 'DEP0005')
}
const PortBuffer = Buffer
function NodeBuffer(arg, encodingOrOffset, length) {
  showFlaggedDeprecation()
  if (typeof arg === 'number') {
    if (typeof encodingOrOffset === 'string') throw new (codes().ERR_INVALID_ARG_TYPE)('string', 'string', arg)
    return PortBuffer.alloc(arg)
  }
  return PortBuffer.from(arg, encodingOrOffset, length)
}
for (const key of Reflect.ownKeys(PortBuffer)) {
  if (!['length', 'name', 'prototype', 'arguments', 'caller'].includes(key)) {
    Object.defineProperty(NodeBuffer, key, Object.getOwnPropertyDescriptor(PortBuffer, key))
  }
}
Object.setPrototypeOf(NodeBuffer, Object.getPrototypeOf(PortBuffer))
Object.defineProperty(NodeBuffer, 'name', { value: 'Buffer' })
NodeBuffer.prototype = PortBuffer.prototype
Object.defineProperty(PortBuffer.prototype, 'constructor', { value: NodeBuffer, writable: true, configurable: true })
Buffer = NodeBuffer

// What `require('buffer')` gives; `constants` is Node's (webpack reads MAX_LENGTH). INSPECT_MAX_BYTES is checked
// when set, as Node's is.
export const bufferModule = { ...port, Buffer, SlowBuffer, isUtf8, isAscii, Blob, File, atob, btoa, kStringMaxLength: 2 ** 29 - 24,
  constants: { MAX_LENGTH: port.kMaxLength, MAX_STRING_LENGTH: 2 ** 29 - 24 } }
registerBuiltin('buffer', () => bufferModule)
Object.defineProperty(bufferModule, 'INSPECT_MAX_BYTES', {
  configurable: true,
  enumerable: true,
  get: () => INSPECT_MAX_BYTES,
  set(value) {
    if (typeof value !== 'number') throw invalidArgType('INSPECT_MAX_BYTES', 'of type number', value)
    if (!(value >= 0)) throw outOfRange('INSPECT_MAX_BYTES', '>= 0', value)
    INSPECT_MAX_BYTES = value
  },
})
