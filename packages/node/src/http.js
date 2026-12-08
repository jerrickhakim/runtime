// Node's http for the runtime, server side: a framework's handler (Next's) gets an IncomingMessage and a
// ServerResponse as under Node, and `dispatch` turns one request into its response. `listen` registers the
// server under its port (or the socket path it's given). Requests run one at a time, which keeps AsyncLocalStorage's
// stores right (see builtins.js). The client side (http.request, https.request) goes over fetch, except to a server
// in this runtime: a request to localhost at one of its ports, or to its socket path, is answered by it directly.
import { callable } from './callable.js'
import EventEmitter from './events.js'
import { Buffer } from './buffer.js'
import stream from 'readable-stream/lib/ours/browser.js'

const STATUS_CODES = {
  100: 'Continue', 101: 'Switching Protocols', 102: 'Processing', 103: 'Early Hints', 200: 'OK', 201: 'Created',
  202: 'Accepted', 203: 'Non-Authoritative Information', 204: 'No Content', 205: 'Reset Content',
  206: 'Partial Content', 207: 'Multi-Status', 208: 'Already Reported', 226: 'IM Used', 300: 'Multiple Choices',
  301: 'Moved Permanently', 302: 'Found', 303: 'See Other', 304: 'Not Modified', 305: 'Use Proxy',
  307: 'Temporary Redirect', 308: 'Permanent Redirect', 400: 'Bad Request', 401: 'Unauthorized',
  402: 'Payment Required', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 406: 'Not Acceptable',
  407: 'Proxy Authentication Required', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone',
  411: 'Length Required', 412: 'Precondition Failed', 413: 'Payload Too Large', 414: 'URI Too Long',
  415: 'Unsupported Media Type', 416: 'Range Not Satisfiable', 417: 'Expectation Failed', 418: "I'm a Teapot",
  421: 'Misdirected Request', 422: 'Unprocessable Entity', 423: 'Locked', 424: 'Failed Dependency',
  425: 'Too Early', 426: 'Upgrade Required', 428: 'Precondition Required', 429: 'Too Many Requests',
  431: 'Request Header Fields Too Large', 451: 'Unavailable For Legal Reasons', 500: 'Internal Server Error',
  501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
  505: 'HTTP Version Not Supported', 506: 'Variant Also Negotiates', 507: 'Insufficient Storage',
  508: 'Loop Detected', 509: 'Bandwidth Limit Exceeded', 510: 'Not Extended', 511: 'Network Authentication Required',
}

const METHODS = ['ACL', 'BIND', 'CHECKOUT', 'CONNECT', 'COPY', 'DELETE', 'GET', 'HEAD', 'LINK', 'LOCK',
  'M-SEARCH', 'MERGE', 'MKACTIVITY', 'MKCALENDAR', 'MKCOL', 'MOVE', 'NOTIFY', 'OPTIONS', 'PATCH', 'POST', 'PROPFIND',
  'PROPPATCH', 'PURGE', 'PUT', 'QUERY', 'REBIND', 'REPORT', 'SEARCH', 'SOURCE', 'SUBSCRIBE', 'TRACE', 'UNBIND',
  'UNLINK', 'UNLOCK', 'UNSUBSCRIBE']

// The connection both sides of a request share, as far as handlers look at it.
class Socket extends EventEmitter {
  remoteAddress = '127.0.0.1'
  remotePort = 0
  localAddress = '127.0.0.1'
  localPort = 0
  encrypted = false
  readable = true
  writable = true
  setTimeout() {
    return this
  }
  setNoDelay() {
    return this
  }
  setKeepAlive() {
    return this
  }
  destroy() {
    this.emit('close')
    return this
  }
  end() {
    return this
  }
}

