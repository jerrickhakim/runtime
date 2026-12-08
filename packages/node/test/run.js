// Runs one case against an fs, ours in the worker or Node's own, and answers a comparable shape.
// A case is [call, ...args]: `readFileSync`, `realpathSync.native`, `stat` (callback), or `promises.readFile`.

export async function run(fs, [name, ...args]) {
  try {
    let result
    const call = name.split('.').reduce((value, key) => value[key], fs)
    if (name.startsWith('promises.')) result = await call(...args)
    else if (/Sync\b/.test(name)) result = call(...args)
    else result = await new Promise((resolve, reject) => call(...args, (error, value) => (error ? reject(error) : resolve(value))))
    return { result: shape(result) }
  } catch (error) {
    return { error: { code: error.code, errno: error.errno, syscall: error.syscall, path: error.path, message: error.message } }
  }
}

function shape(value) {
  if (value === undefined) return { undefined: true }
  // Node's Buffer and the `buffer` package's are both Buffers; `toString()` checks it acts as one.
  if (value instanceof Uint8Array) return { bytes: Array.from(value), isBuffer: value.constructor.name === 'Buffer', text: value.toString() }
  if (Array.isArray(value)) return value.map(shape).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  if (value && typeof value.isFile === 'function') {
    const types = { isFile: value.isFile(), isDirectory: value.isDirectory(), isSymbolicLink: value.isSymbolicLink() }
    if ('name' in value) return { ...types, name: value.name, parentPath: value.parentPath }
    return { ...types, mode: value.mode, size: value.size, mtimeMs: Math.floor(value.mtimeMs), mtime: Math.floor(value.mtime.getTime()) }
  }
  return value
}
