// The session page's side of @repogo/runtime (session.html, framed by the SDK on the session's origin). It asks
// the page framing it for a port, repeating until answered (the page may not listen yet), and each ask carries
// this load's id so the page answers once. Over the port come calls, `{ id, type, ... }`, each one of host.js's
// page functions, the same ones Swift calls in the app: answered with `{ type: 'done', id, result }` or
// `{ type: 'done', id, error, code }`. host.js's events (`log`, `spawn`, `exit`, `change`, `processOutput` and
// `processExit` for the processes `exec` starts, `terminalOutput` and `terminalExit` for terminals) go back as
// `{ type: 'event', event, detail }`. `spawn` also registers sw.js, which sends this origin's requests here, so a
// frame of the origin shows the running app. The server answering for the runtime's folder must send
// `Service-Worker-Allowed: /` with sw.js, since its scope is the whole origin.
const load = crypto.randomUUID()
let port = null

const calls = {
  mount: ({ source }) => window.repogoMount(source),
  spawn: async ({ name, args, env, directory, fetchToken = null }) => {
    await navigator.serviceWorker.register('/__repogo/node/runtime/sw.js', { scope: '/' })
    await navigator.serviceWorker.ready
    return window.repogoSpawn(name, args, env, directory, fetchToken)
  },
  fs: async ({ op, path, options }) => {
    const value = await window.repogoFS(op, path, options)
    return value instanceof Uint8Array ? { result: value, transfer: [value.buffer] } : value
  },
  changed: () => window.repogoChanged(),
  exec: ({ name, args, env, directory, fetchToken = null, process = null }) => window.repogoExec(name, args, env, directory, fetchToken, process),
  kill: ({ process, code }) => window.repogoExecKill(process, code),
  terminalOpen: ({ terminal, options }) => window.repogoTerminalOpen(terminal, options),
  terminalInput: ({ terminal, data }) => window.repogoTerminalInput(terminal, data),
  terminalResize: ({ terminal, cols, rows }) => window.repogoTerminalResize(terminal, cols, rows),
  terminalClose: ({ terminal }) => window.repogoTerminalClose(terminal),
  stop: () => window.repogoStop(),
}

async function answer(data) {
  const call = calls[data.type]
  if (!call) return port.postMessage({ type: 'done', id: data.id, error: `No call named ${data.type}`, code: 'unsupported' })
  try {
    const value = await call(data)
    if (value?.transfer) return port.postMessage({ type: 'done', id: data.id, result: value.result }, value.transfer)
    port.postMessage({ type: 'done', id: data.id, result: value })
  } catch (error) {
    port.postMessage({ type: 'done', id: data.id, error: error.message, code: error.code })
  }
}

addEventListener('message', function onSession(event) {
  if (event.source !== window.parent || event.data?.type !== 'repogo-session' || event.data.load !== load || !event.ports[0]) return
  removeEventListener('message', onSession)
  clearInterval(asking)
  port = event.ports[0]
  port.onmessage = ({ data }) => answer(data)
  const forward = (event) => (detail) => port.postMessage({ type: 'event', event, detail })
  window.repogoOn = { ...window.repogoOn, log: forward('log'), spawn: forward('spawn'), exit: forward('exit'), change: forward('change'),
    processOutput: forward('processOutput'), processExit: forward('processExit'),
    terminalOutput: forward('terminalOutput'), terminalExit: forward('terminalExit') }
})

