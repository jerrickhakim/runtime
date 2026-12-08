import EventEmitter from './events.js'

// fs.watch and fs.watchFile. The phone gives the worker no file events, so while anything is watched
// the project's own files are polled every `interval` ms (`changes`, from cached.js), and each change goes to
// the watchers of the path, of its folder, and of any folder above it watched recursively, as Darwin reports
// them: `rename` for a path added or removed, `change` for one written. `check` looks at once, for a save the
// app knows of, so Next's watcher has the change before the page reloads. The runtime's own writes (`own`) go to
// watchers too, as Node's fs.watch reports a process's own: webpack recompiles when Contentlayer, in the same
// process, writes .contentlayer/generated, which the first compile found missing.
// The runtime's own writes that aren't reported: build output and installed packages, which dev servers tell their
// watchers to ignore. Here those watchers exist anyway (Next's on .next/server), so Next's manifests, rewritten at
// every compile, started the next compile: a rebuild each second.
const UNREPORTED = /\/(\.next|node_modules|\.git)(\/|$)/

// Runtimes over the same files (`shared`, their transport), as a dev server and the child processes it starts are:
// each one's writes reach the others' watchers too, as an OS reports a write to every process watching. Next 15's
// server compiles in a child process, and Contentlayer writes from the one that loaded next.config.
const sharing = new WeakMap() // shared → the watchings over it
// A process nobody waits on to end (the page's own) counts nothing.
const UNCOUNTED = () => ({ ref() {}, unref() {}, release() {} })

// `hold()` is the process's liveness (runtime.js): a watcher keeps the process alive while it's open, unless it was
// made with `persistent: false` or unref'd, as Node's do. The polling itself doesn't.
export function createWatching({ changes, stat, interval = 1000, shared = null, hold = UNCOUNTED }) {
  const watchers = new Set()
  const fileWatchers = new Map() // path → { listeners, last }
  let ownChanges = [] // writes by this runtime, or another over the same files, since the last look
  let polling = false
  let looking = null

  // One look at a time: a check during a poll waits for it, then looks again.
  async function check() {
    while (looking) await looking
    looking = look().finally(() => (looking = null))
    return looking
  }

  async function poll() {
    await check()
    if (watchers.size || fileWatchers.size) setTimeout(poll, interval)
    else polling = false
  }

  // The changes since the last look, delivered to the watchers; their count.
  async function look() {
    let changed = ownChanges
    ownChanges = []
    try {
      changed = [...changed, ...await changes()]
    } catch {
      // A failed look is tried again on the next one.
    }
    for (const { path, kind } of changed) {
      const type = kind === 'changed' ? 'change' : 'rename'
      for (const watcher of watchers) {
        const relative = relativeTo(watcher.path, path, watcher.recursive)
        if (relative !== null) watcher.emit('change', type, relative)
      }
      const watched = fileWatchers.get(path)
      if (watched) {
        const current = statOrEmpty(path)
        for (const listener of watched.listeners) listener(current, watched.last)
        watched.last = current
      }
    }
    return changed.length
  }

  function start() {
    if (polling) return
    polling = true
    setTimeout(poll, interval)
  }

  function statOrEmpty(path) {
    try {
      return stat(path)
    } catch {
      return { mtimeMs: 0, size: 0, isFile: () => false, isDirectory: () => false }
    }
  }

  const self = {
    heard(path, kind) {
      if (watchers.size || fileWatchers.size) ownChanges.push({ path, kind })
    },
  }
  if (shared) {
    if (!sharing.has(shared)) sharing.set(shared, new Set())
    sharing.get(shared).add(self)
  }

  return {
    check,
    // Whether anything watches: a write is only worth reporting then.
    watching: () => watchers.size > 0 || fileWatchers.size > 0,
    own(path, kind) {
      if (UNREPORTED.test(path)) return
      for (const one of shared ? sharing.get(shared) : [self]) one.heard(path, kind)
    },
    watch(path, options, listener) {
      if (typeof options === 'function') [listener, options] = [options, {}]
      if (typeof options === 'string') options = { encoding: options }
      const watcher = new EventEmitter()
      watcher.path = String(path)
      watcher.recursive = Boolean(options?.recursive)
      if (listener) watcher.on('change', listener)
      const token = hold()
      if (options?.persistent === false) token.unref()
      watcher.close = () => {
        token.release()
        watchers.delete(watcher)
        watcher.emit('close')
      }
      watcher.ref = () => (token.ref(), watcher)
      watcher.unref = () => (token.unref(), watcher)
      watchers.add(watcher)
      start()
      return watcher
    },
    watchFile(path, options, listener) {
      if (typeof options === 'function') [listener, options] = [options, {}]
      const file = String(path)
      if (!fileWatchers.has(file)) {
        const token = hold()
        if (options?.persistent === false) token.unref()
        fileWatchers.set(file, { listeners: new Set(), last: statOrEmpty(file), token })
      }
      fileWatchers.get(file).listeners.add(listener)
      start()
    },
    unwatchFile(path, listener) {
      const watched = fileWatchers.get(String(path))
      if (!watched) return
      if (listener) watched.listeners.delete(listener)
      if (!listener || !watched.listeners.size) {
        watched.token.release()
        fileWatchers.delete(String(path))
      }
    },
  }
}

// The name a watcher of `folder` reports for `path`: its own name when it's the folder or in it, the path
// below it when watching recursively; null when the watcher doesn't see it.
function relativeTo(folder, path, recursive) {
  if (path === folder) return path.slice(path.lastIndexOf('/') + 1)
  const prefix = folder === '/' ? '/' : `${folder}/`
  if (!path.startsWith(prefix)) return null
  const rest = path.slice(prefix.length)
  return recursive || !rest.includes('/') ? rest : null
}
