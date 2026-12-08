import { checkEncoding, checkPath, withNodeChecks } from './fs-checks.js'
import { answerValue } from './answers.js'
import { callable } from './callable.js'
import { Buffer } from './buffer.js'
import { FS_CONSTANTS } from './builtins.js'
import { createStreams } from './fs-streams.js'
import { createWrites } from './fs-write.js'

// Node's fs for the runtime that runs in a site's worker. Every call goes through the
// transport: `send(op, path)` answers `{ status, body }` synchronously, `sendAsync` the same as a
// promise. Paths are the runtime's: `/` is the site root.

// Child runtimes share a transport and must observe each other's writes.
const revisions = new WeakMap()

const S_IFMT = 0o170000
const S_IFREG = 0o100000
const S_IFDIR = 0o040000
const S_IFLNK = 0o120000

// errno numbers are Darwin's, as Node reports them on macOS and iOS.
const ERRORS = {
  ENOENT: [-2, 'no such file or directory'],
  ENOTDIR: [-20, 'not a directory'],
  EISDIR: [-21, 'illegal operation on a directory'],
  EACCES: [-13, 'permission denied'],
  EPERM: [-1, 'operation not permitted'],
  ELOOP: [-62, 'too many symbolic links encountered'],
  EINVAL: [-22, 'invalid argument'],
  ENAMETOOLONG: [-63, 'name too long'],
  EIO: [-5, 'i/o error'],
  EEXIST: [-17, 'file already exists'],
  ENOTEMPTY: [-66, 'directory not empty'],
  EBADF: [-9, 'bad file descriptor'],
  EFBIG: [-27, 'file too large'],
}

// Node's Stats. The routes give mode, size and mtimeMs; the rest is what a file on one volume has: no owner, one
// link, access and change times as its modification, and an inode the path decides, so code that tells files
// apart by dev and ino (Rust's, through WASI) sees different files as different.
export class Stats {
  constructor({ mode, size, mtimeMs }, path = '') {
    this.dev = 1
    this.ino = inodeOf(path)
    this.mode = mode
    this.nlink = 1
    this.uid = 0
    this.gid = 0
    this.rdev = 0
    this.size = size
    this.blksize = 4096
    this.blocks = Math.ceil(size / 512)
    this.atimeMs = mtimeMs
    this.mtimeMs = mtimeMs
    this.ctimeMs = mtimeMs
    this.birthtimeMs = mtimeMs
  }
  isFile() { return (Number(this.mode) & S_IFMT) === S_IFREG }
  isDirectory() { return (Number(this.mode) & S_IFMT) === S_IFDIR }
  isSymbolicLink() { return (Number(this.mode) & S_IFMT) === S_IFLNK }
  isBlockDevice() { return (Number(this.mode) & S_IFMT) === 0o060000 }
  isCharacterDevice() { return (Number(this.mode) & S_IFMT) === 0o020000 }
  isFIFO() { return (Number(this.mode) & S_IFMT) === 0o010000 }
  isSocket() { return (Number(this.mode) & S_IFMT) === 0o140000 }
}

// The dates as Node 22 has them: getters on the prototype, made from the *Ms field when first read (most stats are
// only asked isFile or mtimeMs), and a plain property once set.
for (const time of ['atime', 'mtime', 'ctime', 'birthtime']) {
  Object.defineProperty(Stats.prototype, time, {
    configurable: true,
    enumerable: false,
    get() {
      const date = new Date(Math.round(Number(this[`${time}Ms`])))
      Object.defineProperty(this, time, { value: date, writable: true, configurable: true, enumerable: true })
      return date
    },
    set(value) {
      Object.defineProperty(this, time, { value, writable: true, configurable: true, enumerable: true })
    },
  })
}

// `stat(path, { bigint: true })`: the same fields as BigInts, and the times in nanoseconds too, as Node's BigIntStats.
export function bigintStats(stats) {
  const big = Object.create(Stats.prototype)
  for (const key of ['dev', 'ino', 'mode', 'nlink', 'uid', 'gid', 'rdev', 'size', 'blksize', 'blocks']) big[key] = BigInt(stats[key])
  for (const time of ['atime', 'mtime', 'ctime', 'birthtime']) {
    const ms = stats[`${time}Ms`]
    big[`${time}Ms`] = BigInt(Math.floor(ms))
    // In BigInt: milliseconds × 10⁶ is past what a double holds exactly.
    big[`${time}Ns`] = BigInt(Math.floor(ms)) * 1000000n + BigInt(Math.round((ms - Math.floor(ms)) * 1e6))
    big[time] = stats[time]
  }
  return big
}

