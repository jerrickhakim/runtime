// The runtime's side of the benchmark: one synchronous read, timed each way a worker could make it.
//   memory     a Map lookup: what cached.js answers once a pack is in memory
//   xhr        a synchronous XHR to NodeFS's `read` route, as loopback.js reads today (on the phone, Swift
//              reading the file from disk; on the desktop, bench.mjs answering from memory)
//   opfs       a SyncAccessHandle this worker keeps open: the fastest OPFS can be, but only for files
//              opened ahead of time (opening one is async)
//   opfs-open  a handle opened, read and closed per read, awaited: what an arbitrary path costs
//   atomics    a request through a SharedArrayBuffer to a file worker that keeps the handles, waited for with
//              Atomics.wait: how readFileSync could reach OPFS for any path, synchronously
const SIZES = { small: 4 << 10, large: 1 << 20 }
const ROUNDS = { small: 300, large: 60 }

self.onmessage = async (message) => {
  // A rejection in a worker never reaches the page's onerror: it's sent as `{ error }`.
  try {
    self.postMessage(await run(message.data))
  } catch (error) {
    self.postMessage({ error: `${error.name}: ${error.message}` })
  }
}

async function run({ isolated }) {
  const results = {}
  const contents = {}
  for (const [name, size] of Object.entries(SIZES)) contents[name] = new Uint8Array(size).map((_, index) => index & 0xff)
  // An ephemeral store (a private window, a non-persistent WKWebsiteDataStore) has no OPFS: the OPFS cases are
  // reported as refused, with the error.
  let root = null
  try {
    root = await navigator.storage.getDirectory()
    await root.getFileHandle('probe.bin', { create: true })
  } catch (error) {
    results.opfs = { refused: `${error.name}: ${error.message}` }
    root = null
  }
  for (const [name, size] of Object.entries(root ? SIZES : {})) {
    const handle = await (await root.getFileHandle(`${name}.bin`, { create: true })).createSyncAccessHandle()
    handle.truncate(0)
    handle.write(contents[name], { at: 0 })
    handle.flush()
    handle.close()
  }

  const time = async (label, name, read) => {
    for (let warm = 0; warm < 5; warm++) await read()
    const samples = []
    for (let round = 0; round < ROUNDS[name]; round++) {
      const start = performance.now()
      const bytes = await read()
      samples.push(performance.now() - start)
      if (bytes.byteLength !== SIZES[name]) throw new Error(`${label} ${name}: read ${bytes.byteLength} bytes`)
    }
    samples.sort((a, b) => a - b)
    results[`${label} ${name}`] = { medianMS: samples[samples.length >> 1], p90MS: samples[Math.floor(samples.length * 0.9)] }
  }

  for (const name of Object.keys(SIZES)) {
    const memory = new Map([[name, contents[name]]])
    await time('memory', name, () => memory.get(name))

    await time('xhr', name, () => {
      const request = new XMLHttpRequest()
      request.open('GET', `/__repogo/node/fs/read?path=${encodeURIComponent(`/${name}.bin`)}`, false)
      request.responseType = 'arraybuffer'
      request.send()
      return new Uint8Array(request.response)
    })

    if (!root) continue
    const kept = await (await root.getFileHandle(`${name}.bin`)).createSyncAccessHandle()
    await time('opfs', name, () => {
      const bytes = new Uint8Array(kept.getSize())
      kept.read(bytes, { at: 0 })
      return bytes
    })
    kept.close()

    await time('opfs-open', name, async () => {
      const handle = await (await root.getFileHandle(`${name}.bin`)).createSyncAccessHandle()
      const bytes = new Uint8Array(handle.getSize())
      handle.read(bytes, { at: 0 })
      handle.close()
      return bytes
    })
  }

  if (isolated && root) {
    // [state, size] then the bytes. state: 0 idle, 1 asked (which file at [2]), 2 answered.
    const shared = new SharedArrayBuffer(8 + 4 + SIZES.large)
    const control = new Int32Array(shared, 0, 3)
    const data = new Uint8Array(shared, 12)
    const files = new Worker('file-worker.js')
    await new Promise((resolve) => {
      files.onmessage = resolve
      files.postMessage({ shared, names: Object.keys(SIZES) })
    })
    for (const [index, name] of Object.keys(SIZES).entries()) {
      await time('atomics', name, () => {
        control[2] = index
        Atomics.store(control, 0, 1)
        Atomics.notify(control, 0)
        Atomics.wait(control, 0, 1)
        const size = control[1]
        Atomics.store(control, 0, 0)
        return data.slice(0, size)
      })
    }
    await new Promise((resolve) => {
      files.onmessage = resolve
      Atomics.store(control, 0, 3)
      Atomics.notify(control, 0)
    })
    files.terminate()
  }
  return results
}
