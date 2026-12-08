// The server side of a session's requests to other sites, for the origin a session runs on. A browser holds the
// runtime's fetch to CORS, which a server never is, and most sites refuse it (Google Fonts refuses Next's font
// request). With `boot({ origin, outbound: true })`, the runtime posts each such request to /__repogo/node/fetch on
// its own origin instead, and this handler makes it: the same protocol RepoGo's app answers with URLSession
// (Sources/WebRuntime/NodeOutbound.swift, packages/node/src/outbound.js). The request's body is the body; its method,
// address, headers and redirect mode are in `x-repogo-fetch` (base64 JSON). The answer is 200 with the site's status,
// address and headers in `x-repogo-fetch` and its body as the body; without that header (400, 403, 502), the
// request couldn't be made, and the runtime throws Node's "fetch failed" with the text.
//
// The route is public, so it isn't an open proxy: `authorize` decides who may use it, and addresses inside the
// server's network (localhost, private ranges, cloud metadata) are refused, at every redirect. The host's own
// cookies and Authorization aren't forwarded: only the headers the runtime's code set go out, and any `headers`
// adds for a site (an API key the runtime's code never sees).

/** Where the runtime sends its requests to other sites, on the session's origin. */
export const FETCH_PATH = '/__repogo/node/fetch'

export interface FetchHandlerOptions {
  /**
   * Whether this request may be made: `request` is the runtime's (its `x-repogo-fetch-token` header is the token
   * given to `boot`'s `outbound`, and the host's cookies come with it), `url` the site it asks for. Required: check
   * your user, or limit the hosts. `() => true` makes the route a proxy anyone can use for any public site.
   */
  authorize: (request: Request, url: URL) => boolean | Promise<boolean>
  /** The largest request body taken, in bytes; 10 MB by default. */
  maxBodyBytes?: number
  /** Makes the request to the site; the server's fetch by default. */
  fetch?: typeof fetch
  /**
   * The addresses a hostname resolves to, checked before each request; node:dns by default, where there is one.
   * Without it only the hostname itself is checked (an IP address, `localhost`).
   */
  lookup?: (hostname: string) => Promise<string[]>
  /**
   * Headers to add to a request, for the site it's about to go to: a secret the runtime's code never sees, say
   * `x-api-key` for one API. Asked again at each redirect, with the new address, so a secret for one site doesn't
   * follow a redirect to another. What it returns replaces the runtime's headers of the same names; `headers` are
   * the runtime's own, `request` the one that reached the server (its cookies, to find your user).
   */
  headers?: (outgoing: { url: URL; headers: Headers; request: Request }) => HeadersInit | undefined | Promise<HeadersInit | undefined>
}

interface Described {
  method: string
  url: string
  headers: [string, string][]
  redirect: 'follow' | 'manual' | 'error'
}

// Headers the server's fetch sets itself, and ones that describe bytes it has already decoded.
const REQUEST_MANAGED = new Set(['host', 'content-length', 'connection', 'accept-encoding', 'transfer-encoding'])
const RESPONSE_DECODED = new Set(['content-encoding', 'content-length', 'transfer-encoding', 'connection'])
const REDIRECTS = new Set([301, 302, 303, 307, 308])
const MAX_REDIRECTS = 20

