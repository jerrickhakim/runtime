// Node's fs writes for the runtime: writing and appending, folders, removal, renames and copies, file
// descriptors and FileHandles (the streams are in fs-streams.js). Each is a write op on the transport (memory.js keeps them, so the
// project on disk isn't changed). Watching is watch.js, which polls the project's files. Errors are Node's, as in
// fs.js. The callback and promise forms run the synchronous ones.
import { checkFd } from './fs-checks.js'
import { answerValue } from './answers.js'
import { Buffer } from './buffer.js'
import { nodeError, resolve, Stats, toPath } from './fs.js'
import { createWatching } from './watch.js'

// The O_ numbers Node takes as flags: macOS's, as fs.constants gives them (FS_CONSTANTS).
const O_WRONLY = 0x1
const O_RDWR = 0x2
const O_APPEND = 0x8
const O_CREAT = 0x200
const O_TRUNC = 0x400
const O_EXCL = 0x800

// What an open does to the file, from Node's string flags ('r', 'r+', 'w', 'wx', 'a', …) or O_ numbers: whether
// it creates the file, empties it, appends, and fails when it exists. A read-only open, or 'r+', changes nothing.
export function openMode(flags) {
  if (typeof flags === 'number') {
    const create = (flags & O_CREAT) !== 0
    return { create, truncate: (flags & O_TRUNC) !== 0 && (flags & (O_WRONLY | O_RDWR)) !== 0,
      append: (flags & O_APPEND) !== 0, exclusive: create && (flags & O_EXCL) !== 0 }
  }
  const flag = String(flags)
  if (flag.startsWith('r') || flag.startsWith('sr')) return { create: false, truncate: false, append: false, exclusive: false }
  const append = flag.includes('a')
  return { create: true, truncate: !append, append, exclusive: flag.includes('x') }
}

