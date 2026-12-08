// Selected Buffer validators from experiments/wasm-buffer. As with RUST_SHA256, false keeps JavaScript;
// true starts a background load on first eligible use and keeps JS until ready (also if SIMD is unavailable).
import { backgroundWasm } from './wasm.js'
const RUST_BUFFER = true
const rust = backgroundWasm('buffer.wasm')
const MIN_BYTES = 4096
const MAX_BYTES = 1 << 20
let scratch = { exported: null, at: 0, size: 0 }
export const rustBufferAnswers = { isAscii: 0, isUtf8: 0 }
export const preloadRustBuffer = (bytes) => RUST_BUFFER ? rust.ready(bytes) : Promise.resolve(false)

// null asks the caller to use JS. One bounded reusable input area per module; calls never await/reenter.
// Inputs over the cap stay in JS: splitting UTF-8 across arbitrary chunks would break multibyte validation.
export function validateRustBuffer(bytes, kind) {
  if (!RUST_BUFFER || bytes.length < MIN_BYTES || bytes.length > MAX_BYTES) return null
  const exported = rust.now()
  if (!exported) return null
  if (scratch.exported !== exported || scratch.size < bytes.length) {
    const size = 2 ** Math.ceil(Math.log2(bytes.length))
    const at = exported.allocate(size)
    if (scratch.exported && scratch.size) scratch.exported.release(scratch.at, scratch.size)
    scratch = { exported, at, size }
  }
  new Uint8Array(exported.memory.buffer, scratch.at, bytes.length).set(bytes)
  const result = kind === 'isAscii' ? exported.is_ascii(scratch.at, bytes.length) : exported.is_utf8(scratch.at, bytes.length)
  rustBufferAnswers[kind]++
  return Boolean(result)
}