// sw.js sends each request for the origin here with a port for the answer: the headers, then a chunk of the body
// each time it pulls one (repogoStreamRead), as bytes, moved. `isolated` tells it this page is cross-origin isolated
// (framed by an isolated page that allows it), so the app's pages must be embeddable there too.
navigator.serviceWorker.onmessage = async ({ data, ports: [reply] }) => {
  if (data?.type !== 'request' || !reply) return
  const abort = new AbortController()
  let stream = null
  reply.onmessage = async ({ data }) => {
    if (data.type === 'cancel') {
      abort.abort()
      if (stream !== null) window.repogoStreamCancel(stream).catch(() => {})
      reply.close()
    }
    if (data.type === 'pull' && stream !== null) {
      try {
        const read = await window.repogoStreamRead(stream, { binary: true })
        reply.postMessage(read.done ? { type: 'end' } : { type: 'chunk', body: read.body }, read.done ? [] : [read.body.buffer])
        if (read.done) reply.close()
      } catch (error) {
        reply.postMessage({ type: 'error', error: String(error?.message ?? error) })
        reply.close()
      }
    }
  }
  try {
    const response = await window.repogoStreamOpen(data.request, { binary: true, signal: abort.signal })
    if (abort.signal.aborted) return window.repogoStreamCancel(response.stream).catch(() => {})
    stream = response.stream
    reply.postMessage({ type: 'headers', status: response.status, statusText: response.statusText,
      headers: response.headers, isolated: self.crossOriginIsolated })
  } catch (error) {
    reply.postMessage({ type: 'error', error: String(error?.message ?? error) })
    reply.close()
  }
}

// A page's WebSockets to the server (Next's HMR at /_next/hmr, Vite's), which a Service Worker can't see: sw.js
// gives the page a WebSocket that asks here over the origin's `repogo-sockets` channel, and this speaks the
// protocol to the worker's server as a browser would (repogoSocketOpen): the upgrade, then frames, masked going
// in, and host.js's `socket` event out. The page hears `open` (or `failed`, when the server takes no upgrade),
// `message` and `close`.
const sockets = new Map() // socket id → { pending bytes, upgraded, the message's fragments so far }
const channel = new BroadcastChannel('repogo-sockets')
const toPage = (message) => channel.postMessage(message)
const encoder = new TextEncoder()
const decoder = new TextDecoder()

channel.onmessage = async ({ data }) => {
  if (data?.type === 'open') {
    const url = new URL(data.url, location.href)
    const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
    const headers = { host: location.host, origin: location.origin, upgrade: 'websocket', connection: 'Upgrade',
      'sec-websocket-key': key, 'sec-websocket-version': '13' }
    if (data.protocols?.length) headers['sec-websocket-protocol'] = data.protocols.join(', ')
    sockets.set(data.socket, { pending: new Uint8Array(0), upgraded: false, fragments: [], opcode: 0 })
    const opened = await window.repogoSocketOpen(data.socket, { method: 'GET', url: url.pathname + url.search, headers })
      .catch(() => false)
    if (!opened && sockets.delete(data.socket)) toPage({ type: 'failed', socket: data.socket })
  }
  const state = sockets.get(data?.socket)
  if (!state) return
  if (data.type === 'send') {
    const text = typeof data.data === 'string'
    const bytes = text ? encoder.encode(data.data) : new Uint8Array(data.data)
    window.repogoSocketSend(data.socket, frame(text ? 1 : 2, bytes))
  }
  if (data.type === 'close') {
    const code = data.code ?? 1000
    const reason = encoder.encode(data.reason ?? '')
    window.repogoSocketSend(data.socket, frame(8, new Uint8Array([code >> 8, code & 255, ...reason])))
    window.repogoSocketClose(data.socket)
  }
}

