// One synchronous read of a project file from a worker, timed each way:
//   xhr          a synchronous XHR to NodeFS's `read` route, as packages/node/src/loopback.js reads today
//   relay-js     Atomics.wait while the page answers from memory (the worker ↔ page hop alone)
//   relay-swift  Atomics.wait while the page asks Swift through a script message handler with a reply (base64)
// The methods alternate within each round, so drift and heat fall on all of them alike.
const SIZES = { '1 B': 1, '4 KiB': 4 << 10, '64 KiB': 64 << 10, '1 MiB': 1 << 20 }
const CALLS = { '1 B': 200, '4 KiB': 200, '64 KiB': 100, '1 MiB': 30 }
const ROUNDS = 10
const file = (name) => `/${name.replace(' ', '')}.bin`

self.onmessage = ({ data: { shared, swift } }) => {
  try {
    self.postMessage({ results: run(shared, swift) })
  } catch (error) {
    self.postMessage({ error: `${error.name}: ${error.message}` })
  }
}

function run(shared, swift) {
  const control = new Int32Array(shared, 0, 4)
  const data = new Uint8Array(shared, 16)
  const relay = (type) => (path) => {
    Atomics.store(control, 0, 0)
    self.postMessage({ type, path })
    if (Atomics.wait(control, 0, 0, 30_000) === 'timed-out') throw new Error(`${type} timed out`)
    return data.slice(0, control[1])
  }
  const methods = {
    xhr: (path) => {
      const request = new XMLHttpRequest()
      request.open('GET', `/__repogo/node/fs/read?path=${encodeURIComponent(path)}`, false)
      request.responseType = 'arraybuffer'
      request.send()
      return new Uint8Array(request.response)
    },
    'relay-js': relay('relay-js'),
  }
  if (swift) methods['relay-swift'] = relay('relay-swift')

  // relay-js needs the bytes in the page: read once by XHR and handed over.
  for (const name of Object.keys(SIZES)) self.postMessage({ type: 'keep', path: file(name), bytes: methods.xhr(file(name)) })

  const samples = {}
  for (const [name, size] of Object.entries(SIZES)) {
    for (const [label, read] of Object.entries(methods)) {
      for (let warm = 0; warm < 5; warm++) read(file(name))
      samples[`${label} ${name}`] = []
    }
    const labels = Object.keys(methods)
    for (let round = 0; round < ROUNDS; round++) {
      // Rotate which method goes first each round.
      const order = labels.map((_, index) => labels[(index + round) % labels.length])
      for (const label of order) {
        for (let call = 0; call < CALLS[name] / ROUNDS; call++) {
          const start = performance.now()
          const bytes = methods[label](file(name))
          samples[`${label} ${name}`].push(performance.now() - start)
          if (bytes.byteLength !== size || bytes[size - 1] !== (size - 1) % 251) throw new Error(`${label} ${name}: wrong bytes (${bytes.byteLength})`)
        }
      }
    }
  }
  // Interleaved: a timed XHR right after an untimed call of the other kind, as a runtime mixing the two makes them
  // (next-app's packs by XHR between small calls through the page). `xhr after xhr` is the baseline.
  if (swift) {
    for (const name of ['4 KiB', '64 KiB']) {
      for (const before of ['xhr', 'relay-swift', 'relay-js']) samples[`xhr after ${before} ${name}`] = []
      for (let round = 0; round < 60; round++) {
        for (const before of ['xhr', 'relay-swift', 'relay-js']) {
          methods[before](file('1 B'))
          const start = performance.now()
          methods.xhr(file(name))
          samples[`xhr after ${before} ${name}`].push(performance.now() - start)
        }
      }
    }
  }
  const results = {}
  for (const [label, list] of Object.entries(samples)) {
    list.sort((a, b) => a - b)
    const at = (fraction) => list[Math.min(list.length - 1, Math.floor(list.length * fraction))]
    results[label] = { medianMS: at(0.5), p10MS: at(0.1), p90MS: at(0.9), n: list.length }
  }
  return results
}
