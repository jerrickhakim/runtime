// Next's own server as `next start` runs it, inside a runtime, and behind the runtime's http. As Next's
// standalone server does, it hands Next the production build's saved config through
// __NEXT_PRIVATE_STANDALONE_CONFIG, so next.config.ts is never loaded (that would need SWC to compile it).
// Compression is off on both sides of the comparison: zlib isn't in the runtime yet.
export async function startNext(require, dir = '/') {
  const root = dir === '/' ? '' : dir
  const { config } = require(`${root}/.next/required-server-files.json`)
  require('process').env.__NEXT_PRIVATE_STANDALONE_CONFIG = JSON.stringify({ ...config, compress: false })
  const next = require('next')
  const app = next({ dev: false, dir, conf: { ...config, compress: false }, quiet: true })
  await app.prepare()
  return require('http').createServer(app.getRequestHandler())
}

// Next's dev server, as `next dev --webpack` runs it: webpack compiles each page on its first request, with SWC
// as WebAssembly where its native build can't load. Turbopack has no WebAssembly build.
// next.config.ts loads through the runtime's own TypeScript support, as `--experimental-next-config-strip-types`
// has Next do on Node 22.18+: SWC's WebAssembly build doesn't turn ES modules into CommonJS.
export async function startNextDev(require, dir = '/') {
  require('process').env.__NEXT_NODE_NATIVE_TS_LOADER_ENABLED = 'true'
  const next = require('next')
  const app = next({ dev: true, webpack: true, dir, quiet: true })
  await app.prepare()
  return require('http').createServer(app.getRequestHandler())
}

// The pages e2e.mjs asks for, with what each shows: the dynamic home page, a route handler, a rewrite to a
// dynamic route, a missing page and the icon. After them come the first stylesheet and script the home page
// links to (their names change with each build).
export const PAGES = ['/', '/api/health', '/418', '/missing', '/favicon.ico']


export function assetsOf(html) {
  // Dev links its CSS with a `?v=` query.
  return [/href="(\/_next\/static\/[^"]+\.css(?:\?[^"]*)?)"/, /src="(\/_next\/static\/[^"]+\.js)"/, /href="(\/_next\/static\/media\/[^"]+\.woff2)"/]
    .map((pattern) => pattern.exec(html)?.[1]).filter(Boolean)
}

// A body as e2e.mjs compares it: text as text, anything else as base64.
export function bodyText(type, bytes) {
  return /^(text\/|application\/(json|javascript))/.test(type ?? '') ? new TextDecoder().decode(bytes) : btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
}

export function request(url) {
  return { method: 'GET', url, headers: { host: 'localhost:3000', accept: 'text/html,*/*', 'user-agent': 'repogo-node' } }
}

// Starts Next in the runtime and asks for each page: { started, pages: [{ url, status, type, body, seconds }] }.
// `dev` starts the dev server instead, and gives each request 2 minutes: its first one compiles. `edit`, with
// the dev server, changes a file on disk and answers the text it put there; `/` is then asked for every second
// until it shows that text, and `edited` is how long that took (null after a minute).
export async function servePages(runtime, { dev = false, edit, paths = PAGES } = {}) {
  const start = performance.now()
  const server = await (dev ? startNextDev : startNext)(runtime.require)
  const started = (performance.now() - start) / 1000
  const pages = []
  const urls = [...paths]
  for (const url of urls) {
    const begin = performance.now()
    try {
      // A request the server never finishes fails here rather than stalling the rest.
      const response = await Promise.race([runtime.http.dispatch(server, request(url)),
        new Promise((_, reject) => setTimeout(() => reject(new Error(`no answer in ${dev ? 120 : 10} s`)), dev ? 120000 : 10000))])
      if (url === '/') urls.push(...assetsOf(new TextDecoder().decode(response.body)))
      // A header set as a list arrives joined, as fetch reads it on the Node side.
      const type = [response.headers['content-type']].flat().join(', ')
      const link = [response.headers.link ?? []].flat().join(', ')
      pages.push({ url, status: response.status, type, link, body: bodyText(type, response.body), seconds: (performance.now() - begin) / 1000 })
    } catch (error) {
      pages.push({ url, error: `${error.code ?? 'Error'}: ${error.message}`, stack: String(error.stack).split('\n').slice(0, 6).join('\n') })
    }
  }
  let edited
  if (edit) {
    const marker = await edit()
    const begin = performance.now()
    edited = null
    while (performance.now() - begin < 60000) {
      const response = await runtime.http.dispatch(server, request('/'))
      if (new TextDecoder().decode(response.body).includes(marker)) {
        edited = (performance.now() - begin) / 1000
        break
      }
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }
  return { started, pages, edited, touched: [...runtime.builtins.touched] }
}
