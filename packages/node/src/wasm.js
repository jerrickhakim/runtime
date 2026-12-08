// The runtime's Rust modules (zlib-rs.wasm, sha256.wasm), loaded in the background from beside runtime.js, where every
// app serves them: the first ask starts an asynchronous fetch and compile, and answers null until they're done, so
// the caller uses its JavaScript meanwhile. Nothing ever waits on a compile: an iPhone 14 Pro took 189 ms to compile
// sha256.wasm the first time. Without fetch, or where the file isn't served, the JavaScript simply stays.

import { nativeFetch } from './native-fetch.js'

export function backgroundWasm(file) {
  let exports = null
  let loading = null
  const instantiate = async (bytes) => {
    const { instance } = await WebAssembly.instantiate(bytes, {})
    exports = instance.exports
  }
  const load = () => {
    loading ??= (async () => {
      // Built as a string, so the bundler doesn't take it for an asset of its own.
      const url = new URL(['.', file].join('/'), import.meta.url)
      if (typeof fetch !== 'function' || typeof WebAssembly === 'undefined') return
      const response = await nativeFetch(url)
      if (response.ok) await instantiate(await response.arrayBuffer())
    })().catch(() => {})
    return loading
  }
  return {
    // The module's exports once loaded, or null (and loading starts).
    now() {
      if (!exports) load()
      return exports
    },
    // Loads it and answers whether it did: from `bytes` when given (tests), else from beside runtime.js.
    async ready(bytes) {
      if (bytes && !exports) {
        try {
          await instantiate(bytes)
        } catch {}
      } else await load()
      return Boolean(exports)
    },
  }
}
