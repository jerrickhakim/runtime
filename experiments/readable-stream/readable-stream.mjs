// Lab candidate for WebKit versions without ReadableStream async iteration.
export function installReadableStreamIterator(Stream = globalThis.ReadableStream) {
  if (typeof Stream.prototype[Symbol.asyncIterator] === 'function') return
  const values = async function* ({ preventCancel = false } = {}) {
    const reader = this.getReader()
    let finished = false
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) { finished = true; return }
        yield value
      }
    } finally {
      try { if (!finished && !preventCancel) await reader.cancel() }
      finally { reader.releaseLock() }
    }
  }
  Object.defineProperty(Stream.prototype, 'values', { configurable: true, writable: true, value: values })
  Object.defineProperty(Stream.prototype, Symbol.asyncIterator, { configurable: true, writable: true, value: values })
}
