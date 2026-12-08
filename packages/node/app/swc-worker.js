// One of the runtime's SWC workers (swc-pool.js): Next's WebAssembly SWC, instantiated from the module the
// runtime already compiled, so webpack's async transforms run off its thread. The glue's only Node need is
// reading wasm_bg.wasm, which the shared module stands in for.
let binding

onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      binding = load(data.glue, data.module)
      postMessage({ type: 'ready' })
    } catch (error) {
      postMessage({ type: 'failed', error: String(error?.message ?? error) })
    }
    return
  }
  const start = performance.now()
  try {
    const result = await binding.transform(data.source, data.options)
    postMessage({ id: data.id, result, ms: performance.now() - start })
  } catch (error) {
    postMessage({ id: data.id, error: String(error?.message ?? error), ms: performance.now() - start })
  }
}

function load(glue, module) {
  const exports = {}
  const require = (name) => {
    if (name === 'fs') return { readFileSync: () => null }
    // Older glue (Next 13) names the wasm file with path, and takes the text codecs from util.
    if (name === 'path') return { join: (...parts) => parts.join('/') }
    if (name === 'util') return { TextDecoder, TextEncoder }
    throw new Error(`SWC worker: ${name} is unavailable`)
  }
  const Module = WebAssembly.Module
  WebAssembly.Module = function () { return module }
  try {
    new Function('exports', 'require', 'module', '__dirname', 'global', glue)(exports, require, { exports }, '/', self)
  } finally {
    WebAssembly.Module = Module
  }
  return exports
}