// A stable inode for a path: FNV-1a over its characters, kept above 1 (0 reads as "no inode").
function inodeOf(path) {
  let hash = 0x811c9dc5
  for (let index = 0; index < path.length; index++) hash = Math.imul(hash ^ path.charCodeAt(index), 0x01000193)
  return (hash >>> 0) + 2
}

export class Dirent {
  #type
  constructor(name, type, parentPath) {
    this.name = name
    this.parentPath = parentPath
    this.#type = type
  }
  isFile() { return this.#type === 'file' }
  isDirectory() { return this.#type === 'directory' }
  isSymbolicLink() { return this.#type === 'symlink' }
  isBlockDevice() { return this.#type === 'block' }
  isCharacterDevice() { return this.#type === 'character' }
  isFIFO() { return this.#type === 'fifo' }
  isSocket() { return this.#type === 'socket' }
}

// Each call: the route it takes, the syscall Node names in its errors, and how the answer becomes its result.
// `resolvedInErrors` names the absolute path in errors instead of the one given.
const CALLS = {
  stat: { op: 'stat', syscall: 'stat', result: (response) => new Stats(json(response)) },
  lstat: { op: 'lstat', syscall: 'lstat', result: (response) => new Stats(json(response)) },
  access: { op: 'stat', syscall: 'access', result: () => undefined },
  readdir: {
    op: 'readdir',
    syscall: 'scandir',
    result: (response, path, options) => {
      const entries = json(response)
      return options?.withFileTypes
        ? entries.map((entry) => new Dirent(entry.name, entry.type, path))
        : entries.map((entry) => entry.name)
    },
  },
  readFile: { op: 'read', syscall: 'open', result: (response, path, options) => decode(response.body, encodingOf(options)) },
  // Node's JS realpath walks the path with lstat; `.native` and `fs.promises` call realpath(3).
  realpath: { op: 'realpath', syscall: 'lstat', resolvedInErrors: true, result: (response) => json(response).path },
  realpathNative: { op: 'realpath', syscall: 'realpath', result: (response) => json(response).path },
  readlink: { op: 'readlink', syscall: 'readlink', result: (response) => json(response).path },
}

export function createFS({ send, sendAsync, changes = async () => [], cwd = () => '/', hold }) {
  function sync(name) {
    const call = CALLS[name]
    return (path, options) => {
      const given = toPath(path)
      if (name === 'readFile') encodingOf(options)
      const target = resolve(cwd(), given)
      return finish(call, call.resolvedInErrors ? target : given, send(call.op, target), options)
    }
  }

  function promised(name) {
    const call = CALLS[name]
    return async (path, options) => {
      const given = toPath(path)
      if (name === 'readFile') encodingOf(options)
      const target = resolve(cwd(), given)
      return finish(call, call.resolvedInErrors ? target : given, await sendAsync(call.op, target), options)
    }
  }

  function callback(name) {
    const run = promised(name)
    return (path, options, done) => {
      if (typeof options === 'function') [options, done] = [undefined, options]
      run(path, options).then((result) => done(null, result), (error) => done(error))
    }
  }

  // Node answers undefined for a missing entry when asked not to throw. Then no error is made for it: require
  // looks for files this way thousands of times, and an Error's stack costs more than the lookup.
  function statWith(name) {
    const call = CALLS[name]
    return (path, options) => {
      const given = toPath(path)
      const target = resolve(cwd(), given)
      const response = send(call.op, target)
      if (options?.throwIfNoEntry === false && isMissing(response)) return undefined
      const stats = finish(call, given, response, options)
      stats.ino = inodeOf(target)
      return options?.bigint ? bigintStats(stats) : stats
    }
  }

  // Free space as statfs reports it, for code that checks before it writes (Next's image cache). The phone's
  // isn't asked: the path must exist, and the volume reads as 64 GB free in 4 KB blocks.
  function statfsSync(path, options) {
    sync('stat')(path)
    const blocks = 16 * 1024 * 1024
    const value = (number) => (options?.bigint ? BigInt(number) : number)
    return { type: value(0x1a), bsize: value(4096), blocks: value(blocks * 2), bfree: value(blocks), bavail: value(blocks),
      files: value(blocks), ffree: value(blocks) }
  }

  const realpathSync = sync('realpath')
  realpathSync.native = sync('realpathNative')
  const realpath = callback('realpath')
  realpath.native = callback('realpathNative')

  const fs = {
    statSync: statWith('stat'),
    lstatSync: statWith('lstat'),
    accessSync: sync('access'),
    readdirSync: sync('readdir'),
    readFileSync: sync('readFile'),
    readlinkSync: sync('readlink'),
    readlink: callback('readlink'),
    realpathSync,
    statfsSync,
    statfs(path, options, done) {
      if (typeof options === 'function') [options, done] = [undefined, options]
      queueMicrotask(() => {
        try {
          done(null, statfsSync(path, options))
        } catch (error) {
          done(error)
        }
      })
    },
    existsSync(path) {
      try {
        return send('stat', resolve(cwd(), toPath(path))).status === 200
      } catch {
        return false
      }
    },
    stat: callback('stat'),
    lstat: callback('lstat'),
    access: callback('access'),
    readdir: callback('readdir'),
    readFile: callback('readFile'),
    realpath,
    promises: {
      stat: promised('stat'),
      lstat: promised('lstat'),
      access: promised('access'),
      readdir: promised('readdir'),
      readFile: promised('readFile'),
      readlink: promised('readlink'),
      realpath: promised('realpathNative'),
      statfs: async (path, options) => statfsSync(path, options),
    },
    // Deprecated in Node, and its callback takes no error.
    exists(path, done) {
      promised('stat')(path).then(() => done(true), () => done(false))
    },
    // Callable without `new`, as Node's function-style Stats is.
    Stats: callable(Stats),
    Dirent,
    constants: FS_CONSTANTS,
    F_OK: FS_CONSTANTS.F_OK,
    R_OK: FS_CONSTANTS.R_OK,
    W_OK: FS_CONSTANTS.W_OK,
    X_OK: FS_CONSTANTS.X_OK,
  }
  if (!revisions.has(send)) revisions.set(send, { value: 0, edits: 0, log: [], base: 0 })
  const revision = revisions.get(send)
  // Any change: a write by this runtime, or the project's own files changing. `fsEdits` counts only the latter,
  // which can move or remove what a module resolved to; a write here only adds or replaces (module.js).
  Object.defineProperty(fs, Symbol.for('repogo.fsRevision'), { get: () => revision.value })
  Object.defineProperty(fs, Symbol.for('repogo.fsEdits'), { get: () => revision.edits })
  // The writes since `position` as [op, path, to], and the position after them; null when they're no longer kept.
  Object.defineProperty(fs, Symbol.for('repogo.fsWrites'), { value: (position) => {
    if (position < revision.base) return null
    return { writes: revision.log.slice(position - revision.base), position: revision.base + revision.log.length }
  } })
  const write = (op, path, data) => {
    // Even a failed operation can have partially changed the filesystem.
    revision.value++
    revision.log.push([op, path, data?.to])
    if (revision.log.length > 4096) {
      revision.base += revision.log.length - 1024
      revision.log = revision.log.slice(-1024)
    }
    return send(op, path, data)
  }
  const checkChanges = async () => {
    const changed = await changes()
    if (changed.length) {
      revision.value++
      revision.edits++
    }
    return changed
  }
  // `shared`: the transport itself, which a runtime's child processes are given too (watch.js shares writes by it).
  for (const more of [createWrites({ send: write, shared: send, changes: checkChanges, cwd, fs, hold }), createStreams(fs)]) {
    Object.assign(fs.promises, more.promises)
    delete more.promises
    Object.assign(fs, more)
  }
  // The rest of Node's API, so code that wraps it at load (promisify, graceful-fs) finds every name; each throws
  // when called until it's built.
  for (const name of NODE_FS_API) if (!(name in fs)) fs[name] = notYet(`fs.${name}`)
  for (const name of NODE_FS_PROMISES_API) if (!(name in fs.promises)) fs.promises[name] = notYet(`fs.promises.${name}`)
  fs.promises.constants = FS_CONSTANTS
  // Node's argument checks, in front of every call that has them (fs-checks.js).
  return withNodeChecks(fs)
}

// Node 22's `Object.keys(require('fs'))` and `Object.keys(require('fs').promises)`.
const NODE_FS_API = [
  'Dir', 'FileReadStream', 'FileWriteStream', 'ReadStream', 'WriteStream', '_toUnixTimestamp', 'appendFile',
  'appendFileSync', 'chmod', 'chmodSync', 'chown', 'chownSync', 'close', 'closeSync', 'copyFile', 'copyFileSync', 'cp',
  'cpSync', 'createReadStream', 'createWriteStream', 'fchmod', 'fchmodSync', 'fchown', 'fchownSync', 'fdatasync',
  'fdatasyncSync', 'fstat', 'fstatSync', 'fsync', 'fsyncSync', 'ftruncate', 'ftruncateSync', 'futimes', 'futimesSync',
  'glob', 'globSync', 'lchmod', 'lchmodSync', 'lchown', 'lchownSync', 'link', 'linkSync', 'lutimes', 'lutimesSync',
  'mkdir', 'mkdirSync', 'mkdtemp', 'mkdtempSync', 'open', 'openAsBlob', 'openSync', 'opendir', 'opendirSync', 'read',
  'readSync', 'readlink', 'readlinkSync', 'readv', 'readvSync', 'rename', 'renameSync', 'rm', 'rmSync', 'rmdir',
  'rmdirSync', 'statfs', 'statfsSync', 'symlink', 'symlinkSync', 'truncate', 'truncateSync', 'unlink', 'unlinkSync',
  'unwatchFile', 'utimes', 'utimesSync', 'watch', 'watchFile', 'write', 'writeFile', 'writeFileSync', 'writeSync',
  'writev', 'writevSync',
]
const NODE_FS_PROMISES_API = [
  'appendFile', 'chmod', 'chown', 'copyFile', 'cp', 'glob', 'lchmod', 'lchown', 'link', 'lutimes', 'mkdir', 'mkdtemp',
  'open', 'opendir', 'readlink', 'rename', 'rm', 'rmdir', 'statfs', 'symlink', 'truncate', 'unlink', 'utimes', 'watch',
  'writeFile',
]

// A function that isn't built yet: it throws ERR_NOT_AVAILABLE_ON_IPHONE when called or constructed.
function notYet(name) {
  return function () {
    const error = new Error(`${name} is not available in the iPhone runtime yet`)
    error.code = 'ERR_NOT_AVAILABLE_ON_IPHONE'
    throw error
  }
}

// A lookup's answer for a path that isn't there: ENOENT, or ENOTDIR for one under a file (both 404).
function isMissing(response) {
  if (response.status !== 404) return false
  try {
    const { code } = json(response)
    return code === 'ENOENT' || code === 'ENOTDIR'
  } catch {
    return false
  }
}

function finish(call, given, response, options) {
  const { status } = response
  if (status === 200) return call.result(response, given, options)
  let code = 'EIO'
  try {
    code = json(response).code ?? 'EIO'
  } catch {}
  // Node opens a folder and fails on the read, naming no path.
  if (call === CALLS.readFile && code === 'EISDIR') throw nodeError(code, 'read')
  throw nodeError(code, call.syscall, given)
}

// `dest` is the second path renames and copies name: "rename 'a' -> 'b'".
export function nodeError(code, syscall, path, dest) {
  const [errno, description] = ERRORS[code] ?? ERRORS.EIO
  const paths = path === undefined ? '' : ` '${path}'${dest === undefined ? '' : ` -> '${dest}'`}`
  const error = new Error(`${code}: ${description}, ${syscall}${paths}`)
  error.errno = errno
  error.code = code
  error.syscall = syscall
  if (path !== undefined) error.path = path
  if (dest !== undefined) error.dest = dest
  return error
}

// A path argument as a string, checked as Node checks it (fs-checks.js).
export const toPath = (path) => checkPath(path)

// The runtime's absolute path: relative paths start from `cwd`, and `..` stops at the root as in Node.
// An absolute path with no empty, `.` or `..` part and no trailing slash is already what this returns, and nearly every
// path code passes is one: it's returned as it is instead of split and joined again.
const NOT_CLEAN = /\/\.{0,2}(?:\/|$)/
export function resolve(cwd, path) {
  if (path.charCodeAt(0) === 47 && !NOT_CLEAN.test(path)) return path
  const parts = []
  for (const part of (path.startsWith('/') ? path : `${cwd}/${path}`).split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return '/' + parts.join('/')
}

const encodingOf = (options) => checkEncoding(options)

// A Buffer over the bytes, or the string in `encoding`, as Node's readFile answers. Node takes `buffer` as an
// encoding and then fails to decode with it.
function decode(body, encoding) {
  const buffer = Buffer.from(body.buffer, body.byteOffset, body.byteLength)
  if (encoding === 'buffer') {
    const error = new TypeError('Unknown encoding: buffer')
    error.code = 'ERR_UNKNOWN_ENCODING'
    throw error
  }
  return encoding === null ? buffer : buffer.toString(encoding)
}

// An answer's JSON: the object itself when the layer below kept it (answers.js), else parsed from its bytes.
function json(response) {
  return answerValue(response)
}
