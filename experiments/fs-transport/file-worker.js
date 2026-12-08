// The file worker for the `atomics` case: keeps a SyncAccessHandle per file and answers reads the runtime's worker
// asks for through the SharedArrayBuffer, so the runtime can block on Atomics.wait for an OPFS read. State 3 closes
// the handles: a handle locks its file, and one left open (a worker terminated while holding it) keeps the next page
// from opening that file.
self.onmessage = async ({ data: { shared, names } }) => {
  const control = new Int32Array(shared, 0, 3)
  const data = new Uint8Array(shared, 12)
  const root = await navigator.storage.getDirectory()
  const handles = []
  for (const name of names) handles.push(await (await root.getFileHandle(`${name}.bin`)).createSyncAccessHandle())
  self.postMessage('ready')
  for (;;) {
    Atomics.wait(control, 0, 0)
    if (Atomics.load(control, 0) === 3) {
      for (const handle of handles) handle.close()
      self.postMessage('closed')
      return
    }
    if (Atomics.load(control, 0) !== 1) continue
    const handle = handles[control[2]]
    const size = handle.getSize()
    handle.read(data.subarray(0, size), { at: 0 })
    control[1] = size
    Atomics.store(control, 0, 2)
    Atomics.notify(control, 0)
    // Wait out the runtime taking the answer before looking for the next request.
    while (Atomics.load(control, 0) === 2) Atomics.wait(control, 0, 2)
  }
}
