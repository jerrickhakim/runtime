// node:net for the runtime: servers and connections within it. A server listens on a port or a socket path in the
// same place the runtime's http servers do (http.js's `servers`, which child processes and same-thread Workers share),
// and a connection to it is a pair of streams, each one's writes the other's reads. That's what code running beside
// itself needs: Nuxt's dev server answers its Nitro worker's module requests over a socket. Nothing leaves the
// runtime: a connection to anything else is refused. A socket path gets a file, as under Node, so code can chmod it.
import { callable } from './callable.js'
import EventEmitter from './events.js'
import { Buffer } from './buffer.js'
import { invalidArgType } from './node-errors.js'
import stream from 'readable-stream/lib/ours/browser.js'

// What a net server takes a connection with. Each runtime makes its own classes, and a connection may come from another
// runtime's (a Worker's, a child process's), so this marks a server instead of its class.
const ACCEPTS = Symbol.for('repogo.net.accept')

// `hold()` is the process's liveness (runtime.js): a socket keeps the process alive from connecting until it closes,
// unless unref'd, as Node's do.
export function createNet({ http, fs, isIP, hold }) {
  const { servers } = http

  class Socket extends stream.Duplex {
    #token = null
    #referenced = true

    constructor(options = {}) {
      super({ allowHalfOpen: Boolean(options.allowHalfOpen) })
      this.peer = null
      this.connecting = false
      this.pending = true
      this.remoteAddress = undefined
      this.remotePort = undefined
      this.localAddress = '127.0.0.1'
      this.localPort = 0
      this.bytesRead = 0
      this.bytesWritten = 0
    }
    get readyState() {
      if (this.connecting) return 'opening'
      if (this.destroyed || !this.peer) return 'closed'
      return this.readable && this.writable ? 'open' : this.readable ? 'readOnly' : 'writeOnly'
    }
    // (path), (port, host?), or ({ path } or { port, host }), then a listener for 'connect'.
    connect(...args) {
      const done = args.find((arg) => typeof arg === 'function')
      const options = typeof args[0] === 'object' && args[0] !== null ? args[0]
        : typeof args[0] === 'string' && !/^\d+$/.test(args[0]) ? { path: args[0] }
          // (port, host?, callback?): the host only if it's a string, as Node's normalizeArgs takes it.
          : { port: args[0], host: typeof args[1] === 'string' ? args[1] : undefined }
      if (done) this.once('connect', done)
      this.connecting = true
      this.#open()
      const key = options.path ?? Number(options.port)
      const server = servers.get(key)
      queueMicrotask(() => {
        if (this.destroyed) return
        if (!server?.[ACCEPTS] || !server.listening) {
          const where = options.path ?? `${options.host ?? '127.0.0.1'}:${options.port}`
          const error = Object.assign(new Error(`connect ECONNREFUSED ${where}`), { code: 'ECONNREFUSED', errno: -61,
            syscall: 'connect', ...(options.path ? { address: options.path } : { address: '127.0.0.1', port: Number(options.port) }) })
          this.connecting = false
          return this.destroy(error)
        }
        const other = new Socket()
        other.#open()
        pair(this, other)
        if (!options.path) {
          this.remoteAddress = other.localAddress = '127.0.0.1'
          this.remotePort = other.localPort = Number(options.port)
        }
        server[ACCEPTS](other)
        this.emit('connect')
        this.emit('ready')
      })
      return this
    }
    _read() {}
    _write(chunk, encoding, done) {
      const bytes = Buffer.from(chunk, encoding)
      this.bytesWritten += bytes.length
      if (!this.peer || this.peer.destroyed) return done(Object.assign(new Error('This socket has been ended by the other party'), { code: 'EPIPE' }))
      this.peer.bytesRead += bytes.length
      this.peer.push(bytes)
      done()
    }
    // The other end hears the end as Node's does at EOF: push(null), then read(0), so 'end' comes (and with it the
    // socket's close) even when nothing reads it.
    _final(done) {
      this.peer?.push(null)
      this.peer?.read(0)
      done()
    }
    _destroy(error, done) {
      const peer = this.peer
      if (peer && !peer.destroyed) queueMicrotask(() => {
        peer.push(null)
        peer.destroy()
      })
      done(error)
    }
    address() {
      return { address: this.localAddress, family: 'IPv4', port: this.localPort }
    }
    setNoDelay() {
      return this
    }
    setKeepAlive() {
      return this
    }
    setTimeout(milliseconds, done) {
      if (done) this.once('timeout', done)
      return this
    }
    ref() {
      this.#referenced = true
      this.#token?.ref()
      return this
    }
    unref() {
      this.#referenced = false
      this.#token?.unref()
      return this
    }
    #open() {
      if (this.#token) return
      this.#token = hold()
      if (!this.#referenced) this.#token.unref()
      this.once('close', () => this.#token.release())
    }
  }

  function pair(one, other) {
    one.peer = other
    other.peer = one
    for (const socket of [one, other]) {
      socket.connecting = false
      socket.pending = false
    }
  }

  class Server extends EventEmitter {
    constructor(options, listener) {
      super()
      if (typeof options === 'function') listener = options
      if (listener) this.on('connection', listener)
      this.listening = false
      this.connections = new Set()
    }
    // (path), (port, host?, backlog?), or ({ path } or { port, host }), then a listener for 'listening'.
    listen(...args) {
      const done = args.find((arg) => typeof arg === 'function')
      const options = typeof args[0] === 'object' && args[0] !== null ? args[0]
        : typeof args[0] === 'string' && !/^\d+$/.test(args[0]) ? { path: args[0] } : { port: args[0] }
      this._path = options.path ?? null
      this._port = this._path ? null : Number(options.port ?? 0) || http.freePort()
      const key = this._path ?? this._port
      if (servers.has(key)) {
        const error = Object.assign(new Error(`listen EADDRINUSE: address already in use ${this._path ?? `:::${this._port}`}`),
          { code: 'EADDRINUSE', errno: -48, syscall: 'listen' })
        queueMicrotask(() => this.emit('error', error))
        return this
      }
      servers.set(key, this)
      if (this._path) {
        try {
          fs.writeFileSync(this._path, '')
        } catch {}
      }
      this.listening = true
      // The callback is a 'listening' listener, as Node's: `this` in it is the server.
      if (done) this.once('listening', done)
      queueMicrotask(() => this.emit('listening'))
      return this
    }
    // An unref'd server doesn't keep the process alive (runtime.js liveness).
    ref() {
      this._unref = false
      return this
    }
    unref() {
      this._unref = true
      return this
    }
    [ACCEPTS](socket) {
      this.connections.add(socket)
      socket.once('close', () => this.connections.delete(socket))
      this.emit('connection', socket)
    }
    address() {
      if (!this.listening) return null
      return this._path ?? { address: '127.0.0.1', family: 'IPv4', port: this._port }
    }
    close(done) {
      const key = this._path ?? this._port
      const wasListening = this.listening
      if (servers.get(key) === this) servers.delete(key)
      if (this._path && wasListening) {
        try {
          fs.unlinkSync(this._path)
        } catch {}
      }
      this.listening = false
      // The callback is a 'close' listener, given ERR_SERVER_NOT_RUNNING if the server wasn't listening, as Node's.
      if (done) this.once('close', wasListening ? done : () => done(Object.assign(new Error('Server is not running.'), { code: 'ERR_SERVER_NOT_RUNNING' })))
      queueMicrotask(() => this.emit('close'))
      return this
    }
    getConnections(done) {
      queueMicrotask(() => done?.(null, this.connections.size))
      return this
    }
  }

  const connect = (...args) => new Socket(typeof args[0] === 'object' && args[0] !== null ? args[0] : {}).connect(...args)
  // Happy Eyeballs' defaults, as Node's lib/net.js keeps them (on, 250 ms: node_options.h). A socket here reaches
  // only servers in the runtime, so nothing reads them; Node's test/common does, and libraries set them.
  let autoSelectFamily = true
  let autoSelectFamilyAttemptTimeout = 250
  return {
    getDefaultAutoSelectFamily: () => autoSelectFamily,
    setDefaultAutoSelectFamily(value) {
      if (typeof value !== 'boolean') throw invalidArgType('value', 'of type boolean', value)
      autoSelectFamily = value
    },
    getDefaultAutoSelectFamilyAttemptTimeout: () => autoSelectFamilyAttemptTimeout,
    setDefaultAutoSelectFamilyAttemptTimeout(value) {
      if (typeof value !== 'number') throw invalidArgType('value', 'of type number', value)
      if (!Number.isInteger(value)) throw Object.assign(new RangeError(`The value of "value" is out of range. It must be an integer. Received ${value}`), { code: 'ERR_OUT_OF_RANGE' })
      if (value < 1 || value > 2 ** 31 - 1) throw Object.assign(new RangeError(`The value of "value" is out of range. It must be >= 1 && <= 2147483647. Received ${value}`), { code: 'ERR_OUT_OF_RANGE' })
      autoSelectFamilyAttemptTimeout = Math.max(value, 10)
    },
    Server: callable(Server),
    Socket,
    Stream: Socket,
    createServer: (options, listener) => new Server(options, listener),
    connect,
    createConnection: connect,
    isIP,
    isIPv4: (input) => isIP(input) === 4,
    isIPv6: (input) => isIP(input) === 6,
  }
}

