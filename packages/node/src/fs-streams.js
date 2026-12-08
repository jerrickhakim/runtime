// Node's fs.ReadStream and fs.WriteStream, and opendir's Dir. The streams are function constructors on
// readable-stream, as Node's are, because graceful-fs (bundled in webpack) subclasses them with
// Object.create and calls them with apply, and overrides `open`: each stream opens itself through
// `this.open()`, which opens with fs.open and emits 'open' and 'ready'.
import { Buffer } from './buffer.js'
import stream from 'readable-stream/lib/ours/browser.js'

const { Readable, Writable } = stream

export function createStreams(fs) {
  // Read in one go once open, and pushed in highWaterMark chunks; `start` and `end` (inclusive) pick a range.
  // A read asked for before the bytes arrive is answered when they do: until a push, the stream counts it as
  // still in progress and won't ask again.
  function ReadStream(path, options) {
    if (!(this instanceof ReadStream)) return new ReadStream(path, options)
    options = typeof options === 'string' ? { encoding: options } : { ...options }
    this.path = path
    this.fd = options.fd ?? null
    this.flags = options.flags ?? 'r'
    this.start = options.start ?? 0
    this.end = options.end ?? Infinity
    this.bytesRead = 0
    this.pending = true
    this._bytes = null
    this._offset = 0
    this._asked = false
    Readable.call(this, { highWaterMark: options.highWaterMark ?? 64 * 1024, encoding: options.encoding, emitClose: true, autoDestroy: true })
    if (this.fd === null) this.open()
    else queueMicrotask(() => this._load())
  }
  Object.setPrototypeOf(ReadStream.prototype, Readable.prototype)
  Object.setPrototypeOf(ReadStream, Readable)
  ReadStream.prototype.open = function () {
    fs.open(this.path, this.flags, (error, fd) => {
      if (error) return this.destroy(error)
      this.fd = fd
      this.pending = false
      this.emit('open', fd)
      this.emit('ready')
      this._load()
    })
  }
  ReadStream.prototype._load = function () {
    fs.readFile(this.path, (error, whole) => {
      if (error) return this.destroy(error)
      this._bytes = whole.subarray(this.start, this.end === Infinity ? undefined : this.end + 1)
      this.bytesRead = this._bytes.length
      if (this._asked) this._pushNext()
    })
  }
  ReadStream.prototype._pushNext = function () {
    if (this._offset >= this._bytes.length) return this.push(null)
    const chunk = this._bytes.subarray(this._offset, this._offset + this.readableHighWaterMark)
    this._offset += chunk.length
    this.push(Buffer.from(chunk))
  }
  ReadStream.prototype._read = function () {
    if (this._bytes === null) this._asked = true
    else this._pushNext()
  }
  ReadStream.prototype._destroy = function (error, done) {
    if (this.fd === null) return done(error)
    fs.close(this.fd, () => done(error))
    this.fd = null
  }
  ReadStream.prototype.close = function (done) {
    if (done) this.once('close', done)
    this.destroy()
  }

  // Written with fs.write as chunks arrive, once open; the file is truncated or appended to as `flags` say.
  function WriteStream(path, options) {
    if (!(this instanceof WriteStream)) return new WriteStream(path, options)
    options = typeof options === 'string' ? { encoding: options } : { ...options }
    this.path = path
    this.fd = options.fd ?? null
    this.flags = options.flags ?? 'w'
    this.mode = options.mode ?? 0o666
    this.start = options.start
    this.pos = this.start
    this.bytesWritten = 0
    this.pending = true
    Writable.call(this, { highWaterMark: options.highWaterMark, decodeStrings: true, emitClose: true, autoDestroy: true })
    if (this.fd === null) this.open()
  }
  Object.setPrototypeOf(WriteStream.prototype, Writable.prototype)
  Object.setPrototypeOf(WriteStream, Writable)
  WriteStream.prototype.open = function () {
    fs.open(this.path, this.flags, this.mode, (error, fd) => {
      if (error) return this.destroy(error)
      this.fd = fd
      this.pending = false
      this.emit('open', fd)
      this.emit('ready')
    })
  }
  WriteStream.prototype._write = function (data, encoding, done) {
    if (this.fd === null) return this.once('open', () => this._write(data, encoding, done))
    fs.write(this.fd, data, 0, data.length, this.pos ?? null, (error, written) => {
      if (error) return done(error)
      this.bytesWritten += written
      done()
    })
    if (this.pos !== undefined) this.pos += data.length
  }
  WriteStream.prototype._destroy = function (error, done) {
    if (this.fd === null) return done(error)
    fs.close(this.fd, () => done(error))
    this.fd = null
  }
  WriteStream.prototype.close = function (done) {
    if (done) this.once('close', done)
    if (!this.writableEnded) this.end()
    else this.destroy()
  }
  WriteStream.prototype.destroySoon = WriteStream.prototype.end

  // opendir's Dir: the folder's entries, read one at a time.
  class Dir {
    #entries
    constructor(path) {
      this.path = path
      this.#entries = fs.readdirSync(path, { withFileTypes: true })
    }
    readSync() {
      return this.#entries.shift() ?? null
    }
    read(done) {
      const entry = this.readSync()
      if (!done) return Promise.resolve(entry)
      queueMicrotask(() => done(null, entry))
    }
    closeSync() {
      this.#entries = []
    }
    close(done) {
      this.closeSync()
      if (!done) return Promise.resolve()
      queueMicrotask(() => done(null))
    }
    async *[Symbol.asyncIterator]() {
      for (let entry = this.readSync(); entry; entry = this.readSync()) yield entry
    }
    *[Symbol.iterator]() {
      for (let entry = this.readSync(); entry; entry = this.readSync()) yield entry
    }
  }

  return {
    ReadStream,
    WriteStream,
    // Node's names for the same classes.
    FileReadStream: ReadStream,
    FileWriteStream: WriteStream,
    Dir,
    createReadStream: (path, options) => new ReadStream(path, options),
    createWriteStream: (path, options) => new WriteStream(path, options),
    opendirSync: (path) => new Dir(path),
    opendir(path, options, done) {
      if (typeof options === 'function') [options, done] = [undefined, options]
      let dir
      try {
        dir = new Dir(path)
      } catch (error) {
        return queueMicrotask(() => done(error))
      }
      queueMicrotask(() => done(null, dir))
    },
    promises: { opendir: async (path) => new Dir(path) },
  }
}
