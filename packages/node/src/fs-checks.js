// Node's argument checks for fs (lib/fs.js and lib/internal/fs/utils.js), applied to the runtime's fs as Node applies
// them: before the call does anything, so a bad argument throws there and then, in a callback form too; only what the
// operation itself finds (ENOENT) goes to the callback. Each check is a typeof or two when the argument is good; a bad
// one throws Node's own error (internal/errors and validators, loaded then), with Node's code and words.
import { Buffer } from './buffer.js'
import { nodeRequire } from './node-registry.js'

const codes = () => nodeRequire('internal/errors').codes
const validators = () => nodeRequire('internal/validators')
const MAX_USER_ID = 2 ** 32 - 1
const FLAGS = new Set(['r', 'rs', 'sr', 'r+', 'rs+', 'sr+', 'w', 'wx', 'xw', 'w+', 'wx+', 'xw+', 'a', 'ax', 'xa', 'as', 'sa',
  'a+', 'ax+', 'xa+', 'as+', 'sa+'])

// A path as a string: a string, a Buffer or Uint8Array (UTF-8), or a file: URL, none with a null byte (getValidatedPath).
export function checkPath(path, name = 'path') {
  let text
  if (typeof path === 'string') text = path
  else if (path instanceof Uint8Array) text = new TextDecoder().decode(path)
  else if (path instanceof URL) text = nodeRequire('internal/url').fileURLToPath(path)
  else throw new (codes().ERR_INVALID_ARG_TYPE)(name, ['string', 'Buffer', 'URL'], path)
  if (text.includes('\u0000')) {
    throw new (codes().ERR_INVALID_ARG_VALUE)(name, path, 'must be a string, Uint8Array, or URL without null bytes')
  }
  return text
}

// A file descriptor: an int32 from 0 (getValidatedFd).
export function checkFd(fd, name = 'fd') {
  if (!(Number.isInteger(fd) && fd >= 0 && fd <= 0x7fffffff)) validators().validateInt32(fd, name, 0)
  return fd
}

// A callback (makeCallback).
export function checkCallback(callback) {
  if (typeof callback !== 'function') throw new (codes().ERR_INVALID_ARG_TYPE)('cb', 'function', callback)
  return callback
}

// options.encoding, or options itself as an encoding name (assertEncoding).
export function checkEncoding(options) {
  const encoding = typeof options === 'string' ? options : options?.encoding
  if (encoding == null || encoding === 'buffer' || Buffer.isEncoding(encoding)) return encoding ?? null
  throw new (codes().ERR_INVALID_ARG_VALUE)('encoding', encoding, 'is invalid encoding')
}

// Options as getOptions takes them: nothing (or the callback in their place), an encoding name, or an object.
function checkOptions(options) {
  if (options == null || typeof options === 'function') return
  if (typeof options !== 'string' && typeof options !== 'object') {
    throw new (codes().ERR_INVALID_ARG_TYPE)('options', ['string', 'Object'], options)
  }
  checkEncoding(options)
}

// A file mode: a uint32 or an octal string (parseFileMode).
function checkMode(mode, name = 'mode') {
  if (mode == null || typeof mode === 'function') return
  if (typeof mode === 'string' ? /^[0-7]+$/.test(mode) : Number.isInteger(mode) && mode >= 0 && mode <= MAX_USER_ID) return
  validators().parseFileMode(mode, name)
}

// Open flags: a number, nothing, or one of Node's names (stringToFlags).
function checkFlags(flags, name = 'flags') {
  if (flags == null || typeof flags === 'number' || typeof flags === 'function' || FLAGS.has(flags)) return
  throw new (codes().ERR_INVALID_ARG_VALUE)(name, flags)
}

// A uid or gid, -1 meaning unchanged.
function checkId(id, name) {
  if (!(Number.isInteger(id) && id >= -1 && id <= MAX_USER_ID)) validators().validateInteger(id, name, -1, MAX_USER_ID)
}

// A time as toUnixTimestamp takes it: seconds (a number, or a string of one) or a Date.
function checkTime(time, name = 'time') {
  if (typeof time === 'number' || time instanceof Date || (typeof time === 'string' && +time == time)) return
  throw new (codes().ERR_INVALID_ARG_TYPE)(name, ['Date', 'Time in seconds'], time)
}

// A length to truncate to, when given.
function checkLength(length) {
  if (length === undefined || typeof length === 'function') return
  if (!Number.isSafeInteger(length)) validators().validateInteger(length, 'len')
}

// write(fd, buffer, offset?, length?, position?) or write(fd, string, position?, encoding?), or with an options object
// for a buffer's offset, length and position (validateOffsetLengthWrite).
function checkWrite(fd, data, offsetOrOptions, length) {
  if (!ArrayBuffer.isView(data)) {
    if (typeof data !== 'string') throw new (codes().ERR_INVALID_ARG_TYPE)('buffer', ['string', 'Buffer', 'TypedArray', 'DataView'], data)
    return
  }
  const options = offsetOrOptions !== null && typeof offsetOrOptions === 'object' ? offsetOrOptions : null
  const offset = (options ? options.offset : offsetOrOptions) ?? 0
  if (typeof offset === 'function') return
  if (!(Number.isInteger(offset) && offset >= 0)) validators().validateInteger(offset, 'offset', 0)
  const size = data.byteLength
  const given = (options ? options.length : length) ?? size - offset
  if (typeof given === 'function') return
  if (offset > size) throw new (codes().ERR_OUT_OF_RANGE)('offset', `<= ${size}`, offset)
  if (given > size - offset) throw new (codes().ERR_OUT_OF_RANGE)('length', `<= ${size - offset}`, given)
  if (given < 0) throw new (codes().ERR_OUT_OF_RANGE)('length', '>= 0', given)
  validators().validateInt32(given, 'length', 0)
}