window.repogoOn = { ...window.repogoOn, socket: ({ socket, bytes, closed }) => {
  const state = sockets.get(socket)
  if (!state) return
  if (closed) {
    sockets.delete(socket)
    return toPage(state.upgraded ? { type: 'close', socket, code: 1006, reason: '' } : { type: 'failed', socket })
  }
  state.pending = concat(state.pending, bytes)
  if (!state.upgraded) {
    const end = indexOfHeadEnd(state.pending)
    if (end < 0) return
    const head = decoder.decode(state.pending.subarray(0, end))
    state.pending = state.pending.slice(end + 4)
    if (!/^HTTP\/1\.1 101/.test(head)) {
      sockets.delete(socket)
      window.repogoSocketClose(socket)
      return toPage({ type: 'failed', socket })
    }
    state.upgraded = true
    toPage({ type: 'open', socket, protocol: /^sec-websocket-protocol:\s*(.*)$/im.exec(head)?.[1].trim() ?? '' })
  }
  for (const { fin, opcode, payload } of frames(state)) {
    if (opcode === 9) window.repogoSocketSend(socket, frame(10, payload))
    if (opcode === 8) {
      sockets.delete(socket)
      window.repogoSocketSend(socket, frame(8, payload.subarray(0, 2)))
      window.repogoSocketClose(socket)
      const code = payload.length >= 2 ? (payload[0] << 8) | payload[1] : 1005
      return toPage({ type: 'close', socket, code, reason: decoder.decode(payload.subarray(2)) })
    }
    if (opcode > 2) continue
    if (opcode) state.opcode = opcode
    state.fragments.push(payload)
    if (!fin) continue
    const whole = state.fragments.length === 1 ? state.fragments[0] : state.fragments.reduce(concat)
    state.fragments = []
    toPage({ type: 'message', socket, data: state.opcode === 1 ? decoder.decode(whole) : whole.buffer })
  }
} }

// The server's whole frames in the bytes so far, unmasked; a partial one stays pending.
function frames(state) {
  const bytes = state.pending
  const found = []
  let at = 0
  for (;;) {
    if (bytes.length - at < 2) break
    let length = bytes[at + 1] & 0x7f
    let offset = at + 2
    if (length === 126) {
      if (bytes.length < offset + 2) break
      length = (bytes[offset] << 8) | bytes[offset + 1]
      offset += 2
    } else if (length === 127) {
      if (bytes.length < offset + 8) break
      length = Number(new DataView(bytes.buffer, bytes.byteOffset + offset, 8).getBigUint64(0))
      offset += 8
    }
    const mask = bytes[at + 1] & 0x80 ? bytes.slice(offset, offset + 4) : null
    if (mask) offset += 4
    if (bytes.length < offset + length) break
    const payload = bytes.slice(offset, offset + length)
    if (mask) for (let index = 0; index < payload.length; index++) payload[index] ^= mask[index % 4]
    found.push({ fin: Boolean(bytes[at] & 0x80), opcode: bytes[at] & 0x0f, payload })
    at = offset + length
  }
  state.pending = bytes.slice(at)
  return found
}

// One whole frame from the page, masked as a client's must be.
function frame(opcode, payload) {
  const length = payload.length
  const head = length < 126 ? 2 : length < 65536 ? 4 : 10
  const out = new Uint8Array(head + 4 + length)
  out[0] = 0x80 | opcode
  if (length < 126) out[1] = 0x80 | length
  else if (length < 65536) { out[1] = 0x80 | 126; out[2] = length >> 8; out[3] = length & 255 }
  else { out[1] = 0x80 | 127; new DataView(out.buffer).setBigUint64(2, BigInt(length)) }
  const mask = crypto.getRandomValues(new Uint8Array(4))
  out.set(mask, head)
  for (let index = 0; index < length; index++) out[head + 4 + index] = payload[index] ^ mask[index % 4]
  return out
}

function concat(a, b) {
  const out = new Uint8Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}

function indexOfHeadEnd(bytes) {
  for (let index = 0; index + 3 < bytes.length; index++) {
    if (bytes[index] === 13 && bytes[index + 1] === 10 && bytes[index + 2] === 13 && bytes[index + 3] === 10) return index
  }
  return -1
}

// Nothing secret in the ask: the page decides whether to answer.
const ask = () => window.parent.postMessage({ type: 'repogo-session-ready', load }, '*')
const asking = window.parent === window ? null : setInterval(ask, 250)
if (asking) ask()
