// Walks the whole root the way a build touches it: readdir every folder, then stat and read every file.
// Links aren't followed, and `.env` files are skipped: nodefs-serve refuses them on the network. Times each kind of call, and calls
// `progress` every 250 files.
export function walk(fs, progress = () => {}) {
  const calls = { readdir: { count: 0, ms: 0 }, stat: { count: 0, ms: 0 }, read: { count: 0, ms: 0 } }
  const timed = (kind, call) => {
    const start = performance.now()
    const result = call()
    calls[kind].count++
    calls[kind].ms += performance.now() - start
    return result
  }
  let bytes = 0
  const start = performance.now()
  const visit = (folder) => {
    for (const entry of timed('readdir', () => fs.readdirSync(folder, { withFileTypes: true }))) {
      const file = folder === '/' ? `/${entry.name}` : `${folder}/${entry.name}`
      if (entry.isDirectory()) visit(file)
      if (!entry.isFile() || entry.name.startsWith('.env')) continue
      timed('stat', () => fs.statSync(file))
      bytes += timed('read', () => fs.readFileSync(file)).length
      if (calls.stat.count % 250 === 0) {
        progress({ file, files: calls.stat.count, megabytes: Math.round(bytes / 1e5) / 10, seconds: (performance.now() - start) / 1000 })
      }
    }
  }
  visit('/')
  const next = JSON.parse(fs.readFileSync('/node_modules/next/package.json', 'utf8')).version
  return {
    next,
    folders: calls.readdir.count,
    files: calls.stat.count,
    megabytes: Math.round(bytes / 1e5) / 10,
    seconds: Math.round(performance.now() - start) / 1000,
    microsecondsPerCall: Object.fromEntries(Object.entries(calls).map(([kind, { count, ms }]) => [kind, Math.round((ms * 1000) / count)])),
  }
}