// read(fd, buffer, offset?, length?, position?), or with an options object (validateOffsetLengthRead).
function checkRead(fd, buffer, offsetOrOptions, length) {
  if (buffer === undefined || typeof buffer === 'function' || (buffer !== null && typeof buffer === 'object' && !ArrayBuffer.isView(buffer))) return
  if (!ArrayBuffer.isView(buffer)) throw new (codes().ERR_INVALID_ARG_TYPE)('buffer', ['Buffer', 'TypedArray', 'DataView'], buffer)
  const options = offsetOrOptions !== null && typeof offsetOrOptions === 'object' ? offsetOrOptions : null
  const offset = (options ? options.offset : offsetOrOptions) ?? 0
  if (typeof offset === 'function') return
  if (!(Number.isInteger(offset) && offset >= 0)) validators().validateInteger(offset, 'offset', 0)
  const given = (options ? options.length : length) ?? buffer.byteLength - offset
  if (typeof given === 'function') return
  if (given < 0) throw new (codes().ERR_OUT_OF_RANGE)('length', '>= 0', given)
  if (offset + given > buffer.byteLength) throw new (codes().ERR_OUT_OF_RANGE)('length', `<= ${buffer.byteLength - offset}`, given)
}

// The checks by function, by argument position, as lib/fs.js makes them. A callback form also checks that its last
// argument is a function (`cb: true`); close's may be left out. Options in a callback's place are skipped by each check.
const path = (name) => (value) => checkPath(value, name)
const fd = (value) => checkFd(value)
const mode = (name) => (value) => checkMode(value, name)
const id = (name) => (value) => checkId(value, name)
const time = (name) => (value) => checkTime(value, name)
const PATH = path('path')
const CHECKS = {
  access: [PATH],
  exists: [],
  readFile: [PATH, checkOptions],
  open: [PATH, checkFlags, mode('mode')],
  read: [fd],
  write: [fd],
  rename: [path('oldPath'), path('newPath')],
  // truncate(fd) still works, deprecated: Node hands it to ftruncate.
  truncate: [(value) => (typeof value === 'number' ? checkFd(value) : checkPath(value)), checkLength],
  ftruncate: [fd, checkLength],
  rmdir: [PATH],
  rm: [PATH],
  fdatasync: [fd],
  fsync: [fd],
  mkdir: [PATH, (options) => (typeof options === 'object' && options !== null ? checkMode(options.mode, 'options.mode') : checkMode(options))],
  readdir: [PATH, checkOptions],
  fstat: [fd],
  lstat: [PATH],
  stat: [PATH],
  statfs: [PATH],
  readlink: [PATH, checkOptions],
  symlink: [path('target'), PATH],
  link: [path('existingPath'), path('newPath')],
  unlink: [PATH],
  fchmod: [fd, mode('mode')],
  lchmod: [PATH, mode('mode')],
  chmod: [PATH, mode('mode')],
  lchown: [PATH, id('uid'), id('gid')],
  fchown: [fd, id('uid'), id('gid')],
  chown: [PATH, id('uid'), id('gid')],
  utimes: [PATH, time('time'), time('time')],
  futimes: [fd, time('atime'), time('mtime')],
  lutimes: [PATH, time('time'), time('time')],
  writeFile: [PATH, null, checkOptions],
  appendFile: [PATH, null, checkOptions],
  realpath: [PATH, checkOptions],
  mkdtemp: [path('prefix'), checkOptions],
  copyFile: [path('src'), path('dest')],
  cp: [path('src'), path('dest')],
  close: [fd],
}
// Read and write take their buffer, offset and length together.
const TOGETHER = { read: checkRead, readSync: checkRead, write: checkWrite, writeSync: checkWrite }
// Callback forms whose callback may be left out.
const CALLBACK_OPTIONAL = new Set(['close'])

// Wraps the functions of `fs` that Node checks; each keeps its name.
export function withNodeChecks(fs) {
  for (const [name, checks] of Object.entries(CHECKS)) {
    // The callback form and the Sync one.
    for (const [form, callback] of [[name, true], [`${name}Sync`, false]]) {
      const original = fs[form]
      if (typeof original !== 'function') continue
      const together = TOGETHER[form]
      const lastIsCallback = callback && !CALLBACK_OPTIONAL.has(name)
      // No array or closure per call: the module loader makes thousands of these calls as a project starts.
      fs[form] = { [form]() {
        if (lastIsCallback) checkCallback(arguments[arguments.length - 1])
        for (let at = 0; at < checks.length; at++) if (checks[at]) checks[at](arguments[at])
        if (together) together(arguments[0], arguments[1], arguments[2], arguments[3])
        return original.apply(this, arguments)
      } }[form]
      // What the original carries comes along: realpathSync.native, realpath.native.
      for (const key of Reflect.ownKeys(original)) {
        if (!['length', 'name', 'prototype', 'arguments', 'caller'].includes(key)) {
          Object.defineProperty(fs[form], key, Object.getOwnPropertyDescriptor(original, key))
        }
      }
    }
  }
  return fs
}