// The connection a WebSocket upgrade hands a server's `upgrade` listeners (ws, which Vite's HMR uses), as Node's
// net.Socket: what the server writes leaves through `send`, what arrives is pushed in, and ending or destroying it
// calls `closed` once.
class UpgradedSocket extends stream.Duplex {
  remoteAddress = '127.0.0.1'
  remotePort = 0
  localAddress = '127.0.0.1'
  localPort = 0
  encrypted = false
  constructor({ send, closed }) {
    super()
    this.sendOut = send
    this.closedOut = closed
  }
  _read() {}
  _write(chunk, encoding, done) {
    this.sendOut(new Uint8Array(chunk))
    done()
  }
  // Corked writes (ws writes a frame's header and payload that way) leave as one piece, so a frame is never split.
  _writev(chunks, done) {
    this.sendOut(new Uint8Array(Buffer.concat(chunks.map(({ chunk }) => Buffer.from(chunk)))))
    done()
  }
  _final(done) {
    this.closedOut()
    done()
  }
  _destroy(error, done) {
    this.closedOut()
    done(error)
  }
  setTimeout() {
    return this
  }
  setNoDelay() {
    return this
  }
  setKeepAlive() {
    return this
  }
  ref() {
    return this
  }
  unref() {
    return this
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0'])

export class IncomingMessage extends stream.Readable {
  constructor({ method = 'GET', url = '/', headers = {}, body = null, socket = new Socket() } = {}) {
    super()
    this.method = method
    this.url = url
    this.httpVersion = '1.1'
    this.httpVersionMajor = 1
    this.httpVersionMinor = 1
    this.headers = {}
    this.rawHeaders = []
    for (const [name, value] of Object.entries(headers)) {
      this.headers[name.toLowerCase()] = value
      this.rawHeaders.push(name, value)
    }
    // Node always has one of the two from the wire, and body parsers (Express's type-is) take a request with
    // neither to have no body. A browser's Request keeps Content-Length out of its headers, so it's added here.
    if (body && !('content-length' in this.headers) && !('transfer-encoding' in this.headers)) {
      this.headers['content-length'] = String(body.byteLength ?? body.length)
      this.rawHeaders.push('content-length', this.headers['content-length'])
    }
    this.trailers = {}
    this.rawTrailers = []
    this.socket = socket
    this.connection = socket
    this.complete = false
    this.aborted = false
    this._body = body ? Buffer.from(body) : null
  }
  _read() {
    if (this._body) this.push(this._body)
    this._body = null
    this.complete = true
    this.push(null)
  }
}

export class ServerResponse extends stream.Writable {
  constructor(request, streaming = false) {
    super()
    this.req = request
    this.socket = request.socket
    this.connection = request.socket
    this.statusCode = 200
    this.statusMessage = undefined
    this.headersSent = false
    this._header = null
    this.sendDate = true
    this.finished = false
    this._headers = new Map() // lowercased name → [name, value]
    this._chunks = []
    if (streaming) {
      this.body = new ReadableStream({
        start: (controller) => { this._controller = controller },
        pull: () => { const done = this._drain; this._drain = null; done?.() },
        cancel: () => this.destroy(new Error('The response reader disconnected')),
      }, { highWaterMark: 64 << 10, size: (chunk) => chunk.byteLength })
    }
    this.on('finish', () => {
      this.finished = true
      queueMicrotask(() => this.emit('close'))
    })
  }
  setHeader(name, value) {
    this._headers.set(name.toLowerCase(), [name, value])
    return this
  }
  appendHeader(name, value) {
    const current = this.getHeader(name)
    const values = [current, value].flat().filter((item) => item !== undefined)
    return this.setHeader(name, values.length === 1 ? values[0] : values)
  }
  getHeader(name) {
    return this._headers.get(name.toLowerCase())?.[1]
  }
  getHeaders() {
    return Object.fromEntries([...this._headers].map(([key, [, value]]) => [key, value]))
  }
  getHeaderNames() {
    return [...this._headers.keys()]
  }
  hasHeader(name) {
    return this._headers.has(name.toLowerCase())
  }
  removeHeader(name) {
    this._headers.delete(name.toLowerCase())
  }
  writeHead(statusCode, statusMessage, headers) {
    if (typeof statusMessage !== 'string') [statusMessage, headers] = [undefined, statusMessage]
    this.statusCode = statusCode
    if (statusMessage) this.statusMessage = statusMessage
    if (Array.isArray(headers)) {
      for (let i = 0; i < headers.length; i += 2) this.setHeader(headers[i], headers[i + 1])
    } else if (headers) {
      for (const [name, value] of Object.entries(headers)) this.setHeader(name, value)
    }
    this.headersSent = true
    // Node's head as sent; middleware (compression) checks it to know the head is out.
    this._header = `HTTP/1.1 ${this.statusCode} ${this.statusMessage || STATUS_CODES[this.statusCode] || ''}\r\n`
    this.emit('headers')
    return this
  }
  // Node sends the head through writeHead on the first write or end, so code that wraps writeHead (on-headers)
  // sees it.
  _implicitHeader() {
    this.writeHead(this.statusCode)
  }
  flushHeaders() {
    if (!this._header) this._implicitHeader()
  }
  end(chunk, encoding, done) {
    if (!this._header) this._implicitHeader()
    return super.end(chunk, encoding, done)
  }
  writeContinue() {}
  writeEarlyHints() {}
  setTimeout() {
    return this
  }
  _write(chunk, encoding, done) {
    if (!this._header) this._implicitHeader()
    // The caller may reuse its buffer once done runs; retain the bytes, not its mutable buffer.
    const bytes = Buffer.from(chunk, encoding)
    if (!this._controller) { this._chunks.push(bytes); return done() }
    // Node's write callback holds the producer when the web reader falls behind.
    if (this.req.method === 'HEAD' || [204, 205, 304].includes(this.statusCode)) return done()
    this._controller.enqueue(bytes)
    if (this._controller.desiredSize > 0) done()
    else this._drain = done
  }
  _final(done) {
    this._controller?.close()
    done()
  }
  _destroy(error, done) {
    if (!this.writableFinished) this._controller?.error(error ?? new Error('Response closed before end'))
    const drain = this._drain
    this._drain = null
    drain?.(error ?? new Error('Response closed'))
    done(error)
  }
  // What the handler sent, once it ends.
  _response() {
    return {
      status: this.statusCode,
      statusText: this.statusMessage || STATUS_CODES[this.statusCode] || '',
      headers: this.getHeaders(),
      body: Buffer.concat(this._chunks),
    }
  }
}

// The client side, over fetch: a ClientRequest collects what's written and, once ended, makes the request; the
// answer is an IncomingMessage with Node's statusCode, statusMessage and lowercased headers. Redirects are
// followed, since a browser's fetch won't show them; the Agent option is ignored.
class ClientRequest extends stream.Writable {
  // `local` answers a request to a server in this runtime: (request) → its response's head, as dispatchStream's.
  constructor(url, options, local = null) {
    // Not destroyed on finish: that's when the request is made, and destroying cancels it.
    super({ autoDestroy: false })
    this.url = url
    this.method = (options.method ?? 'GET').toUpperCase()
    this.path = new URL(url).pathname + new URL(url).search
    this.host = new URL(url).host
    this.aborted = false
    this.reusedSocket = false
    this._headers = new Map()
    for (const [name, value] of Object.entries(options.headers ?? {})) this.setHeader(name, value)
    this._chunks = []
    this._timeout = options.timeout
    this._local = local
    this.on('finish', () => (this._local ? this._sendLocal() : this._send()))
    // Node gives a request its socket just after it's made, and code waits for it: a proxy (Next's rewrites,
    // httpxy) pipes the body in only on `socket`, so without it the request was never sent. This one is
    // already connected (the request goes out through fetch).
    this.socket = new Socket()
    this.socket.pending = false
    this.socket.connecting = false
    queueMicrotask(() => {
      if (!this.destroyed) this.emit('socket', this.socket)
    })
  }
  setHeader(name, value) {
    this._headers.set(name.toLowerCase(), [name, value])
    return this
  }
  getHeader(name) {
    return this._headers.get(name.toLowerCase())?.[1]
  }
  getHeaders() {
    return Object.fromEntries([...this._headers].map(([key, [, value]]) => [key, value]))
  }
  getHeaderNames() {
    return [...this._headers.keys()]
  }
  hasHeader(name) {
    return this._headers.has(name.toLowerCase())
  }
  appendHeader(name, value) {
    const existing = this.getHeader(name)
    return this.setHeader(name, existing === undefined ? value : [existing, value].flat())
  }
  removeHeader(name) {
    this._headers.delete(name.toLowerCase())
  }
  setTimeout(milliseconds, done) {
    this._timeout = milliseconds
    if (done) this.once('timeout', done)
    return this
  }
  setNoDelay() {}
  setSocketKeepAlive() {}
  flushHeaders() {}
  abort() {
    this.aborted = true
    this.destroy()
  }
  _write(chunk, encoding, done) {
    this._chunks.push(Buffer.from(chunk, encoding))
    done()
  }
  _destroy(error, done) {
    this._controller?.abort()
    done(error)
  }
  // To a server in this runtime: its handler runs now, and its body streams into the response as it's written.
  async _sendLocal() {
    try {
      const headers = Object.fromEntries([...this._headers.values()].map(([name, value]) => [name, value]))
      const body = this._chunks.length && this.method !== 'GET' && this.method !== 'HEAD' ? Buffer.concat(this._chunks) : null
      const head = await this._local({ method: this.method, url: this.path, headers, body })
      if (this.destroyed) return void head.body.cancel().catch(() => {})
      const response = new IncomingMessage({ method: this.method, url: this.path })
      response.statusCode = head.status
      response.statusMessage = head.statusText
      for (const [name, value] of Object.entries(head.headers)) {
        response.headers[name.toLowerCase()] = Array.isArray(value) && name.toLowerCase() !== 'set-cookie' ? value.join(', ') : value
        for (const one of [value].flat()) response.rawHeaders.push(name, String(one))
      }
      const reader = head.body.getReader()
      let reading = false
      response._read = () => {
        if (reading) return
        reading = true
        reader.read().then(({ done, value }) => {
          reading = false
          if (done) {
            response.complete = true
            response.push(null)
          } else {
            response.push(Buffer.from(value))
          }
        }, (error) => response.destroy(error))
      }
      response._destroy = (error, done) => {
        reader.cancel().catch(() => {})
        done(error)
      }
      this.res = response
      this.emit('response', response)
    } catch (error) {
      if (!this.aborted) this.emit('error', error)
    }
  }
  async _send() {
    this._controller = new AbortController()
    const timer = this._timeout ? setTimeout(() => this.emit('timeout'), this._timeout) : null
    try {
      const headers = [...this._headers.values()].map(([name, value]) => [name, [value].flat().join(', ')])
      const body = this._chunks.length && this.method !== 'GET' && this.method !== 'HEAD' ? Buffer.concat(this._chunks) : undefined
      const answer = await fetch(this.url, { method: this.method, headers, body, signal: this._controller.signal })
      const bytes = new Uint8Array(await answer.arrayBuffer())
      const response = new IncomingMessage({ method: this.method, url: this.path, body: bytes })
      response.statusCode = answer.status
      response.statusMessage = answer.statusText || STATUS_CODES[answer.status] || ''
      response.headers = {}
      response.rawHeaders = []
      for (const [name, value] of answer.headers) {
        response.headers[name] = value
        response.rawHeaders.push(name, value)
      }
      const cookies = answer.headers.getSetCookie?.() ?? []
      if (cookies.length) response.headers['set-cookie'] = cookies
      this.res = response
      this.emit('response', response)
    } catch (error) {
      if (!this.aborted) this.emit('error', error)
    } finally {
      clearTimeout(timer)
    }
  }
}

// http.request and https.request: (url, options?, callback?) or (options, callback?), as Node takes them.
// `local` finds a server in this runtime for a request: (url, options) → its `answer(request)`, or null.
export function clientFor(defaultProtocol, local = () => null) {
  const request = (input, options, callback) => {
    if (typeof options === 'function') [options, callback] = [{}, options]
    let target
    if (typeof input === 'string' || input instanceof URL) {
      target = new URL(input)
      options = options ?? {}
    } else {
      options = { ...input, ...options }
      const host = options.hostname ?? options.host ?? 'localhost'
      target = new URL(`${options.protocol ?? defaultProtocol}//${host}${options.port ? `:${options.port}` : ''}${options.path ?? '/'}`)
    }
    const outgoing = new ClientRequest(target.href, options, local(target, options))
    if (callback) outgoing.once('response', callback)
    return outgoing
  }
  const get = (...args) => {
    const outgoing = request(...args)
    outgoing.end()
    return outgoing
  }
  return { request, get }
}

// Connection pooling options, kept as given; the runtime makes no client connections through it (fetch does).
export class Agent extends EventEmitter {
  constructor(options = {}) {
    super()
    this.options = options
    this.keepAlive = Boolean(options.keepAlive)
    this.maxSockets = options.maxSockets ?? Infinity
    this.sockets = {}
    this.freeSockets = {}
    this.requests = {}
  }
  // Node's own (lib/_http_agent.js): the key its sockets are pooled under.
  getName(options = {}) {
    let name = options.host || 'localhost'
    name += ':'
    if (options.port) name += options.port
    name += ':'
    if (options.localAddress) name += options.localAddress
    // Pacify parallel/test-http-agent-getname by only appending the ':' when options.family is set.
    if (options.family === 4 || options.family === 6) name += `:${options.family}`
    if (options.socketPath) name += `:${options.socketPath}`
    return name
  }
  destroy() {}
}

// `beforeRequest` runs as each request starts (the runtime forgets the last one's AsyncLocalStorage stores there, not
// as it's answered: Next's dev validation still reads its WorkStore after the response has finished).
export function createHTTP({ beforeRequest = () => {} } = {}) {
  const servers = new Map() // port or socket path → Server
  let queue = Promise.resolve()
  // Ports a server asking for any (0) gets, as an operating system gives one from its ephemeral range.
  let nextPort = 49152
  const freePort = () => {
    while (servers.has(nextPort)) nextPort++
    return nextPort++
  }
  // A server in this runtime that a client request is for, answering it now: run in turn, it would wait behind the
  // request whose handler made it (a proxy's, as Nitro's dev server forwards to its worker's server).
  const local = (target, options) => {
    const key = options.socketPath ?? (LOCAL_HOSTS.has(target.hostname) ? Number(target.port || 80) : null)
    const server = key === null ? null : servers.get(key)
    // A net server (net.js) shares the ports and paths, but speaks no HTTP here.
    return server instanceof Server ? (request) => new Promise((resolve, reject) => serve(server, request, { resolve, reject })) : null
  }

  class Server extends EventEmitter {
    constructor(options, handler) {
      super()
      if (typeof options === 'function') handler = options
      if (handler) this.on('request', handler)
      this.listening = false
    }
    listen(...args) {
      const options = typeof args[0] === 'object' && args[0] !== null ? args[0] : { port: args[0] }
      // A socket path, as Node takes it (Nitro's dev worker listens on one), or a port: 0 picks a free one.
      const path = options.path ?? (typeof options.port === 'string' && !/^\d+$/.test(options.port) ? options.port : null)
      const done = args.find((arg) => typeof arg === 'function')
      this._path = path
      this._port = path ? null : Number(options.port ?? 0) || freePort()
      servers.set(path ?? this._port, this)
      this.listening = true
      // The callback is a 'listening' listener, as Node's: `this` in it is the server.
      if (done) this.once('listening', done)
      queueMicrotask(() => this.emit('listening'))
      return this
    }
    address() {
      if (!this.listening) return null
      return this._path ?? { address: '127.0.0.1', family: 'IPv4', port: this._port }
    }
    close(done) {
      const wasListening = this.listening
      if (servers.get(this._path ?? this._port) === this) servers.delete(this._path ?? this._port)
      this.listening = false
      // The callback is a 'close' listener, given ERR_SERVER_NOT_RUNNING if the server wasn't listening, as Node's.
      if (done) this.once('close', wasListening ? done : () => done(Object.assign(new Error('Server is not running.'), { code: 'ERR_SERVER_NOT_RUNNING' })))
      queueMicrotask(() => this.emit('close'))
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
    setTimeout() {
      return this
    }
    closeAllConnections() {}
    closeIdleConnections() {}
  }

  // Headers become available before the body finishes. Requests still run in turn because the
  // AsyncLocalStorage shim keeps request context until finish/close; streaming does not relax that rule.
  function dispatchStream(server, request, { signal } = {}) {
    let resolveHead, rejectHead
    const head = new Promise((resolve, reject) => { resolveHead = resolve; rejectHead = reject })
    const queued = performance.now()
    let response
    const abort = () => {
      const error = new Error('The request was cancelled')
      rejectHead(error)
      response?.destroy(error)
    }
    signal?.addEventListener('abort', abort, { once: true })
    if (signal?.aborted) abort()
    const run = () => new Promise((complete) => {
      if (signal?.aborted) return complete()
      beforeRequest()
      response = serve(server, request, { resolve: resolveHead, reject: rejectHead, complete, queued })
    })
    const result = queue.then(run, run)
    queue = result.finally(() => {
      signal?.removeEventListener('abort', abort)
    })
    return head
  }

  // One request through a server's handler: its head goes to `resolve` once written, `complete` runs when it's done.
  // Answers the ServerResponse.
  function serve(server, request, { resolve, reject, complete = () => {}, queued = performance.now() }) {
    const started = performance.now()
    const incoming = new IncomingMessage(request)
    const timing = { queueMS: Math.round(started - queued), handlerMS: 0, headersMS: 0 }
    const response = new ServerResponse(incoming, true)
    response.once('headers', () => {
      timing.headersMS = Math.round(performance.now() - started)
      resolve({
        status: response.statusCode,
        statusText: response.statusMessage || STATUS_CODES[response.statusCode] || '',
        headers: response.getHeaders(), body: response.body, timing,
      })
    })
    response.once('error', reject)
    response.once('finish', () => { timing.handlerMS = Math.round(performance.now() - started); complete() })
    response.once('close', () => {
      if (!response.writableFinished) {
        incoming.aborted = true
        incoming.emit('aborted')
        reject(new Error('Response closed before headers'))
      }
      complete()
    })
    try { server.emit('request', incoming, response) }
    catch (error) { response.destroy(error) }
    return response
  }

  // Compatibility for callers that need the complete response (tests and native adapters).
  async function dispatch(server, request) {
    const started = performance.now()
    const response = await dispatchStream(server, request)
    const reader = response.body.getReader()
    const chunks = []
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(Buffer.from(value))
    }
    return { ...response, body: Buffer.concat(chunks), timing: { ...response.timing,
      handlerMS: Math.round(performance.now() - started) - response.timing.queueMS } }
  }

  // A WebSocket upgrade for a server, as Node gives it: `upgrade` listeners get the request, the socket and no
  // head. Answers { receive(bytes), close() } for the other side, or null when nothing listens for upgrades.
  function upgrade(server, request, { send, closed }) {
    if (!server.listenerCount('upgrade')) return null
    let ended = false
    const socket = new UpgradedSocket({ send, closed: () => !ended && ((ended = true), closed()) })
    server.emit('upgrade', new IncomingMessage({ ...request, body: null, socket }), socket, Buffer.alloc(0))
    return {
      receive: (bytes) => socket.push(Buffer.from(bytes)),
      close: () => socket.destroy(),
    }
  }

  return {
    module: {
      STATUS_CODES,
      METHODS,
      IncomingMessage,
      ServerResponse,
      Server: callable(Server),
      createServer: (options, handler) => new Server(options, handler),
      Agent: callable(Agent),
      globalAgent: new Agent({ keepAlive: true }),
      ClientRequest,
      ...clientFor('http:', local),
      maxHeaderSize: 16384,
      validateHeaderName: () => {},
      validateHeaderValue: () => {},
    },
    servers,
    freePort,
    dispatch,
    dispatchStream,
    upgrade,
  }
}
