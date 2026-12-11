// The Service Worker on a session's origin (session.js registers it): every request a page of the origin makes
// (the app's pages, /_next files, the router's RSC fetches) goes to the session page over a MessagePort of its
// own, which hands it to the runtime with repogoStreamOpen. Bodies travel as bytes; the response's are moved, not
// copied. The runtime's own routes (/__repogo/) go to the network.
const sessionPath = '/__repogo/node/runtime/session.html'
// How long a page's body may go without a byte once its headers came. Streamed pages pause while a server
// component waits; a minute of nothing is a stalled response.
const PAGE_IDLE_MS = 60000
// The embedder policy an isolated session's pages carry (below). Chromium-based browsers say Chrome/ in their
// user agent (Edge, Opera and Brave too); Chrome on iOS says CriOS and is WebKit underneath.
const COEP = /Chrome\/|Chromium\//.test(self.navigator.userAgent) ? 'credentialless' : 'require-corp'

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== location.origin || url.pathname.startsWith('/__repogo/')) return
  event.respondWith(forward(event.request, url).catch((error) => new Response(
    event.request.method === 'HEAD' ? null : String(error?.message ?? error),
    { status: 500, headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
  )))
})

async function forward(request, url) {
  const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const session = clients.find((client) => new URL(client.url).pathname === sessionPath)
  if (!session) {
    return new Response('<!doctype html><title>No session</title><p>Nothing is running on this origin: its session has ended.</p>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  }

  const body = request.method === 'GET' || request.method === 'HEAD' ? null : new Uint8Array(await request.arrayBuffer())
  // The browser keeps Host out of a request's headers, and Next reads it. Without Accept-Encoding Next doesn't
  // compress: a response made here is never decompressed.
  const headers = { ...Object.fromEntries(request.headers), host: url.host }
  delete headers['accept-encoding']
  const { port1, port2 } = new MessageChannel()
  let controller, pullDone, resolveHead, rejectHead, closed = false
  const head = new Promise((resolve, reject) => { resolveHead = resolve; rejectHead = reject })
  const cleanup = () => { closed = true; clearTimeout(timeout); clearTimeout(idle); request.signal.removeEventListener('abort', abort); port1.close() }
  const cancel = () => { port1.postMessage({ type: 'cancel' }); cleanup(); pullDone?.() }
  const abort = () => {
    const error = new Error('Request aborted')
    rejectHead(error)
    controller.error(error)
    cancel()
  }
  const bodyStream = new ReadableStream({
    start(value) { controller = value },
    pull() { return new Promise((resolve) => { pullDone = resolve; port1.postMessage({ type: 'pull' }) }) },
    cancel,
  }, { highWaterMark: 0 })
  const timeout = setTimeout(() => {
    const error = new Error('Runtime response headers timed out')
    rejectHead(error)
    controller.error(error)
    cancel()
  }, 120000)
  // A page's body that stops coming ends the load, so the frame finishes (and the preview can say so) instead of
  // waiting forever. Only for pages: an API's stream, an event stream or a long poll may go quiet on purpose.
  let idle = null
  const quiet = () => {
    if (request.mode !== 'navigate') return
    clearTimeout(idle)
    idle = setTimeout(() => {
      controller.error(new Error(`The page stopped coming: nothing for ${PAGE_IDLE_MS / 1000} s`))
      cancel()
    }, PAGE_IDLE_MS)
  }
  request.signal.addEventListener('abort', abort, { once: true })
  port1.onmessage = ({ data }) => {
    if (closed) return
    if (data.type === 'headers') { clearTimeout(timeout); resolveHead(data); quiet(); return }
    if (data.type === 'chunk') { controller.enqueue(data.body); quiet() }
    if (data.type === 'end') { controller.close(); cleanup() }
    if (data.type === 'error') {
      const error = new Error(data.error)
      rejectHead(error)
      controller.error(error)
      cleanup()
    }
    const done = pullDone
    pullDone = null
    done?.()
  }
  session.postMessage({ type: 'request', request: { method: request.method, url: url.pathname + url.search, headers, body } },
    body ? [port2, body.buffer] : [port2])
  if (request.signal.aborted) abort()
  const response = await head

  const out = new Headers()
  for (const [name, value] of response.headers) {
    const key = name.toLowerCase()
    if (['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive', 'x-frame-options'].includes(key)) continue
    out.append(name, key === 'content-security-policy' ? framable(value) : value)
  }
  // In a cross-origin isolated session (session.js says), the app's pages carry the headers that let an isolated
  // page frame them: credentialless where the browser has it, so a page's cross-origin images and fonts still load,
  // without cookies. WebKit doesn't: Safari 27.3 blocks a framed page that says credentialless ("Navigation was
  // blocked by Cross-Origin-Embedder-Policy") and the preview waits on its loader forever, so WebKit (Safari, and
  // every browser on iOS) gets require-corp.
  if (response.isolated) {
    out.set('Cross-Origin-Embedder-Policy', COEP)
    out.set('Cross-Origin-Resource-Policy', 'cross-origin')
  }
  if ([101, 204, 205, 304].includes(response.status) || request.method === 'HEAD') {
    await bodyStream.cancel()
    return new Response(null, { status: response.status, statusText: response.statusText, headers: out })
  }
  const stream = out.get('content-type')?.startsWith('text/html') ? bodyStream.pipeThrough(pageScripts()) : bodyStream
  return new Response(stream, { status: response.status, statusText: response.statusText, headers: out })
}

// A WebSocket to the page's own origin can't reach the worker's server as a real one: nothing listens on this origin,
// and a Service Worker never sees one. The page gets one that goes through the session page instead (session.js, over
// the `repogo-sockets` channel): a dev server's HMR (Next's /_next/hmr, Vite's `vite-hmr` protocol), so Next's own
// client hears its rebuilds and updates the page in place, and the app's own (ws, socket.io). If the server takes no
// upgrade, an HMR socket opens and stays quiet, and edits show on reload; the app's fails as a browser's would, with
// `error` and a 1006 close. A socket to another origin is the browser's. The page framing it hears `repogo-hmr` once
// Next's socket has its first message, or Vite's opens.
const pageSockets = `<script>(() => {
  const Native = WebSocket
  const channel = new BroadcastChannel('repogo-sockets')
  const answers = new Map()
  // The open Next socket's last \`sync\` hash, and how to hand its page a message.
  let latest = null
  // An edit saved while the page hydrated was built before the page had a socket, and Next's client applies a
  // rebuild only on the messages that follow one (\`built\` for client modules, \`serverComponentChanges\` for
  // the rest), not on the \`sync\` a new socket gets. The page framing it asks for them (\`repogo-hmr-catch-up\`).
  // The router takes them only once it's running: Next's dev build sets \`window.nd\` then, which a page still
  // hydrating (WebKit's are slower) doesn't have yet, so this waits for it, up to 30 s.
  addEventListener('message', ({ source, data }) => {
    if (source !== parent || data?.type !== 'repogo-hmr-catch-up') return
    const started = Date.now()
    const catchUp = () => {
      if (!latest?.hash || !window.nd) return Date.now() - started < 30000 && setTimeout(catchUp, 100)
      for (const message of [{ type: 'built', hash: latest.hash, errors: [], warnings: [] }, { type: 'serverComponentChanges' }]) {
        latest.fire(new MessageEvent('message', { data: JSON.stringify(message), origin: location.origin }))
      }
    }
    catchUp()
  })
  channel.onmessage = ({ data }) => answers.get(data?.socket)?.(data)
  addEventListener('pagehide', () => { for (const socket of answers.keys()) channel.postMessage({ type: 'close', socket }) })
  const reportHMR = () => {
    if (parent !== window) parent.postMessage({ type: 'repogo-hmr', connected: true }, location.ancestorOrigins?.[0] ?? '*')
  }
  window.WebSocket = function (url, protocols) {
    const hmr = /\\/_next\\/(webpack-)?hmr/.test(String(url)) || [protocols].flat().includes('vite-hmr')
    if (!hmr && new URL(url, location.href).host !== location.host) return new Native(url, protocols)
    const id = crypto.randomUUID()
    const socket = new EventTarget()
    const fire = (event) => socket.dispatchEvent(event)
    Object.assign(socket, { url: String(url), readyState: 0, protocol: '', extensions: '', binaryType: 'blob', bufferedAmount: 0,
      send(data) {
        if (socket.readyState !== 1 || !answers.has(id)) return
        if (ArrayBuffer.isView(data)) data = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
        channel.postMessage({ type: 'send', socket: id, data })
      },
      close(code, reason) {
        if (socket.readyState >= 2) return
        socket.readyState = 2
        if (answers.has(id)) return channel.postMessage({ type: 'close', socket: id, code, reason })
        socket.readyState = 3
        fire(new CloseEvent('close', { code: 1000 }))
      } })
    for (const name of ['open', 'message', 'close', 'error']) {
      let handler = null
      Object.defineProperty(socket, 'on' + name, { get: () => handler, set(next) {
        if (handler) socket.removeEventListener(name, handler)
        handler = next
        if (next) socket.addEventListener(name, next)
      } })
    }
    const quiet = () => {
      answers.delete(id)
      if (socket.readyState === 0) { socket.readyState = 1; fire(new Event('open')) }
    }
    const refused = () => {
      answers.delete(id)
      socket.readyState = 3
      fire(new Event('error'))
      fire(new CloseEvent('close', { code: 1006, wasClean: false }))
    }
    const failed = hmr ? quiet : refused
    // No session page answering (it ended): an HMR socket stays quiet, as before.
    const waiting = setTimeout(failed, 10000)
    answers.set(id, (message) => {
      if (message.type === 'failed') { clearTimeout(waiting); return failed() }
      if (message.type === 'open') {
        clearTimeout(waiting)
        Object.assign(socket, { readyState: 1, protocol: message.protocol })
        fire(new Event('open'))
        // Vite's client applies its updates as they come; Next's reports once it has its first message.
        if ([protocols].flat().includes('vite-hmr')) reportHMR()
      }
      if (message.type === 'message') {
        const data = typeof message.data === 'string' || socket.binaryType === 'arraybuffer' ? message.data : new Blob([message.data])
        fire(new MessageEvent('message', { data, origin: location.origin }))
        if (typeof message.data === 'string' && message.data.startsWith('{"type":"sync"')) {
          try { latest = { hash: JSON.parse(message.data).hash, fire } } catch {}
          reportHMR()
        }
      }
      if (message.type === 'close') {
        answers.delete(id)
        socket.readyState = 3
        fire(new CloseEvent('close', { code: message.code, reason: message.reason, wasClean: message.code !== 1006 }))
      }
    })
    channel.postMessage({ type: 'open', socket: id, url: new URL(url, location.href).href, protocols: [protocols].flat().filter(Boolean) })
    return socket
  }
  Object.assign(window.WebSocket, { CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3 })
})()</script>`

// A framed page tells the page framing it where it is, so an editor's address bar can follow it: `repogo-location`
// with `href`, `title` and `kind`, which is `load` (a page loaded), `push` or `replace` (the app's router moved),
// `pop` (back or forward) or `title` (only the title changed). `repogo-history` with `delta` goes back or forward.
// `repogo-content-ready` lets the parent reveal streamed HTML without waiting for the page's load event.
const locationReport = `<script>(() => {
  if (window.parent === window) return
  const parentOrigin = location.ancestorOrigins?.[0] ?? '*'
  // The load event waits for the whole streamed response. Reveal the preview when its shell arrives instead.
  const content = new MutationObserver(() => {
    if (!document.body || ![...document.body.childNodes].some(node =>
      node.nodeType === 3 ? node.textContent.trim() : node.nodeType === 1 && !/^(SCRIPT|STYLE|LINK|TEMPLATE)$/.test(node.nodeName))) return
    content.disconnect()
    parent.postMessage({ type: 'repogo-content-ready' }, parentOrigin)
  })
  content.observe(document, { childList: true, subtree: true })
  addEventListener('pagehide', () => content.disconnect(), { once: true })
  let last = ''
  const send = (kind) => {
    const key = location.href + '\\n' + document.title
    if (kind === 'title' && key === last) return
    last = key
    parent.postMessage({ type: 'repogo-location', kind, href: location.href, title: document.title }, parentOrigin)
  }
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name]
    history[name] = function (...args) {
      const before = location.href
      const result = original.apply(this, args)
      // Next replaces its state on every render; only a new address is news.
      if (name === 'pushState' || location.href !== before) send(name === 'pushState' ? 'push' : 'replace')
      return result
    }
  }
  addEventListener('popstate', () => send('pop'))
  const loaded = performance.getEntriesByType('navigation')[0]?.type
  send(loaded === 'back_forward' ? 'pop' : loaded === 'reload' ? 'replace' : 'load')
  addEventListener('DOMContentLoaded', () => {
    send('title')
    new MutationObserver(() => send('title')).observe(document.head, { subtree: true, childList: true, characterData: true })
  })
  addEventListener('message', ({ source, data }) => {
    if (source === parent && data?.type === 'repogo-history') history.go(data.delta)
  })
})()</script>`

// Buffer only the opening tag, not the response. Decoding across chunks preserves split UTF-8 characters.
function pageScripts() {
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let prefix = '', injected = false
  const hasContent = () => /<(?!html[\s>]|head[\s>])[a-z][\w-]*[\s>]/i.test(prefix)
  const inject = (controller, final = false) => {
    const head = /<head(?:\s[^>]*)?>/i.exec(prefix)
    if (!head && !final && prefix.length < 16384 && !hasContent()) return
    const at = head ? head.index + head[0].length : /^<!doctype[^>]*>/i.exec(prefix)?.[0].length ?? 0
    controller.enqueue(encoder.encode(prefix.slice(0, at) + pageSockets + locationReport + prefix.slice(at)))
    prefix = ''
    injected = true
  }
  return new TransformStream({
    transform(bytes, controller) {
      if (injected) { controller.enqueue(encoder.encode(decoder.decode(bytes, { stream: true }))); return }
      prefix += decoder.decode(bytes, { stream: true })
      if (/<head(?:\s[^>]*)?>/i.test(prefix) || prefix.length >= 16384 || hasContent()) {
        inject(controller)
      }
    },
    flush(controller) {
      prefix += decoder.decode()
      if (!injected) inject(controller, true)
      else if (prefix) controller.enqueue(encoder.encode(prefix))
    },
  })
}

// The app's pages show in the editor's preview, which is a frame: what forbids framing them (X-Frame-Options, and CSP's
// frame-ancestors) is for where the app is deployed, and is left out here, as other online editors leave it out.
// tailwind-nextjs-starter-blog sends X-Frame-Options: DENY with every page.
function framable(policy) {
  return policy.split(';').filter((directive) => !/^\s*frame-ancestors\b/i.test(directive)).join(';')
}
