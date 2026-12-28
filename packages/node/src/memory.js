// A writable layer over a read-only transport: what code writes (files, folders, removals,
// renames) is kept in memory, and reads of those paths come from here; everything else goes down to the
// transport. The project on disk isn't changed, which suits a dev server's output (`.next`), except that
// writes in Next's cache folders are also copied to disk through `persist`, so webpack's cache
// outlives the run, and so are its static output folders, which the app serves straight from disk; a static file
// on disk whole keeps only its size and time here, and is read from disk. Answers keep the routes' shapes, so fs.js reads them as it reads the server's. Calls run
// synchronously; `sendAsync` answers the same way.

import { answer, answerValue } from './answers.js'
import { isShared } from './shared.js'

const S_IFDIR = 0o040000
const S_IFREG = 0o100000
const S_IFMT = 0o170000

// The most one persisted write carries; the app's forwarder takes requests up to 8 MB.
const PERSIST_CHUNK = 4 << 20

// Whether a path is in a folder the app keeps on disk, at any depth: Next's cache folders, and its static
// output (the JS and CSS chunks pages load).
export function isPersisted(path) {
  return PERSISTED_FOLDERS.some((folder) => `${path}/`.includes(folder))
}

const PERSISTED_FOLDERS = ['/.next/cache/', '/.next/dev/cache/', '/.next/static/', '/.next/dev/static/']

// A static file copied to disk is written beside its place and renamed into it, so the app never serves a
// chunk half written. Cache files are written in place: webpack appends to them as it streams.
const PARTIAL = '.repogo-partial'

function isStatic(path) {
  return `${path}/`.includes('/.next/static/') || `${path}/`.includes('/.next/dev/static/')
}

