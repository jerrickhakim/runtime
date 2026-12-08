// node:string_decoder as Node 22 has it: a write that ends inside a character keeps its bytes for the next. UTF-8
// decodes by WHATWG's rules (the browser's TextDecoder), as Node's native decoder does, once whole: a cut-off
// sequence at the end is one U+FFFD. The bytes it keeps are `lastChar`, with `lastNeed` and `lastTotal` (undocumented, but
// Node's tests read them). UTF-16LE keeps an odd byte and a high surrogate; base64 keeps what isn't a whole 3 bytes.
import { Buffer } from './buffer.js'
import { invalidArgType, invalidThis, unknownEncoding } from './node-errors.js'

const STATE = Symbol('StringDecoder state')
const ENCODINGS = {
  utf8: 'utf8', 'utf-8': 'utf8', ucs2: 'utf16le', 'ucs-2': 'utf16le', utf16le: 'utf16le', 'utf-16le': 'utf16le',
  latin1: 'latin1', binary: 'latin1', base64: 'base64', base64url: 'base64url', hex: 'hex', ascii: 'ascii',
}
const utf8 = new TextDecoder('utf-8')

function normalize(encoding) {
  if (encoding === undefined || encoding === null || encoding === '') return 'utf8'
  const known = ENCODINGS[String(encoding).toLowerCase()]
  if (!known || typeof encoding !== 'string') throw unknownEncoding(encoding)
  return known
}

// A function, as Node's is: `StringDecoder.call(object)` makes one of an object too.
export function StringDecoder(encoding) {
  this.encoding = normalize(encoding)
  this[STATE] = { pending: new Uint8Array(0), need: 0, total: 0 }
}

function state(decoder) {
  const own = decoder?.[STATE]
  if (!own) throw invalidThis('StringDecoder')
  return own
}

function bytesOf(buf) {
  if (!ArrayBuffer.isView(buf)) throw invalidArgType('buf', 'an instance of Buffer, TypedArray, or DataView', buf)
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
}

function joined(pending, bytes) {
  if (pending.length === 0) return bytes
  const all = new Uint8Array(pending.length + bytes.length)
  all.set(pending)
  all.set(bytes, pending.length)
  return all
}

// Where a cut-off UTF-8 sequence at the end starts, and how long it is in all; null if the bytes end on a boundary.
// A lead byte's length is its bit pattern's (110xxxxx 2, 1110xxxx 3, 11110xxx 4), as Node's decoder has it: it
// waits on F6 9B, where WHATWG's rules would replace them now. What's complete decodes by WHATWG's.
function utf8Tail(bytes) {
  for (let back = 1; back <= Math.min(3, bytes.length); back++) {
    const lead = bytes[bytes.length - back]
    if (lead >> 6 === 2) continue
    const total = lead >> 5 === 6 ? 2 : lead >> 4 === 14 ? 3 : lead >> 3 === 30 ? 4 : 0
    return total > back ? { start: bytes.length - back, total } : null
  }
  return null
}

const text = (bytes, encoding) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString(encoding)

function decode(decoder, buf) {
  if (typeof buf === 'string') return buf
  const own = state(decoder)
  const bytes = joined(own.pending, bytesOf(buf))
  let keep = 0
  if (decoder.encoding === 'utf8') {
    const tail = utf8Tail(bytes)
    keep = tail ? bytes.length - tail.start : 0
    own.total = tail ? tail.total : 0
  } else if (decoder.encoding === 'utf16le') {
    keep = bytes.length % 2
    const last = bytes.length - keep - 2
    // A high surrogate waits for its low one, as Node's decoder has it: not when a write of its own ends on it and
    // an odd byte ('3DD84D' answers '\ud83d'), but when it was already waiting ('3DD8', then '4D', answers '').
    if (last >= 0 && (bytes[last + 1] & 0xfc) === 0xd8 && (keep === 0 || own.pending.length > 0)) keep += 2
    own.total = keep ? 4 : 0
  } else if (decoder.encoding === 'base64' || decoder.encoding === 'base64url') {
    keep = bytes.length % 3
    own.total = keep ? 3 : 0
  }
  own.pending = bytes.slice(bytes.length - keep)
  own.need = own.total - keep
  const whole = bytes.subarray(0, bytes.length - keep)
  if (whole.length === 0) return ''
  return decoder.encoding === 'utf8' ? utf8.decode(whole) : text(whole, decoder.encoding)
}

function flush(decoder) {
  const own = state(decoder)
  const { pending } = own
  own.pending = new Uint8Array(0)
  own.need = own.total = 0
  if (pending.length === 0) return ''
  // What it held, decoded as it ends: one U+FFFD for a cut-off character, one each for bytes no character starts.
  if (decoder.encoding === 'utf8') return utf8.decode(pending)
  // An odd byte at the end of UTF-16 has no character; a lone high surrogate is itself.
  if (decoder.encoding === 'utf16le') return text(pending.subarray(0, pending.length - (pending.length % 2)), 'utf16le')
  return text(pending, decoder.encoding)
}

Object.defineProperties(StringDecoder.prototype, {
  write: { value: function write(buf) { return decode(this, buf) }, writable: true, configurable: true },
  end: {
    value: function end(buf) {
      return (buf === undefined ? '' : decode(this, buf)) + flush(this)
    },
    writable: true,
    configurable: true,
  },
  // Decodes from `offset` on, as write does.
  text: { value: function text(buf, offset) { return decode(this, bytesOf(buf).subarray(offset)) }, writable: true, configurable: true },
  lastChar: {
    get() {
      const own = state(this)
      const last = Buffer.alloc(4)
      last.set(own.pending.subarray(0, 4))
      return last
    },
    configurable: true,
  },
  lastNeed: { get() { return state(this).need }, configurable: true },
  lastTotal: { get() { return state(this).total }, configurable: true },
})
