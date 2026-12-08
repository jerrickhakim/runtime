// The runtime as the worker runs it: `/dist/runtime.js` is runtime.js bundled for the browser (e2e.mjs builds it).
import { cached, createRuntime, installGlobals, loopback, memory } from '/dist/runtime.js'
import { servePages, startNext, startNextDev } from './next.js'
import { packageNames, probe, render } from './packages.js'
import { compileTailwind } from './tailwind.js'
import { run } from './run.js'
import { walk } from './walk.js'

// `?cache` answers from the tree and packs (cached.js); otherwise every call is a request. Writes are kept in
// memory (memory.js).
const transport = memory(new URLSearchParams(location.search).has('cache') ? cached(loopback()) : loopback())
const runtime = createRuntime({ send: transport.send, sendAsync: transport.sendAsync, env: { NODE_ENV: 'production' } })
installGlobals(runtime)
const fs = runtime.fs

let server = null

onmessage = async ({ data }) => {
  // test/browse.html: start Next once, then serve each request it forwards from its Service Worker.
  if (data.type === 'start-next') {
    const start = performance.now()
    try {
      // `dev` starts next dev (webpack, SWC as WebAssembly) in a runtime of its own, in development.
      server = data.dev
        ? await startNextDev(createRuntime({ send: transport.send, sendAsync: transport.sendAsync,
          env: { NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1' } }).require)
        : await startNext(runtime.require)
      postMessage({ type: 'started', seconds: (performance.now() - start) / 1000 })
    } catch (error) {
      postMessage({ type: 'started', error: `${error.code ?? 'Error'}: ${error.message}` })
    }
  }
  if (data.type === 'request') {
    try {
      const response = await runtime.http.dispatch(server, data.request)
      const headers = Object.entries(response.headers).flatMap(([name, value]) => [value].flat().map((one) => [name, String(one)]))
      const body = response.body.buffer.slice(response.body.byteOffset, response.body.byteOffset + response.body.byteLength)
      postMessage({ type: 'response', id: data.id, response: { status: response.status, statusText: response.statusText, headers, body } }, [body])
    } catch (error) {
      postMessage({ type: 'response', id: data.id, response: { error: `${error.code ?? 'Error'}: ${error.message}` } })
    }
  }
  if (data.type === 'cases') {
    const results = []
    for (const one of data.cases) results.push(await run(fs, one))
    postMessage(results)
  }
  if (data.type === 'walk') postMessage(walk(fs, (progress) => postMessage({ progress })))
  if (data.type === 'peek') {
    postMessage({
      app: fs.readdirSync('/src/app', { withFileTypes: true }).map((entry) => entry.name + (entry.isDirectory() ? '/' : '')),
      page: fs.readFileSync('/src/app/page.tsx', 'utf8').split('\n').slice(0, 12).join('\n'),
      next: JSON.parse(fs.readFileSync('/node_modules/next/package.json', 'utf8')).version,
    })
  }
  if (data.type === 'next' || data.type === 'next-dev') {
    try {
      // The dev server gets a runtime of its own, in development, on the same files.
      const dev = data.type === 'next-dev'
      const serving = dev ? createRuntime({ send: transport.send, sendAsync: transport.sendAsync,
        env: { NODE_ENV: 'development', NEXT_TELEMETRY_DISABLED: '1' } }) : runtime
      postMessage(await servePages(serving, { dev, paths: data.paths }))
    } catch (error) {
      postMessage({ error: `${error.code ?? 'Error'}: ${error.message}\n${error.stack}` })
    }
  }
  if (data.type === 'tailwind') {
    try {
      const start = performance.now()
      const css = await compileTailwind(createRuntime({ send: transport.send, sendAsync: transport.sendAsync,
        env: { NODE_ENV: 'development' } }).require)
      postMessage({ css, seconds: (performance.now() - start) / 1000 })
    } catch (error) {
      postMessage({ error: `${error.code ?? 'Error'}: ${error.message}\n${error.stack}` })
    }
  }
  if (data.type === 'modules') {
    const start = performance.now()
    let html
    try {
      html = render(runtime.require)
    } catch (error) {
      html = { error: `${error.code ?? 'Error'}: ${error.message}` }
    }
    const renderSeconds = (performance.now() - start) / 1000
    const names = packageNames(fs)
    const packages = probe(runtime.require, names)
    postMessage({ html, renderSeconds, names, packages, seconds: (performance.now() - start) / 1000, touched: [...runtime.builtins.touched] })
  }
  if (data.type === 'bench') {
    const times = {}
    for (const [name, call] of Object.entries({
      statSync: () => fs.statSync('/src/index.js'),
      readFileSync: () => fs.readFileSync('/src/index.js', 'utf8'),
      'readFileSync 1 MB': () => fs.readFileSync('/large.bin'),
    })) {
      const count = name.includes('MB') ? 50 : data.count
      const start = performance.now()
      for (let i = 0; i < count; i++) call()
      times[name] = { count, microsecondsPerCall: Math.round(((performance.now() - start) * 1000) / count) }
    }
    postMessage(times)
  }
}
