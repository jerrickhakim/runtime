// The Service Worker for test/browse.html: every request the page's frame makes (the app's pages, its
// /_next/static files, the router's RSC fetches) goes over a BroadcastChannel to the host page, which hands
// it to Next running in the runtime's worker. The harness's own files (/test, /dist, /__test, the runtime's routes)
// go to the network. It sits at the root so its scope can be the whole origin.
const channel = new BroadcastChannel('repogo-next')
const waiting = new Map() // id → resolve
let nextId = 0

channel.onmessage = ({ data }) => {
  waiting.get(data.id)?.(data.response)
  waiting.delete(data.id)
}

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== location.origin || /^\/(test|dist|__repogo|__test|browse-sw\.js)/.test(url.pathname)) return
  event.respondWith(forward(event.request, url))
})

async function forward(request, url) {
  const id = nextId++
  const body = request.method === 'GET' || request.method === 'HEAD' ? null : await request.arrayBuffer()
  // The browser keeps Host out of a request's headers; Next reads it.
  const headers = { ...Object.fromEntries(request.headers), host: url.host }
  const response = await new Promise((resolve) => {
    waiting.set(id, resolve)
    channel.postMessage({ id, request: { method: request.method, url: url.pathname + url.search, headers, body } })
  })
  if (response.error) return new Response(response.error, { status: 502, headers: { 'content-type': 'text/plain' } })
  const out = new Headers()
  for (const [name, value] of response.headers) out.append(name, value)
  const empty = request.method === 'HEAD' || [101, 204, 205, 304].includes(response.status)
  return new Response(empty ? null : response.body, { status: response.status, statusText: response.statusText, headers: out })
}
