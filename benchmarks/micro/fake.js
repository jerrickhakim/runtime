// The fake NodeFS the micro-benchmarks run on (bench.js, apis.html): a project in memory, answered in the routes'
// shapes, so the time is the runtime's own layers and loader, not a server.
const encoder = new TextEncoder()
const S_IFDIR = 0o040000
const S_IFREG = 0o100000
const PACK_FILE_LIMIT = 4 << 20

// A project in memory, answered as NodeFS's routes answer: { path → bytes } for files, folders made from them.
export function fakeNodeFS(files) {
  const entries = new Map([['/', { path: '/', mode: S_IFDIR | 0o755, size: 64, mtimeMs: 1 }]])
  const children = new Map([['/', []]])
  for (const [path, bytes] of files) {
    const parts = path.split('/').filter(Boolean)
    for (let depth = 1; depth <= parts.length; depth++) {
      const at = '/' + parts.slice(0, depth).join('/')
      if (entries.has(at)) continue
      const isFile = depth === parts.length
      entries.set(at, { path: at, mode: (isFile ? S_IFREG | 0o644 : S_IFDIR | 0o755), size: isFile ? bytes.length : 64, mtimeMs: 1 })
      const parent = '/' + parts.slice(0, depth - 1).join('/')
      children.get(parent === '/' ? '/' : parent).push(parts[depth - 1])
      if (!isFile) children.set(at, [])
    }
  }
  const all = encoder.encode(JSON.stringify([...entries.values()]))
  const json = (value) => ({ status: 200, body: encoder.encode(JSON.stringify(value)) })
  const missing = () => ({ status: 404, body: encoder.encode('{"code":"ENOENT"}') })
  const under = (folder) => [...entries.values()].filter((one) => one.path === folder || one.path.startsWith(folder + '/'))
  const stats = { packs: 0, packBytes: 0 }
  function pack(folder, recursive) {
    const listed = recursive ? under(folder) : (children.get(folder) ?? []).map((name) => entries.get(`${folder}/${name}`))
    const kept = listed.filter((one) => (one.mode & 0o170000) === S_IFREG && one.size <= PACK_FILE_LIMIT)
    const header = encoder.encode(JSON.stringify(kept.map(({ path, size }) => ({ path, size }))))
    const body = new Uint8Array(4 + header.length + kept.reduce((sum, one) => sum + one.size, 0))
    new DataView(body.buffer).setUint32(0, header.length)
    body.set(header, 4)
    let offset = 4 + header.length
    for (const one of kept) {
      body.set(files.get(one.path), offset)
      offset += one.size
    }
    stats.packs++
    stats.packBytes += body.length
    return { status: 200, body }
  }
  function send(op, path) {
    if (op === 'tree-light') return missing()
    if (op === 'tree' && path === '/') return { status: 200, body: all }
    if (op === 'tree' || op === 'list') return entries.has(path) ? json(under(path)) : missing()
    if (op === 'pack' || op === 'pack-folder') return entries.has(path) ? pack(path, op === 'pack') : missing()
    if (op === 'read') return files.has(path) ? { status: 200, body: files.get(path) } : missing()
    if (op === 'stat' || op === 'lstat') return entries.has(path) ? json(entries.get(path)) : missing()
    if (op === 'readdir') return children.has(path) ? json(children.get(path).map((name) => ({ name, type: (entries.get(`${path}/${name}`).mode & S_IFDIR) ? 'directory' : 'file' }))) : missing()
    return missing()
  }
  return { send, sendAsync: async (op, path) => (op === 'sources' ? json([...entries.values()].filter((one) => !one.path.includes('/node_modules'))) : send(op, path)), stats }
}

export const text = (value) => encoder.encode(value)

// The pack budget is a quarter of the runtime's (16 MB, not 64), over a quarter the packages, so a page that runs
// every workload many times fits in an iPhone web view's memory.
export function runtimeOn(R, files, more = {}) {
  const fake = fakeNodeFS(files)
  const layered = R.memory(R.cached(fake, { budget: 16 << 20 }), { persist: () => 200 })
  const runtime = R.createRuntime({ send: layered.send, sendAsync: layered.sendAsync, changes: layered.changes, cwd: '/app', ...more })
  return { runtime, fake }
}

