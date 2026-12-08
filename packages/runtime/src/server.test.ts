import { expect, test } from 'bun:test'
import { createFetchHandler, isPrivate, type FetchHandlerOptions } from './server.ts'
// The runtime's side of the protocol, the same code that calls RepoGo's app on the iPhone.
import { outbound } from '../../node/src/outbound.js'

// Sites by hostname, answered here instead of over the network; `internal.example` resolves inside the network.
const sites: Record<string, (request: Request) => Response | Promise<Response>> = {
  'fonts.example': (request) => new Response(`css for ${new URL(request.url).search}`, {
    headers: { 'content-type': 'text/css', 'content-encoding': 'gzip', 'set-cookie': 'a=1' },
  }),
  'api.example': async (request) => Response.json({
    method: request.method,
    body: request.body ? await request.text() : null,
    authorization: request.headers.get('authorization'),
    cookie: request.headers.get('cookie'),
    custom: request.headers.get('x-custom'),
    key: request.headers.get('x-api-key'),
  }, { status: 201 }),
  'moved.example': (request) => {
    const { pathname } = new URL(request.url)
    if (pathname === '/inside') return Response.redirect('http://internal.example/secret', 302)
    if (pathname === '/away') return Response.redirect('https://api.example/landed', 303)
    return Response.redirect('https://fonts.example/css?family=Inter', 301)
  },
  'internal.example': () => new Response('secret'),
}
const addresses: Record<string, string[]> = {
  'fonts.example': ['93.184.215.14'], 'api.example': ['2606:2800:21f:cb07:6820:80da:af6b:8b2c'],
  'moved.example': ['93.184.215.15'], 'internal.example': ['93.184.215.16', '10.0.0.5'],
}
const asked: string[] = []

function handler(options: Partial<FetchHandlerOptions> = {}) {
  return createFetchHandler({
    authorize: (request) => request.headers.get('x-repogo-fetch-token') === 'token',
    fetch: (async (input: URL, init: RequestInit) => {
      asked.push(input.href)
      expect(init.redirect).toBe('manual')
      return sites[input.hostname]!(new Request(input, init))
    }) as typeof fetch,
    lookup: async (hostname) => {
      if (!addresses[hostname]) throw new Error(`getaddrinfo ENOTFOUND ${hostname}`)
      return addresses[hostname]
    },
    ...options,
  })
}

// The runtime's fetch for other sites, posting to the handler as it would to its origin's /__repogo/node/fetch.
function runtimeFetch(answer: (request: Request) => Promise<Response>, token = 'token') {
  ;(globalThis as { location?: unknown }).location ??= new URL('https://preview-1.example.com/')
  return outbound(((path: string, init: RequestInit) => {
    expect(path).toBe('/__repogo/node/fetch')
    return answer(new Request(new URL(path, 'https://preview-1.example.com'), init))
  }) as typeof fetch, token) as typeof fetch
}

test('a request to another site comes back as the site answered it, with its headers', async () => {
  const fetch = runtimeFetch(handler())
  const response = await fetch('https://fonts.example/css?family=Inter')
  expect(response.status).toBe(200)
  expect(response.url).toBe('https://fonts.example/css?family=Inter')
  expect(response.redirected).toBe(false)
  expect(response.headers.get('content-type')).toBe('text/css')
  expect(response.headers.get('set-cookie')).toBe('a=1')
  // The server's fetch decoded the body already.
  expect(response.headers.has('content-encoding')).toBe(false)
  expect(await response.text()).toBe('css for ?family=Inter')
})

test("a POST's method, body and headers reach the site; the host's own cookies don't", async () => {
  const answer = handler()
  const fetch = runtimeFetch((request) => {
    request.headers.set('cookie', 'host-session=private')
    request.headers.set('authorization', 'Bearer host')
    return answer(request)
  })
  const response = await fetch('https://api.example/items', { method: 'POST', body: '{"a":1}',
    headers: { 'x-custom': 'yes', 'content-type': 'application/json' } })
  expect(response.status).toBe(201)
  expect(await response.json()).toEqual({ method: 'POST', body: '{"a":1}', authorization: null, cookie: null, custom: 'yes', key: null })
})

