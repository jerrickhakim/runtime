// Requests the runtime's server code makes to other sites. WebKit holds a worker's fetch to CORS,
// which a server never is, and most sites refuse it (Google Fonts refuses Next's font request), so these go to
// the app, which makes them with URLSession: `/__repogo/node/fetch`, the request's body as the body and the
// rest in `x-repogo-fetch` (base64 JSON). The app answers 200 with the site's status, address and headers in
// `x-repogo-fetch` and its body as the body; without that header, the request couldn't be made.
import { Buffer } from './buffer.js'

// Statuses whose response has no body.
const NO_BODY = new Set([101, 103, 204, 205, 304])

// Whether a request goes to another site than the worker's own.
export function isOtherSite(input) {
  if (typeof location === 'undefined') return false
  const url = new URL(input instanceof Request ? input.url : String(input), location.href)
  return url.origin !== location.origin && (url.protocol === 'http:' || url.protocol === 'https:')
}

// fetch for other sites, through the app. `fetch` is WebKit's own; `token` proves the request is this runtime's.
export function outbound(fetch, token) {
  return async (input, init = {}) => {
    const request = input instanceof Request ? input : null
    const url = new URL(request ? request.url : String(input), location.href).href
    const method = (init.method ?? request?.method ?? 'GET').toUpperCase()
    // Headers as given: a Request would drop the ones a browser keeps for itself, like user-agent.
    const headers = new Headers(init.headers ?? request?.headers)
    let body = null
    if (method !== 'GET' && method !== 'HEAD') {
      const source = init.body ?? (request ? await request.arrayBuffer() : null)
      if (source != null) {
        // Strings, bytes, forms and streams become bytes as fetch would send them, with their content type.
        const encoded = new Response(source)
        body = new Uint8Array(await encoded.arrayBuffer())
        const type = encoded.headers.get('content-type')
        if (type && !headers.has('content-type')) headers.set('content-type', type)
      }
    }
    const described = { method, url, headers: [...headers], redirect: init.redirect ?? request?.redirect ?? 'follow' }
    const answer = await fetch('/__repogo/node/fetch', {
      method: 'POST',
      body,
      signal: init.signal ?? request?.signal,
      headers: { 'x-repogo-fetch-token': token, 'x-repogo-fetch': Buffer.from(JSON.stringify(described)).toString('base64') },
    })
    const field = answer.headers.get('x-repogo-fetch')
    if (!field) throw new TypeError(await answer.text())
    const site = JSON.parse(Buffer.from(field, 'base64').toString())
    if (described.redirect === 'error' && site.status >= 300 && site.status < 400) throw new TypeError('unexpected redirect')
    const response = new Response(NO_BODY.has(site.status) || method === 'HEAD' ? null : await answer.arrayBuffer(),
      { status: site.status, statusText: site.statusText, headers: site.headers })
    Object.defineProperties(response, { url: { value: site.url }, redirected: { value: site.redirected } })
    return response
  }
}