/** A handler for POST /__repogo/node/fetch: mount it on the session's origin, beside the runtime's folder. */
export function createFetchHandler(options: FetchHandlerOptions): (request: Request) => Promise<Response> {
  const { authorize, maxBodyBytes = 10 * 1024 * 1024 } = options
  const send = options.fetch ?? ((input, init) => fetch(input, init))
  const lookup = options.lookup ?? nodeLookup

  return async (request) => {
    if (request.method !== 'POST') return failure(405, 'Method not allowed')
    const described = readDescribed(request.headers.get('x-repogo-fetch'))
    if (!described) return failure(400, 'The request to make was unreadable')
    let url = new URL(described.url)
    if (!(await authorize(request, url))) return failure(403, `This server doesn't make requests to ${url.host} for this page`)

    const method = described.method.toUpperCase()
    let body: Uint8Array<ArrayBuffer> | null = null
    if (method !== 'GET' && method !== 'HEAD') {
      const declared = Number(request.headers.get('content-length') ?? 0)
      if (declared > maxBodyBytes) return failure(413, `The request's body is over ${maxBodyBytes} bytes`)
      body = new Uint8Array(await request.arrayBuffer())
      if (body.byteLength > maxBodyBytes) return failure(413, `The request's body is over ${maxBodyBytes} bytes`)
      if (body.byteLength === 0) body = null
    }
    const headers = new Headers()
    for (const [name, value] of described.headers) {
      if (!REQUEST_MANAGED.has(name.toLowerCase())) headers.append(name, value)
    }

    // Redirects are followed here, one at a time, so each address is checked before it's asked.
    let current = { method, body }
    let redirected = false
    try {
      for (let hop = 0; ; hop++) {
        const refused = await refusedAddress(url, lookup)
        if (refused) return failure(403, refused)
        const sent = await withAdded(headers, url, request, options.headers)
        const answer = await send(url, { method: current.method, headers: sent, body: current.body, redirect: 'manual', signal: request.signal })
        const location = answer.headers.get('location')
        if (described.redirect !== 'follow' || !REDIRECTS.has(answer.status) || !location) {
          return respond(answer, url, redirected, current.method)
        }
        await answer.body?.cancel()
        if (hop === MAX_REDIRECTS) return failure(502, 'Too many redirects')
        const next = new URL(location, url)
        if (next.protocol !== 'http:' && next.protocol !== 'https:') return failure(502, `A redirect to ${next.protocol} isn't followed`)
        // As fetch does: credentials meant for one site don't follow a redirect to another.
        if (next.origin !== url.origin) {
          headers.delete('authorization')
          headers.delete('proxy-authorization')
        }
        url = next
        redirected = true
        // As fetch does: 303, and 301 or 302 after a POST, become a GET without a body.
        if (answer.status === 303 ? current.method !== 'HEAD' : (answer.status === 301 || answer.status === 302) && current.method === 'POST') {
          current = { method: 'GET', body: null }
          for (const name of ['content-type', 'content-encoding', 'content-language', 'content-location']) headers.delete(name)
        }
      }
    } catch (error) {
      if (request.signal.aborted) return failure(499, 'The request was cancelled')
      const cause = (error as { cause?: { message?: string } }).cause?.message
      return failure(502, cause ? `${(error as Error).message}: ${cause}` : (error as Error).message)
    }
  }
}

async function withAdded(headers: Headers, url: URL, request: Request, add: FetchHandlerOptions['headers']): Promise<Headers> {
  if (!add) return headers
  const added = await add({ url: new URL(url), headers: new Headers(headers), request })
  if (!added) return headers
  const sent = new Headers(headers)
  for (const [name, value] of new Headers(added)) sent.set(name, value)
  return sent
}