// `persist(op, path, query, bytes)` copies a write to disk; without it, nothing is. With `persistBatch` too and
// `deferWrites(true)`, copies wait in a queue and go in one request (`flush()`, in order), not a synchronous request
// each: half a second of a Next start. A static file's bytes stay here until its copy is confirmed, so it's read from
// here meanwhile; whoever answers a request flushes first, since the app serves static files from disk. The queue
// also goes once it holds 4 MB, and a second after its last copy. Only for a runtime nothing else reads the disk
// beside (Next's server): a node run's threads read it.
// `copies` remembers the big static files it copied to disk (diskCopies in worker.js), because Next deletes its static
// output at every start and writes it again, the same 12 MB main-app.js among it: a remembered file Next deletes is
// moved aside (`aside(path)` → where to), and a write of the same bytes moves it back (`back(path, bytes)` → from
// where) instead of copying them; `done(path, bytes)` once a copy is on disk.
export function memory(transport, { persist, persistBatch, copies = null } = {}) {
  let deferred = false
  let waiting = [] // [op, path, query, bytes, result]
  let waitingBytes = 0
  let afterFlush = []
  let flushTimer = null
  // One copy to disk: { status }, filled in at once, or when the queue goes.
  function put(op, path, query = {}, bytes) {
    if (!deferred || !persistBatch) return { status: persist(op, path, query, bytes) }
    const result = { status: undefined }
    waiting.push([op, path, query, bytes, result])
    waitingBytes += bytes?.length ?? 0
    if (waitingBytes >= PERSIST_CHUNK) flush()
    else if (!flushTimer) flushTimer = setTimeout(flush, 1000)
    return result
  }
  function flush() {
    clearTimeout(flushTimer)
    flushTimer = null
    if (!waiting.length) return
    const copies = waiting
    waiting = []
    waitingBytes = 0
    const statuses = persistBatch(copies.map(([op, path, query, bytes]) => [op, path, query, bytes]))
    copies.forEach(([op, path, query, bytes, result], at) => {
      result.status = statuses ? statuses[at] : persist(op, path, query, bytes)
    })
    const callbacks = afterFlush
    afterFlush = []
    for (const callback of callbacks) callback()
  }
  const entries = new Map() // path → { mode, bytes?, mtimeMs }
  const removed = new Set() // paths deleted from the layer below; their contents are gone with them
  const opaque = new Set() // folders made again after a removal: nothing below shows through

  const isFolder = (entry) => (entry.mode & S_IFMT) === S_IFDIR

  // Whether the layer below can be asked about `path`: not under something removed, or under a folder made
  // again here.
  function reachesBelow(path) {
    for (let current = path; ; current = parentOf(current)) {
      if (removed.has(current) || opaque.has(current)) return false
      if (current === '/') return true
    }
  }

  function below(op, path) {
    if (!reachesBelow(path)) return refuse('ENOENT')
    return transport.send(op, path)
  }

  // What's at `path`: { mode, size, mtimeMs, mine } or null. `mine` is set for entries kept here.
  function look(path, follow = true) {
    const entry = entries.get(path)
    if (entry) return { mode: entry.mode, size: entry.size ?? entry.bytes?.length ?? 64, mtimeMs: entry.mtimeMs, mine: true }
    const response = below(follow ? 'stat' : 'lstat', path)
    return response.status === 200 ? answerValue(response) : null
  }

  // A stat of a path kept here is answered here; anything else is the layer below's answer as it came, rather than
  // parsed and encoded again (the stats a start makes are tens of thousands). A failure below reads as ENOENT.
  function statOf(op, path) {
    if (entries.has(path)) return answerStat(look(path, op === 'stat'))
    const response = below(op, path)
    if (response.status !== 200) throw new Refusal('ENOENT')
    return response
  }

  function requireParent(path) {
    const parent = look(parentOf(path))
    if (!parent) throw new Refusal('ENOENT')
    if ((parent.mode & S_IFMT) !== S_IFDIR) throw new Refusal('ENOTDIR')
  }

  function bytesAt(path) {
    const entry = entries.get(path)
    if (entry?.onDisk) return fromDisk(path)
    if (entry) return entry.bytes
    const response = below('read', path)
    if (response.status !== 200) throw new Refusal(answerValue(response).code)
    return response.body
  }

  // A file kept here only as its size and time, its bytes on disk (copyToDisk).
  function fromDisk(path) {
    const response = transport.send('read', path)
    if (response.status !== 200) throw new Refusal(answerValue(response).code)
    return response.body
  }

  // Most keys are outside the requested folder. Check the separator before comparing
  // the prefix, and only slice a name for a direct child. The root already ends in '/'.
  function* children(path) {
    const prefix = path === '/' ? '/' : path + '/'
    for (const key of entries.keys()) {
      if (key.length <= prefix.length || key.charCodeAt(prefix.length - 1) !== 47) continue
      if (key.startsWith(prefix) && key.indexOf('/', prefix.length) === -1) yield key
    }
  }

  function names(path) {
    const found = new Set()
    // A folder kept here may also exist below, unless it was made again after a removal.
    if (reachesBelow(path) && !opaque.has(path)) {
      const response = transport.send('readdir', path)
      if (response.status === 200) for (const { name } of answerValue(response)) found.add(name)
    }
    for (const key of children(path)) found.add(key.slice(path === '/' ? 1 : path.length + 1))
    for (const name of [...found]) {
      const child = joinPath(path, name)
      if (removed.has(child) && !entries.has(child)) found.delete(name)
    }
    return [...found].sort()
  }

  function makeFolder(path) {
    entries.set(path, { mode: S_IFDIR | 0o755, mtimeMs: Date.now() })
    if (removed.has(path)) {
      removed.delete(path)
      opaque.add(path)
    }
  }

  function remove(path) {
    for (const key of [...entries.keys()]) if (key === path || key.startsWith(path + '/')) entries.delete(key)
    for (const key of [...opaque]) if (key === path || key.startsWith(path + '/')) opaque.delete(key)
    removed.add(path)
  }

  // Copies what's at `from` (here or below) to `to`, folders with everything in them.
  function copyTree(from, to) {
    const info = look(from, false)
    if ((info.mode & S_IFMT) === S_IFDIR) {
      makeFolder(to)
      for (const name of names(from)) copyTree(joinPath(from, name), joinPath(to, name))
    } else {
      entries.set(to, { mode: info.mode, bytes: bytesAt(from), mtimeMs: Date.now() })
      removed.delete(to)
    }
  }

  const ops = {
    stat: (path) => statOf('stat', path),
    lstat: (path) => statOf('lstat', path),
    // The layer below's listing comes with each entry's type, so only the entries kept here are looked at: an
    // lstat per child would cost a call through every layer below, for each of thousands of readdirs.
    readdir(path) {
      const info = look(path)
      if (!info) throw new Refusal('ENOENT')
      if ((info.mode & S_IFMT) !== S_IFDIR) throw new Refusal('ENOTDIR')
      const types = new Map()
      if (reachesBelow(path) && !opaque.has(path)) {
        const response = transport.send('readdir', path)
        if (response.status === 200) for (const { name, type } of answerValue(response)) types.set(name, type)
      }
      for (const key of children(path)) {
        types.set(key.slice(path === '/' ? 1 : path.length + 1), typeName(entries.get(key)))
      }
      for (const name of [...types.keys()]) {
        const child = joinPath(path, name)
        if (removed.has(child) && !entries.has(child)) types.delete(name)
      }
      return ok([...types.keys()].sort().map((name) => ({ name, type: types.get(name) })))
    },
    realpath(path) {
      if (entries.has(path)) return ok({ path })
      return below('realpath', path)
    },
    read(path) {
      const entry = entries.get(path)
      if (!entry) return below('read', path)
      if (isFolder(entry)) throw new Refusal('EISDIR')
      if (entry.onDisk) return { status: 200, body: fromDisk(path) }
      return { status: 200, body: entry.bytes.slice() }
    },
    // { bytes, append, exclusive }
    write(path, { bytes, append = false, exclusive = false }) {
      const existing = look(path)
      if (existing && exclusive) throw new Refusal('EEXIST')
      if (existing && (existing.mode & S_IFMT) === S_IFDIR) throw new Refusal('EISDIR')
      if (!existing) requireParent(path)
      const before = append && existing ? bytesAt(path) : new Uint8Array(0)
      const joined = new Uint8Array(before.length + bytes.length)
      joined.set(before)
      joined.set(bytes, before.length)
      entries.set(path, { mode: existing?.mode ?? S_IFREG | 0o644, bytes: joined, mtimeMs: Date.now() })
      removed.delete(path)
      return ok({})
    },
    // { recursive } → { path }: the first folder made, as Node's recursive mkdir answers.
    mkdir(path, { recursive = false } = {}) {
      const existing = look(path)
      if (existing) {
        if (recursive && (existing.mode & S_IFMT) === S_IFDIR) return ok({ path: null })
        throw new Refusal('EEXIST')
      }
      if (!recursive) {
        requireParent(path)
        makeFolder(path)
        return ok({ path })
      }
      const missing = []
      for (let current = path; !look(current); current = parentOf(current)) missing.unshift(current)
      const parent = look(parentOf(missing[0]))
      if ((parent.mode & S_IFMT) !== S_IFDIR) throw new Refusal('ENOTDIR')
      for (const folder of missing) makeFolder(folder)
      return ok({ path: missing[0] })
    },
    // { recursive, force, folder }: `folder` is rmdir, which takes only empty folders.
    rm(path, { recursive = false, force = false, folder = false } = {}) {
      const info = look(path, false)
      if (!info) {
        if (force) return ok({})
        throw new Refusal('ENOENT')
      }
      const isDir = (info.mode & S_IFMT) === S_IFDIR
      if (folder && !isDir) throw new Refusal('ENOTDIR')
      if (isDir && !recursive && names(path).length) throw new Refusal('ENOTEMPTY')
      if (isDir && !recursive && !folder) throw new Refusal('EISDIR')
      remove(path)
      return ok({})
    },
    unlink(path) {
      const info = look(path, false)
      if (!info) throw new Refusal('ENOENT')
      if ((info.mode & S_IFMT) === S_IFDIR) throw new Refusal('EPERM')
      remove(path)
      return ok({})
    },
    // { to }
    rename(path, { to }) {
      const info = look(path, false)
      if (!info) throw new Refusal('ENOENT')
      const target = look(to, false)
      if (target && (target.mode & S_IFMT) === S_IFDIR && (info.mode & S_IFMT) !== S_IFDIR) throw new Refusal('EISDIR')
      if (!target) requireParent(to)
      if (target) remove(to)
      copyTree(path, to)
      remove(path)
      return ok({})
    },
    // { mtimeMs }
    utimes(path, { mtimeMs }) {
      if (!look(path)) throw new Refusal('ENOENT')
      const entry = entries.get(path)
      if (entry) entry.mtimeMs = mtimeMs
      return ok({})
    },
  }

  // The disk's copy of a write already kept here. Best effort: a cache that fails to save is only slower.
  function copyToDisk(op, path, data) {
    const into = isPersisted(path)
    if (op === 'write' && into && isStatic(path) && !data.append) {
      const entry = entries.get(path)
      const results = []
      const from = copies?.back(path, data.bytes)
      if (from) {
        results.push(put('rename', from, { to: path }))
      } else {
        for (let offset = 0; offset < data.bytes.length || offset === 0; offset += PERSIST_CHUNK) {
          results.push(put('write', path + PARTIAL, offset > 0 ? { append: '1' } : {}, data.bytes.subarray(offset, offset + PERSIST_CHUNK)))
        }
        results.push(put('rename', path + PARTIAL, { to: path }))
      }
      // Once it's on disk whole, the chunk is read from there: big pages' chunks are many megabytes each. Not if it
      // was written again before its copy went: that write's own copy decides.
      const settle = () => {
        if (results.every((result) => result.status === 200) && entry?.bytes && entries.get(path) === entry) {
          entries.set(path, { mode: entry.mode, size: entry.bytes.length, mtimeMs: entry.mtimeMs, onDisk: true })
          if (!from) copies?.done(path, entry.bytes)
        }
      }
      if (results.some((result) => result.status === undefined)) afterFlush.push(settle)
      else settle()
    } else if (op === 'write' && into) {
      const { bytes, append = false } = data
      for (let offset = 0; offset < bytes.length || offset === 0; offset += PERSIST_CHUNK) {
        put('write', path, append || offset > 0 ? { append: '1' } : {}, bytes.subarray(offset, offset + PERSIST_CHUNK))
      }
    } else if ((op === 'mkdir') && into) {
      put('mkdir', path)
    } else if ((op === 'rm' || op === 'unlink') && into) {
      const to = isStatic(path) ? copies?.aside(path) : null
      put(to ? 'rename' : 'rm', path, to ? { to } : {})
    } else if (op === 'rename' && into) {
      put(isPersisted(data.to) ? 'rename' : 'rm', path, isPersisted(data.to) ? { to: data.to } : {})
    } else if (op === 'rename' && isPersisted(data.to) && entries.get(data.to)?.bytes) {
      put('write', data.to, {}, entries.get(data.to).bytes)
    }
  }

  // A call in a shared folder (shared.js): reads from the disk below, writes to the disk through `persist`, and
  // nothing kept here, so every runtime sees one copy. A rename into or out of one fails as across volumes.
  function shared(op, path, data = {}) {
    if (!ops[op] || ['stat', 'lstat', 'readdir', 'realpath', 'read'].includes(op)) return transport.send(op, path)
    const saved = (status) => (status === 200 ? ok({}) : refuse('EIO'))
    switch (op) {
      case 'write': {
        const { bytes, append = false } = data
        let status = 200
        for (let offset = 0; offset < bytes.length || offset === 0; offset += PERSIST_CHUNK) {
          status = persist('write', path, append || offset > 0 ? { append: '1' } : {}, bytes.subarray(offset, offset + PERSIST_CHUNK))
          if (status !== 200) break
        }
        return saved(status)
      }
      case 'mkdir':
        return saved(persist('mkdir', path))
      case 'rm':
      case 'unlink':
        return saved(persist('rm', path))
      case 'rename':
        return isShared(path) && isShared(data.to) ? saved(persist('rename', path, { to: data.to })) : refuse('EXDEV')
      default:
        return ok({})
    }
  }

  function send(op, path, data) {
    try {
      if (persist && (isShared(path) || (op === 'rename' && isShared(data?.to ?? '')))) return shared(op, path, data)
      if (!ops[op]) return below(op, path)
      const answer = ops[op](path, data)
      if (persist && answer.status === 200) copyToDisk(op, path, data)
      return answer
    } catch (error) {
      if (error instanceof Refusal) return refuse(error.code)
      throw error
    }
  }

  return {
    send,
    // A read of what isn't kept here goes to the layer below's own async call, so reads made together (webpack
    // reads a compile's modules many at once) are fetched together rather than one blocking request at a time.
    // Anything else answers as `send` does.
    sendAsync: async (op, path, data) => {
      if (op === 'read' && transport.sendAsync && !entries.has(path) && !isShared(path) && reachesBelow(path)) return transport.sendAsync(op, path)
      return send(op, path, data)
    },
    refresh: () => transport.refresh?.(),
    // What memory.js holds (Next's output) the read ahead leaves alone (cached.js).
    ...(transport.readAhead && { readAhead: (groups) => transport.readAhead(groups), readsAhead: () => transport.readsAhead() }),
    changes: async () => (await transport.changes?.()) ?? [],
    deferWrites: (on) => {
      if (!on) flush()
      deferred = on
    },
    flush,
  }
}

class Refusal {
  constructor(code) {
    this.code = code
  }
}

function answerStat(info) {
  if (!info) throw new Refusal('ENOENT')
  return ok({ mode: info.mode, size: info.size, mtimeMs: info.mtimeMs })
}

function typeName(info) {
  const type = info.mode & S_IFMT
  return type === S_IFREG ? 'file' : type === S_IFDIR ? 'directory' : type === 0o120000 ? 'symlink' : 'other'
}

function parentOf(path) {
  return path.slice(0, path.lastIndexOf('/')) || '/'
}

function joinPath(folder, name) {
  return folder === '/' ? `/${name}` : `${folder}/${name}`
}

function ok(value) {
  return answer(200, value)
}

function refuse(code) {
  return answer(code === 'ENOENT' || code === 'ENOTDIR' ? 404 : 400, { code })
}

