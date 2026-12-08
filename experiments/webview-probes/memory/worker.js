// Makes WebAssembly memories of one shape until one fails or `limit` are held, and says how many it held. They stay
// held until the page terminates this worker.
const held = []
self.onmessage = ({ data: { shared, initial, maximum, limit } }) => {
  const start = performance.now()
  let error = null
  try {
    while (held.length < limit) held.push(new WebAssembly.Memory(shared ? { initial, maximum, shared: true } : { initial, maximum }))
  } catch (caught) {
    error = `${caught.name}: ${caught.message}`
  }
  // The last memory must still grow, or holding it proves little.
  let grew = null
  try { held.at(-1)?.grow(1); grew = true } catch (caught) { grew = `${caught.name}: ${caught.message}` }
  self.postMessage({ count: held.length, error, grew, ms: Math.round(performance.now() - start) })
}