function respond(answer: Response, url: URL, redirected: boolean, method: string): Response {
  const headers: [string, string][] = []
  for (const [name, value] of answer.headers) {
    if (!RESPONSE_DECODED.has(name.toLowerCase())) headers.push([name, value])
  }
  const site = { status: answer.status, statusText: answer.statusText, url: url.href, redirected, headers }
  return new Response(method === 'HEAD' ? null : answer.body, {
    status: 200,
    headers: { 'x-repogo-fetch': encode(JSON.stringify(site)), 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' },
  })
}

function readDescribed(field: string | null): Described | null {
  if (!field) return null
  try {
    const value = JSON.parse(decode(field)) as Partial<Described>
    if (typeof value.method !== 'string' || !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(value.method)) return null
    if (typeof value.url !== 'string' || !URL.canParse(value.url)) return null
    const { protocol } = new URL(value.url)
    if (protocol !== 'http:' && protocol !== 'https:') return null
    const headers = Array.isArray(value.headers) ? value.headers.filter((pair): pair is [string, string] =>
      Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string' && typeof pair[1] === 'string') : []
    const redirect = value.redirect === 'manual' || value.redirect === 'error' ? value.redirect : 'follow'
    return { method: value.method, url: value.url, headers, redirect }
  } catch {
    return null
  }
}

function failure(status: number, message: string): Response {
  return new Response(message, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
}

// MARK: addresses

/** Why a site's address is refused, or null: anything inside the server's own network. */
export async function refusedAddress(url: URL, lookup: (hostname: string) => Promise<string[]>): Promise<string | null> {
  const hostname = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    return `${url.host} is inside this server's network`
  }
  let addresses: string[]
  if (isIP(hostname)) addresses = [hostname]
  else {
    try {
      addresses = await lookup(hostname)
    } catch (error) {
      return `${url.host} couldn't be found: ${(error as Error).message}`
    }
  }
  const inside = addresses.find(isPrivate)
  return inside ? `${url.host} is inside this server's network (${inside})` : null
}

function isIP(hostname: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':')
}

/** Whether an IPv4 or IPv6 address is loopback, private, link-local, shared, reserved or multicast. */
export function isPrivate(address: string): boolean {
  const v4 = parseV4(address)
  if (v4) return privateV4(v4)
  const words = parseV6(address)
  if (!words) return true
  // ::ffff:a.b.c.d and 64:ff9b::a.b.c.d carry an IPv4 address.
  if (words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) return privateV4(v4From(words))
  if (words[0] === 0x64 && words[1] === 0xff9b && words.slice(2, 6).every((word) => word === 0)) return privateV4(v4From(words))
  if (words.every((word) => word === 0)) return true                  // ::
  if (words.slice(0, 7).every((word) => word === 0) && words[7] === 1) return true // ::1
  const first = words[0]!
  return (first & 0xfe00) === 0xfc00 // fc00::/7, unique local
    || (first & 0xffc0) === 0xfe80   // fe80::/10, link-local
    || (first & 0xffc0) === 0xfec0   // fec0::/10, site-local
    || (first & 0xff00) === 0xff00   // ff00::/8, multicast
  }

function privateV4([a = 0, b = 0, c = 0]: number[]): boolean {
  return a === 0 || a === 10 || a === 127 || a >= 224 // this network, private, loopback, multicast and reserved
    || (a === 100 && b >= 64 && b < 128)              // shared (carrier NAT)
    || (a === 169 && b === 254)                       // link-local, cloud metadata
    || (a === 172 && b >= 16 && b < 32)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && c === 0)              // IETF protocol assignments
    || (a === 198 && (b === 18 || b === 19))          // benchmarking
}

function parseV4(address: string): number[] | null {
  const parts = address.split('.')
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) < 256)) return null
  return parts.map(Number)
}

function parseV6(address: string): number[] | null {
  let text = address.split('%')[0]!
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)
  if (tail) {
    const v4 = parseV4(tail[1]!)
    if (!v4) return null
    text = text.slice(0, -tail[1]!.length) + `${((v4[0]! << 8) | v4[1]!).toString(16)}:${((v4[2]! << 8) | v4[3]!).toString(16)}`
  }
  const halves = text.split('::')
  if (halves.length > 2) return null
  const read = (half: string) => (half ? half.split(':') : []).map((word) => (/^[0-9a-f]{1,4}$/i.test(word) ? parseInt(word, 16) : NaN))
  const head = read(halves[0]!)
  const rest = halves.length === 2 ? read(halves[1]!) : []
  const missing = 8 - head.length - rest.length
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null
  const words = [...head, ...Array<number>(halves.length === 2 ? missing : 0).fill(0), ...rest]
  return words.some(Number.isNaN) ? null : words
}

function v4From(words: number[]): number[] {
  return [words[6]! >> 8, words[6]! & 255, words[7]! >> 8, words[7]! & 255]
}

// node:dns where the server has it (Node, Bun, Deno); elsewhere only the hostname is checked.
async function nodeLookup(hostname: string): Promise<string[]> {
  let dns: { lookup(hostname: string, options: { all: true; verbatim: true }): Promise<{ address: string }[]> }
  try {
    dns = await import('node:dns/promises' as string)
  } catch {
    return []
  }
  return (await dns.lookup(hostname, { all: true, verbatim: true })).map(({ address }) => address)
}

// MARK: base64, as UTF-8

function encode(text: string): string {
  let binary = ''
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function decode(field: string): string {
  return new TextDecoder().decode(Uint8Array.from(atob(field), (char) => char.charCodeAt(0)))
}
