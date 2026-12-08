// The file service: one store.wasm instance on the caller's shared memory, answering one request at a time.
// It sleeps in Atomics.wait between requests (no polling); a trap marks the store dead and answers EIO.
import { OP, instantiate } from './protocol.js'

self.onmessage = async ({ data: { module, memory } }) => {
  self.onmessage = null
  let store
  try {
    store = await instantiate(module, memory)
  } catch (error) {
    self.postMessage({ error: String(error) })
    return
  }
  const control = new Int32Array(memory.buffer, store.controlPtr, 16)
  Atomics.store(control, 0, 2)
  self.postMessage({ controlPtr: store.controlPtr, requestPtr: store.requestPtr })
  for (;;) {
    Atomics.wait(control, 0, 2) // until the caller posts (state 1)
    if (Atomics.load(control, 0) !== 1) continue
    try {
      // Tests only: hold the request, as a stuck service would.
      if (control[2] === OP.stall) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, control[4])
      else store.instance.exports.handle()
    } catch {
      Atomics.store(control, 1, 1)
      control[5] = -5
      Atomics.store(control, 0, 2)
      Atomics.notify(control, 0)
      return
    }
    Atomics.store(control, 0, 2)
    Atomics.notify(control, 0)
  }
}
