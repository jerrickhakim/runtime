// fs.js's transport for a project handed over as files instead of read from a server: an editor's buffers, a
// browser-only session. It is memory.js over an empty root, seeded with the files, so the runtime's own writes
// (`.next`) and the editor's land in the same place. `write` and `remove` are the editor's: they change the
// files and queue the path for `changes()`, which hands the queue to fs.watch, so the dev server sees the edit.
// The runtime's writes aren't queued: a watcher hears of its own output from the code that wrote it.
// `onChange([{ kind, path }])` hears every change to the project's own files, the editor's and the runtime's
// (`created`, `modified`, `deleted`), but not installed packages' or Next's output (/node_modules, /.next).
// Paths are the runtime's (`/` is the project root). No symlinks: a tree of files has none.
// Installed packages aren't files handed over: `dependencies` is a transport that answers for `/node_modules`
// (cached.js with `root`), and nothing else is asked of it.
import { memory } from './memory.js'

const S_IFDIR = 0o040000
const encoder = new TextEncoder()

// `tree` maps paths to strings (written as UTF-8) or bytes.
export function files(tree = {}, { dependencies = null, onChange = null } = {}) {
  const below = memory(root(dependencies))
  let queued = []
  let seeding = true // the files handed over aren't changes

  // Every change goes through here, so `onChange` hears of the runtime's own writes as well as the editor's.
  const layer = {
    send(op, path, data) {
      const watched = onChange && !seeding && edits.has(op) && isProjectFile(path)
      const existed = watched && below.send('lstat', path).status === 200
      // A recursive mkdir makes the folders above too: each one it made is a change.
      const made = watched && op === 'mkdir' && data?.recursive ? missingAbove(path) : []
      const answer = below.send(op, path, data)
      if (!watched || answer.status !== 200) return answer
      if (made.length) onChange(made.map((folder) => ({ kind: 'created', path: folder })))
      if (op === 'rename') onChange([{ kind: 'deleted', path }, ...(isProjectFile(data.to) ? [{ kind: 'created', path: data.to }] : [])])
      else if (op === 'rm' || op === 'unlink') onChange([{ kind: 'deleted', path }])
      else if (!existed) onChange([{ kind: 'created', path }])
      else if (op === 'write') onChange([{ kind: 'modified', path }])
      return answer
    },
    sendAsync: async (op, path, data) => layer.send(op, path, data),
  }

  function put(path, contents) {
    const bytes = typeof contents === 'string' ? encoder.encode(contents) : contents
    const parent = path.slice(0, path.lastIndexOf('/')) || '/'
    if (parent !== '/') check(layer.send('mkdir', parent, { recursive: true }), 'mkdir', parent)
    check(layer.send('write', path, { bytes }), 'write', path)
  }

  // The folders above `path` that don't exist yet, outermost first.
  function missingAbove(path) {
    const missing = []
    for (let at = path.slice(0, path.lastIndexOf('/')); at; at = at.slice(0, at.lastIndexOf('/'))) {
      if (below.send('lstat', at).status === 200) break
      missing.unshift(at)
    }
    return missing
  }

  for (const [path, contents] of Object.entries(tree)) put(confined(path), contents)
  seeding = false

  return {
    send: layer.send,
    sendAsync: layer.sendAsync,
    changes: async () => queued.splice(0),
    write(path, contents) {
      path = confined(path)
      const kind = layer.send('lstat', path).status === 200 ? 'changed' : 'added'
      put(path, contents)
      queued.push({ path, kind })
    },
    // An installed package's file (install.js): not the editor's, so not queued for the watcher.
    place(path, contents) {
      put(confined(path), contents)
    },
    // `recursive` false refuses a folder that isn't empty (ENOTEMPTY), as Node's rm does.
    remove(path, { recursive = true } = {}) {
      path = confined(path)
      if (layer.send('lstat', path).status !== 200) return
      check(layer.send('rm', path, recursive ? { recursive: true } : { folder: true }), 'rm', path)
      queued.push({ path, kind: 'removed' })
    },
    // A folder and any parents missing.
    mkdir(path) {
      path = confined(path)
      check(layer.send('mkdir', path, { recursive: true }), 'mkdir', path)
      queued.push({ path, kind: 'added' })
    },
    rename(from, to) {
      from = confined(from)
      to = confined(to)
      const parent = to.slice(0, to.lastIndexOf('/')) || '/'
      if (parent !== '/') check(layer.send('mkdir', parent, { recursive: true }), 'mkdir', parent)
      check(layer.send('rename', from, { to }), 'rename', from)
      queued.push({ path: from, kind: 'removed' }, { path: to, kind: 'added' })
    },
  }
}

const edits = new Set(['write', 'mkdir', 'rm', 'unlink', 'rename'])

// The project's own files: not installed packages, not Next's output.
function isProjectFile(path) {
  return !['/node_modules', '/.next'].some((folder) => path === folder || path.startsWith(`${folder}/`))
}

// Below the layer: the root folder, holding `node_modules` when there are dependencies.
function root(dependencies) {
  const installed = (path) => dependencies && (path === '/node_modules' || path.startsWith('/node_modules/'))
  return {
    send(op, path) {
      if (installed(path)) return dependencies.send(op, path)
      if (path !== '/') return { status: 404, body: encoder.encode('{"code":"ENOENT"}') }
      if (op === 'stat' || op === 'lstat') return answer({ mode: S_IFDIR | 0o755, size: 64, mtimeMs: 0 })
      if (op === 'readdir') {
        const hasPackages = dependencies && dependencies.send('stat', '/node_modules').status === 200
        return answer(hasPackages ? [{ name: 'node_modules', type: 'directory' }] : [])
      }
      if (op === 'realpath') return answer({ path: '/' })
      return { status: 400, body: encoder.encode('{"code":"EISDIR"}') }
    },
  }
}

function answer(value) {
  return { status: 200, body: encoder.encode(JSON.stringify(value)) }
}

// An absolute path inside the root, whether given as `app/page.tsx` or `/app/page.tsx`.
export function confined(path) {
  const parts = path.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.length === 0 || parts.includes('..')) throw Object.assign(new Error(`"${path}" is not a file inside the project`), { code: 'EACCES' })
  return '/' + parts.join('/')
}

function check(response, op, path) {
  if (response.status === 200) return
  const { code } = JSON.parse(new TextDecoder().decode(response.body))
  throw Object.assign(new Error(`${code}: ${op} ${path}`), { code })
}
