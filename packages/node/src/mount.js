// A transport whose files appear under `mount` (/project): code sees its project in a folder, as it does on a
// computer, rather than at the file system's root. Tools assume that: chokidar, which Vite watches with, takes
// every file at / for deleted and then added, and restarts Vite without end. `/` holds the mount alone; other
// paths don't exist. A rename's destination (`to`) is translated with its path; answers that name paths
// (realpath, an absolute link, changes()) get the mount put back.

import { answerValue } from './answers.js'

const S_IFDIR = 0o040000
const encoder = new TextEncoder()

export function mountAt(transport, mount = '/project') {
  const name = mount.slice(1)
  const inside = (path) => path === mount || path.startsWith(`${mount}/`)
  const below = (path) => (path === mount ? '/' : path.slice(mount.length))
  const above = (path) => (path === '/' ? mount : `${mount}${path}`)

  function answer(op, path, response) {
    if (response.status !== 200 || (op !== 'realpath' && op !== 'readlink')) return response
    const found = answerValue(response).path
    if (op === 'readlink' && !found.startsWith('/')) return response
    return ok({ path: above(found) })
  }

  function outside(op, path, data) {
    if (path !== '/') return { status: 404, body: encoder.encode('{"code":"ENOENT"}') }
    if (op === 'stat' || op === 'lstat') return ok({ mode: S_IFDIR | 0o755, size: 64, mtimeMs: 0 })
    if (op === 'readdir') return ok([{ name, type: 'directory' }])
    if (op === 'realpath') return ok({ path: '/' })
    // A recursive mkdir of a folder that's there succeeds.
    if (op === 'mkdir' && data?.recursive) return ok({})
    return { status: 400, body: encoder.encode('{"code":"EACCES"}') }
  }

  // A rename into somewhere else than the mount has nowhere to go.
  const translated = (data) => (data?.to === undefined ? data : { ...data, to: inside(data.to) ? below(data.to) : null })
  const refused = { status: 400, body: encoder.encode('{"code":"EXDEV"}') }

  return {
    ...transport,
    send(op, path, data) {
      if (!inside(path)) return outside(op, path, data)
      const moved = translated(data)
      return moved?.to === null ? refused : answer(op, path, transport.send(op, below(path), moved))
    },
    async sendAsync(op, path, data) {
      if (!inside(path)) return outside(op, path, data)
      const moved = translated(data)
      return moved?.to === null ? refused : answer(op, path, await transport.sendAsync(op, below(path), moved))
    },
    changes: async () => ((await transport.changes?.()) ?? []).map((change) => ({ ...change, path: above(change.path) })),
    // The loader's guesses at what it reads next (cached.js readAhead), in the mount's paths both ways.
    ...(transport.readAhead && { readsAhead: () => transport.readsAhead(), readAhead(groups) {
      const { here, needs } = transport.readAhead(groups.map((candidates) => candidates.filter(inside).map(below)))
      return { here: here.map(([path, bytes]) => [above(path), bytes]), needs }
    } }),
  }
}

function ok(value) {
  return { status: 200, body: encoder.encode(JSON.stringify(value)) }
}