export function createWrites({ send, shared = send, changes, cwd, fs, hold }) {
  const target = (path) => resolve(cwd(), toPath(path))
  const watching = createWatching({ changes, stat: (path) => fs.statSync(path), shared, hold })

  // One write op; Node's error for `syscall` names the path as given (and `dest`, for renames and copies). While
  // anything watches, it's reported to the watchers as Darwin would: `added`/`removed` (a rename event) for a path
  // made or removed, `changed` for one written over.
  function run(op, path, data, syscall, dest) {
    const file = target(path)
    const existed = op === 'write' && watching.watching() ? exists(file) : true
    const response = send(op, file, data)
    const answer = answerValue(response)
    if (response.status === 200) {
      if (op === 'write' || op === 'utimes') watching.own(file, existed ? 'changed' : 'added')
      else if (op === 'mkdir' && (answer?.path || !data?.recursive)) watching.own(answer?.path ?? file, 'added')
      else if (op === 'rm' || op === 'unlink') watching.own(file, 'removed')
      else if (op === 'rename') {
        watching.own(file, 'removed')
        watching.own(data.to, 'added')
      }
      return answer
    }
    throw nodeError(answer.code, syscall, toPath(path), dest)
  }

  function exists(file) {
    try {
      fs.statSync(file)
      return true
    } catch {
      return false
    }
  }

  function writeFileSync(path, data, options) {
    const { encoding = 'utf8', flag = 'w' } = typeof options === 'string' ? { encoding: options } : options ?? {}
    if (typeof path === 'number') return writeSync(path, bytesOf(data, encoding))
    run('write', path, { bytes: bytesOf(data, encoding), append: flag.startsWith('a'), exclusive: flag.includes('x') }, 'open')
  }

  function appendFileSync(path, data, options) {
    const { encoding = 'utf8', flag = 'a' } = typeof options === 'string' ? { encoding: options } : options ?? {}
    writeFileSync(path, data, { encoding, flag })
  }

  // Node answers the first folder a recursive mkdir made, and undefined otherwise.
  function mkdirSync(path, options) {
    const recursive = typeof options === 'object' && options !== null && Boolean(options.recursive)
    const { path: made } = run('mkdir', path, { recursive }, 'mkdir')
    return recursive ? made ?? undefined : undefined
  }

  // Node's rm looks first (a missing path fails as lstat) and refuses a folder without `recursive` with its
  // own ERR_FS_EISDIR, a SystemError whose errno is positive.
  function rmSync(path, { recursive = false, force = false } = {}) {
    try {
      run('rm', path, { recursive, force }, 'lstat')
    } catch (error) {
      if (error.code !== 'EISDIR') throw error
      const folder = new Error(`Path is a directory: rm returned EISDIR (is a directory) ${toPath(path)}`)
      Object.assign(folder, { code: 'ERR_FS_EISDIR', errno: 21, syscall: 'rm', path: toPath(path) })
      throw folder
    }
  }

  function rmdirSync(path, { recursive = false } = {}) {
    run('rm', path, { recursive, folder: !recursive }, 'rmdir')
  }

  function copyFileSync(source, destination, mode = 0) {
    const bytes = fs.readFileSync(source)
    run('write', destination, { bytes, exclusive: Boolean(mode & 1) }, 'copyfile', toPath(destination))
  }

  function cpSync(source, destination, { recursive = false, force = true } = {}) {
    const info = fs.statSync(source)
    if (!info.isDirectory()) {
      if (!force && fs.existsSync(destination)) return
      return copyFileSync(source, destination)
    }
    if (!recursive) throw nodeError('EISDIR', 'cp', toPath(source))
    mkdirSync(destination, { recursive: true })
    for (const name of fs.readdirSync(source)) cpSync(`${toPath(source)}/${name}`, `${toPath(destination)}/${name}`, { recursive, force })
  }

  function mkdtempSync(prefix) {
    const letters = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    for (;;) {
      const name = prefix + Array.from({ length: 6 }, () => letters[Math.floor(Math.random() * letters.length)]).join('')
      try {
        mkdirSync(name)
        return name
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
    }
  }

  // truncate(fd) still works, as Node's does, once warning that ftruncate is the way (DEP0081).
  let truncateWarned = false
  function truncateSync(path, length = 0) {
    if (typeof path === 'number') {
      if (!truncateWarned) {
        truncateWarned = true
        globalThis.process?.emitWarning?.('Using fs.truncate with a file descriptor is deprecated. Please use fs.ftruncate with a file descriptor instead.', 'DeprecationWarning', 'DEP0081')
      }
      path = descriptor(path, 'ftruncate').path
    }
    const bytes = fs.readFileSync(path)
    const kept = new Uint8Array(length)
    kept.set(bytes.subarray(0, length))
    run('write', path, { bytes: kept }, 'open')
  }

  const toMs = (time) => (time instanceof Date ? time.getTime() : typeof time === 'string' ? Date.parse(time) : Number(time) * 1000)
  function utimesSync(path, _accessed, modified) {
    run('utimes', path, { mtimeMs: toMs(modified) }, 'utime')
  }

  // Permissions and owners mean nothing here; the path has to exist.
  function keepSync(syscall) {
    return (path) => {
      if (!fs.existsSync(path)) throw nodeError('ENOENT', syscall, toPath(path))
    }
  }

  // File descriptors: the file's path and where the next read or write goes.
  const descriptors = new Map()
  let nextDescriptor = 100
  function descriptor(fd, syscall) {
    const open = descriptors.get(checkFd(fd))
    if (!open) throw nodeError('EBADF', syscall)
    return open
  }
  // stdin, stdout and stderr, open as in any Node process: character devices (Emscripten's Node file system stats
  // them as it starts), stdin at its end and the other two written to the console.
  const standard = (fd) => (fd === 0 || fd === 1 || fd === 2) && !descriptors.has(fd)
  const STANDARD_STATS = { mode: 0o020620, size: 0, mtimeMs: 0 }

  function openSync(path, flags = 'r') {
    const mode = openMode(flags)
    if (!mode.create && !fs.existsSync(path)) throw nodeError('ENOENT', 'open', toPath(path))
    if (mode.create || mode.truncate) {
      run('write', path, { bytes: new Uint8Array(0), append: !mode.truncate, exclusive: mode.exclusive }, 'open')
    }
    const fd = nextDescriptor++
    descriptors.set(fd, { path: target(path), append: mode.append, position: 0 })
    return fd
  }

  function closeSync(fd) {
    descriptor(fd, 'close')
    descriptors.delete(fd)
  }

  // (fd, buffer, offset?, length?, position?) or (fd, string, position?, encoding?), as Node takes them.
  function writeSync(fd, data, ...rest) {
    if (standard(fd)) return writeStandard(fd, data, ...rest)
    const open = descriptor(fd, 'write')
    let bytes
    let position
    if (typeof data === 'string') {
      position = typeof rest[0] === 'number' ? rest[0] : null
      bytes = Buffer.from(data, typeof rest[1] === 'string' ? rest[1] : 'utf8')
    } else {
      const view = bytesOf(data)
      const offset = typeof rest[0] === 'number' ? rest[0] : 0
      const length = typeof rest[1] === 'number' ? rest[1] : view.length - offset
      bytes = view.subarray(offset, offset + length)
      position = typeof rest[2] === 'number' ? rest[2] : null
    }
    const at = position ?? (open.append ? null : open.position)
    if (at === null) {
      run('write', open.path, { bytes, append: true }, 'write')
    } else {
      const current = fs.readFileSync(open.path)
      const joined = new Uint8Array(Math.max(current.length, at + bytes.length))
      joined.set(current)
      joined.set(bytes, at)
      run('write', open.path, { bytes: joined }, 'write')
    }
    if (position === null) open.position = (at ?? open.position) + bytes.length
    return bytes.length
  }

  function writeStandard(fd, data, ...rest) {
    if (fd === 0) throw nodeError('EBADF', 'write')
    let bytes
    if (typeof data === 'string') bytes = Buffer.from(data, typeof rest[1] === 'string' ? rest[1] : 'utf8')
    else {
      const view = bytesOf(data)
      const offset = typeof rest[0] === 'number' ? rest[0] : 0
      bytes = view.subarray(offset, offset + (typeof rest[1] === 'number' ? rest[1] : view.length - offset))
    }
    const text = new TextDecoder().decode(bytes).replace(/\n$/, '')
    if (fd === 1) console.log(text)
    else console.error(text)
    return bytes.length
  }

  function readSync(fd, buffer, offset = 0, length = buffer.length - offset, position = null) {
    if (fd === 0 && standard(fd)) return 0
    if (typeof offset === 'object' && offset !== null) ({ offset = 0, length = buffer.length - offset, position = null } = offset)
    const open = descriptor(fd, 'read')
    const bytes = fs.readFileSync(open.path)
    const from = position ?? open.position
    const chunk = bytes.subarray(from, from + length)
    buffer.set(chunk, offset)
    if (position === null) open.position += chunk.length
    return chunk.length
  }

  const writes = {
    writeFileSync,
    appendFileSync,
    mkdirSync,
    rmSync,
    rmdirSync,
    unlinkSync: (path) => void run('unlink', path, undefined, 'unlink'),
    renameSync: (from, to) => void run('rename', from, { to: target(to) }, 'rename', toPath(to)),
    copyFileSync,
    cpSync,
    mkdtempSync,
    truncateSync,
    utimesSync,
    lutimesSync: utimesSync,
    chmodSync: keepSync('chmod'),
    lchmodSync: keepSync('lchmod'),
    chownSync: keepSync('chown'),
    lchownSync: keepSync('lchown'),
    openSync,
    closeSync,
    writeSync,
    readSync,
    fstatSync: (fd, options) => standard(fd) ? new Stats(STANDARD_STATS, `/dev/fd/${fd}`) : fs.statSync(descriptor(fd, 'fstat').path, options),
    fsyncSync: (fd) => void descriptor(fd, 'fsync'),
    fdatasyncSync: (fd) => void descriptor(fd, 'fdatasync'),
    ftruncateSync: (fd, length = 0) => truncateSync(descriptor(fd, 'ftruncate').path, length),
    futimesSync: (fd, accessed, modified) => utimesSync(descriptor(fd, 'futime').path, accessed, modified),
    watch(path, options, listener) {
      if (!fs.existsSync(path)) throw nodeError('ENOENT', 'watch', toPath(path))
      return watching.watch(target(path), options, listener)
    },
    watchFile: (path, options, listener) => watching.watchFile(target(path), options, listener),
    unwatchFile: (path, listener) => watching.unwatchFile(target(path), listener),
    // Not Node's: the app's worker calls it when the phone saves a project file (app/worker.js).
    [Symbol.for('repogo.checkChanges')]: () => watching.check(),
  }

  // The callback forms: (...args, done), answered after the current task.
  const later = (sync) => (...args) => {
    const done = args.pop()
    queueMicrotask(() => {
      let result
      try {
        result = sync(...args)
      } catch (error) {
        return done(error)
      }
      done(null, result)
    })
  }
  for (const name of ['writeFile', 'appendFile', 'mkdir', 'rm', 'rmdir', 'unlink', 'rename', 'copyFile', 'cp', 'mkdtemp',
    'truncate', 'utimes', 'lutimes', 'chmod', 'lchmod', 'chown', 'lchown', 'open', 'close', 'fstat', 'fsync', 'fdatasync',
    'ftruncate', 'futimes']) {
    writes[name] = later(writes[`${name}Sync`])
  }
  // Node calls back with how much was written or read, and the buffer.
  writes.write = (fd, data, ...rest) => {
    const done = rest.pop()
    queueMicrotask(() => {
      try {
        done(null, writeSync(fd, data, ...rest), data)
      } catch (error) {
        done(error)
      }
    })
  }
  writes.read = (fd, buffer, ...rest) => {
    const done = rest.pop()
    queueMicrotask(() => {
      try {
        done(null, readSync(fd, buffer, ...rest), buffer)
      } catch (error) {
        done(error)
      }
    })
  }

  const promise = (sync) => async (...args) => sync(...args)
  writes.promises = {
    writeFile: promise(writeFileSync),
    appendFile: promise(appendFileSync),
    mkdir: promise(mkdirSync),
    rm: promise(rmSync),
    rmdir: promise(rmdirSync),
    unlink: promise(writes.unlinkSync),
    rename: promise(writes.renameSync),
    copyFile: promise(copyFileSync),
    cp: promise(cpSync),
    mkdtemp: promise(mkdtempSync),
    truncate: promise(truncateSync),
    utimes: promise(utimesSync),
    lutimes: promise(utimesSync),
    chmod: promise(writes.chmodSync),
    lchmod: promise(writes.lchmodSync),
    chown: promise(writes.chownSync),
    lchown: promise(writes.lchownSync),
    open: async (path, flags) => {
      const fd = openSync(path, flags)
      return new FileHandle(fd, descriptors.get(fd).path, writes, fs)
    },
  }
  return writes
}

// fs.promises.open's handle, over the file descriptor calls.
class FileHandle {
  #path
  constructor(fd, path, writes, fs) {
    this.fd = fd
    this.#path = path
    this.writes = writes
    this.fs = fs
  }
  async write(data, ...rest) {
    const bytesWritten = this.writes.writeSync(this.fd, data, ...rest)
    return { bytesWritten, buffer: data }
  }
  async writeFile(data, options) {
    this.writes.writeFileSync(this.fd, data, options)
  }
  async appendFile(data, options) {
    this.writes.writeFileSync(this.fd, data, options)
  }
  async read(buffer, offset, length, position) {
    const bytesRead = this.writes.readSync(this.fd, buffer, offset, length, position)
    return { bytesRead, buffer }
  }
  async readFile(options) {
    return this.fs.readFileSync(this.#path, options)
  }
  async stat() {
    return this.writes.fstatSync(this.fd)
  }
  async truncate(length) {
    this.writes.ftruncateSync(this.fd, length)
  }
  async sync() {}
  async datasync() {}
  async close() {
    this.writes.closeSync(this.fd)
  }
}

function bytesOf(data, encoding = 'utf8') {
  if (typeof data === 'string') return Buffer.from(data, encoding)
  if (data instanceof Uint8Array) return data
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  const error = new TypeError(`The "data" argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received ${typeof data}`)
  error.code = 'ERR_INVALID_ARG_TYPE'
  throw error
}