test('redirects are followed and checked at each hop; a 303 becomes a GET', async () => {
  const fetch = runtimeFetch(handler())
  const followed = await fetch('https://moved.example/font')
  expect(followed.redirected).toBe(true)
  expect(followed.url).toBe('https://fonts.example/css?family=Inter')

  const away = await fetch('https://moved.example/away', { method: 'POST', body: 'x', headers: { authorization: 'Bearer app' } })
  expect(await away.json()).toMatchObject({ method: 'GET', body: null, authorization: null })

  const manual = await fetch('https://moved.example/font', { redirect: 'manual' })
  expect(manual.status).toBe(301)
  expect(manual.headers.get('location')).toBe('https://fonts.example/css?family=Inter')
  await expect(fetch('https://moved.example/font', { redirect: 'error' })).rejects.toThrow('unexpected redirect')

  asked.length = 0
  await expect(fetch('https://moved.example/inside')).rejects.toThrow(/internal\.example is inside this server's network \(10\.0\.0\.5\)/)
  expect(asked).toEqual(['https://moved.example/inside'])
})

test('addresses inside the network are refused before anything is asked', async () => {
  const fetch = runtimeFetch(handler())
  asked.length = 0
  for (const url of ['http://localhost:4000/', 'http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data',
    'http://[::1]/', 'http://[::ffff:10.1.2.3]/', 'http://0x7f.1/', 'http://printer.local/', 'https://internal.example/']) {
    await expect(fetch(url)).rejects.toThrow(/inside this server's network/)
  }
  await expect(fetch('https://nowhere.example/')).rejects.toThrow(/nowhere\.example couldn't be found/)
  expect(asked).toEqual([])
})

test('authorize decides who may use the route, and sees the site asked for', async () => {
  await expect(runtimeFetch(handler(), 'wrong')('https://fonts.example/css')).rejects.toThrow(/doesn't make requests to fonts\.example/)
  const onlyFonts = handler({ authorize: (_, url) => url.hostname === 'fonts.example' })
  expect((await runtimeFetch(onlyFonts)('https://fonts.example/css')).status).toBe(200)
  await expect(runtimeFetch(onlyFonts)('https://api.example/')).rejects.toThrow(/api\.example/)
})

test("headers adds a site's secret where the runtime can't see it, asked again at each redirect", async () => {
  const seen: string[] = []
  const answer = handler({
    headers: ({ url, headers, request }) => {
      seen.push(`${url.href} ${headers.get('x-api-key')} ${request.headers.get('x-repogo-fetch-token')}`)
      return url.hostname === 'api.example' ? { 'x-api-key': 'secret' } : undefined
    },
  })
  const fetch = runtimeFetch(answer)
  // It replaces the runtime's own header of the same name.
  expect(await (await fetch('https://api.example/items', { headers: { 'x-api-key': 'placeholder' } })).json()).toMatchObject({ key: 'secret' })
  expect(seen).toEqual(['https://api.example/items placeholder token'])

  // Not for another site, and the one a redirect reaches gets its own.
  expect(await (await fetch('https://fonts.example/css')).text()).toBe('css for ')
  expect(await (await fetch('https://moved.example/away', { method: 'POST', body: 'x' })).json()).toMatchObject({ method: 'GET', key: 'secret' })
  expect(seen.slice(2)).toEqual(['https://moved.example/away null token', 'https://api.example/landed null token'])
})

test('requests the runtime never sends are refused', async () => {
  const answer = handler()
  expect((await answer(new Request('https://preview-1.example.com/__repogo/node/fetch'))).status).toBe(405)
  const post = (field: string) => answer(new Request('https://preview-1.example.com/__repogo/node/fetch',
    { method: 'POST', headers: { 'x-repogo-fetch': field, 'x-repogo-fetch-token': 'token' } }))
  expect((await post('not base64 json')).status).toBe(400)
  expect((await post(btoa(JSON.stringify({ method: 'GET', url: 'file:///etc/passwd', headers: [], redirect: 'follow' })))).status).toBe(400)
  expect((await post(btoa(JSON.stringify({ method: 'GET\r\nX: y', url: 'https://fonts.example/', headers: [], redirect: 'follow' })))).status).toBe(400)

  const small = runtimeFetch(handler({ maxBodyBytes: 4 }))
  await expect(small('https://api.example/', { method: 'POST', body: 'too long' })).rejects.toThrow(/over 4 bytes/)
})

test('private addresses, IPv4 and IPv6', () => {
  for (const address of ['0.0.0.0', '10.4.0.1', '100.64.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255',
    '192.168.1.1', '192.0.0.8', '198.18.0.1', '224.0.0.1', '255.255.255.255', '::', '::1', 'fc00::1', 'fd12:3456::1',
    'fe80::1%en0', 'ff02::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', 'not an address']) {
    expect(isPrivate(address)).toBe(true)
  }
  for (const address of ['8.8.8.8', '93.184.215.14', '172.32.0.1', '100.128.0.1', '192.0.2.1', '2606:4700:4700::1111',
    '::ffff:8.8.8.8', '64:ff9b::808:808']) {
    expect(isPrivate(address)).toBe(false)
  }
})
