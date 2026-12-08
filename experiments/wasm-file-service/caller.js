// The caller: a dedicated worker the page starts, so variant 4 may block in Atomics.wait (never the UI thread).
// Every variant runs here, so all five pay the same caller-side costs.
import { timeOps } from './timing.js'
import { direct, service } from './protocol.js'
import { jsStore, runtimeStore } from './js-store.js'
import { runTests } from './tests.js'
import { makeOps, retain } from './scenarios.js'

export const VARIANTS = ['memory-js', 'memory-js-growth', 'js-growth', 'wasm-direct', 'wasm-service']
const serviceURL = new URL('./service.js', import.meta.url)

// A maker of fresh stores of `variant`; loading its code (bundle or module compile) happens here.
async function factory(variant) {
  switch (variant) {
    case 'memory-js': {
      const runtime = await import('./memory-base.js')
      return () => runtimeStore(runtime, variant)
    }
    case 'memory-js-growth': {
      const runtime = await import('./memory-growth.js')
      return () => runtimeStore(runtime, variant)
    }
    case 'js-growth':
      return () => jsStore()
    case 'wasm-direct': {
      const module = await WebAssembly.compileStreaming(fetch('./store.wasm'))
      return (options) => direct(module, options)
    }
    case 'wasm-service': {
      const module = await WebAssembly.compileStreaming(fetch('./store.wasm'))
      return (options) => service(module, { serviceURL, ...options })
    }
  }
  throw new Error(`unknown variant ${variant}`)
}

const stores = {}
async function store(variant) {
  return (stores[variant] ??= await (await factory(variant))())
}

const commands = {
  async cold({ variant }) {
    const start = performance.now()
    const made = await (await factory(variant))()
    const ready = performance.now()
    made.write('/first', new Uint8Array(4096).fill(1))
    const read = made.read('/first')
    const firstCall = performance.now()
    if (read.length !== 4096) throw new Error('first call failed')
    stores[variant] = made
    return { initMS: ready - start, firstWriteReadMS: firstCall - ready }
  },
  test: async ({ variant }) => runTests(await factory(variant), variant),
  async time({ variant, options }) {
    return timeOps(makeOps(await store(variant)), options)
  },
  // Fixed iterations of one operation, for the OS CPU reading the runner takes around this call.
  async repeat({ variant, name, iterations }) {
    const op = makeOps(await store(variant)).find((op) => op.name === name)
    const start = performance.now()
    for (let i = 0; i < iterations; i++) op.run(i)
    return { wallMS: performance.now() - start }
  },
  async retain({ variant }) {
    const s = await store(variant)
    const logical = retain(s)
    return { logical, ...s.accounted() }
  },
}

self.onmessage = async ({ data: { id, command, ...args } }) => {
  try {
    self.postMessage({ id, result: await commands[command](args) })
  } catch (error) {
    self.postMessage({ id, error: String(error.stack ?? error) })
  }
}
self.postMessage({ ready: true })
