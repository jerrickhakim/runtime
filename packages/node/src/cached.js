// A transport that answers most fs calls inside the worker, so few of them pay for a round trip.
// The first call fetches `tree-light`, every entry's metadata with links as written except inside node_modules
// folders, which load as a lookup first reaches them (`list` a node_modules folder, `tree` a package). After that, stat, lstat,
// readdir and realpath resolve paths in memory, following links as the kernel does. A read fetches many
// files at once: the whole node_modules package it sits in (`pack`), or, when that's too big or there is no
// package, its folder (`pack-folder`). Big files come alone. Packs are kept within `budget` bytes.
// Answers keep the routes' shapes, so fs.js reads them as it reads the server's.
// The tree is a snapshot taken at the first call; `refresh()` drops it, and the packs with it. `changes()`
// brings it up to date with the project's own files (`sources`: not node_modules, .next or .git), and says
// which paths changed, so fs.watch can tell the dev server.
// Paths match whatever their Unicode form, as APFS matches them; listings keep each name as stored.
// With `root` (a node_modules folder), only that folder is asked about: the first call `list`s it instead of
// taking the whole tree, and nothing outside it exists. That serves a session's packages without the server
// ever being asked about its sources.
// With `warm` (a file in a folder the app keeps on disk), a run remembers the packages and packs it fetched
// (`saveWarm()` writes them there), and the next run asks for them all in one `batch` right after the tree,
// instead of a round trip each as it reaches them. The answers are the server's as they are now; only the list
// of what to ask comes from the last run, so a stale one costs a request or two, never a wrong answer.

import { answer } from './answers.js'
import { isShared } from './shared.js'
import { isPersisted } from './memory.js'

const S_IFMT = 0o170000
const S_IFDIR = 0o040000
const S_IFLNK = 0o120000
const S_IFREG = 0o100000
// The calls that only look, which a path that doesn't exist fails with ENOENT.
const LOOKUPS = new Set(['stat', 'lstat', 'readdir', 'realpath', 'readlink', 'read'])
// Darwin's MAXSYMLINKS.
const MAX_LINKS = 32
// NodeFS's packLimit and packFileLimit: the most a pack carries, and the largest file it takes.
const PACK_LIMIT = 32 << 20
const PACK_FILE_LIMIT = 4 << 20
// A package or folder with more files than this isn't packed: an app reads few of them (large-next-app read 24 of
// lucide-react's 4,029 icons, 0.25 of its 25 MB, and 13 of caniuse-lite's 841), so its folders come instead, and
// files alone where a folder is that big too (lucide's icons).
const PACK_FILE_COUNT = 500
// The most files a read ahead asks for one by one (readAhead).
const READ_AHEAD_FILES = 64

const encoder = new TextEncoder()
const decoder = new TextDecoder()

// A lookup reached a folder whose entries aren't loaded yet: `op` on `folder` loads them.
class Unloaded {
  constructor(op, folder) {
    this.op = op
    this.folder = folder
  }
}

// A path that fails as the kernel would fail it, by errno name.
class Refusal {
  constructor(code) {
    this.code = code
  }
}

// The requests a warm list keeps: how installed packages load, and the files they hold.
const WARM_OPS = new Set(['tree', 'list', 'pack', 'pack-folder'])

export function cached(transport, { budget = 64 << 20, root = null, warm = null } = {}) {
  let entries = null // key(path) → { path, mode, size, mtimeMs, link?, outside? }
  let children = null // key(folder path) → names as stored
  const packs = new Map() // "pack /node_modules/x" or "pack-folder /src" → { files: key(path) → bytes, bytes }, oldest first
  // Installed packages' package.json files read alone (key(path) → bytes): resolving asks for some more than once
  // (next's, twice before Next is created), and the store keeps a read only once its file worker has written it.
  const manifests = new Map()
  const unpackable = new Set()
  let packedBytes = 0
  let generation = 0
  const pending = new Map() // operation and path → one fetch and cache update
  // Installed packages load as a lookup first reaches them: key(folder) → the request that loads it, `list` (its
  // own entries) for a node_modules folder, a scope or a package store, `tree` (everything) for a package.
  const unloaded = new Map()
  // What lookup answered, by path and whether the last link is followed: the physical path, or the Refusal. Next
  // resolves the same paths again and again, and each lookup walks from the root. Cleared whenever the snapshot
  // changes (forget).
  const resolved = new Map()
  const forget = () => resolved.clear()
  // A server without `tree-light` (it answers 404) gets the whole tree asked for at once.
  let whole = false
  // What this run fetched that a warm list keeps, in order, as [op, path, bytes]; how many of them are saved.
  const fetched = []
  const fetchedKeys = new Set()
  let saved = 0
  let warmed = false

  function remember([op, path], response) {
    const name = `${op} ${path}`
    if (!WARM_OPS.has(op) || response.status !== 200 || fetchedKeys.has(name)) return
    fetchedKeys.add(name)
    fetched.push([op, path, response.body.length])
  }

  // Once, right after the tree: what the last run fetched, asked for in one batch and kept as if fetched one by
  // one, in the same order, so each package's folder is listed before the package. Packs stop short of the
  // budget, so none pushes out another before it's read.
  function warmUp() {
    if (warmed || !warm || !transport.batch) return
    warmed = true
    let list
    try {
      const response = transport.send('read', warm)
      if (response.status !== 200) return
      list = JSON.parse(decoder.decode(response.body)).fetched
    } catch {
      return
    }
    if (!Array.isArray(list)) return
    // With a store that fetches ahead, the whole list goes to it, in the background, and each is taken when reached.
    const listed = list.filter(([op, path]) => WARM_OPS.has(op) && typeof path === 'string' && !transport.cheap?.(op, path))
    if (transport.ahead?.(listed.map(([op, path]) => [op, path])) != null) return
    const requests = []
    let packBytes = 0
    for (const [op, path, bytes] of list) {
      if (!WARM_OPS.has(op) || typeof path !== 'string') continue
      // What the transport answers cheaply (the OPFS store) is read when it's reached, not all of it now: the
      // last run's list is ~200 MB of packs, and much of it isn't read again.
      if (transport.cheap?.(op, path)) continue
      if (op === 'pack' || op === 'pack-folder') {
        if (packBytes + bytes > budget * 0.75) continue
        packBytes += bytes
      }
      requests.push([op, path])
    }
    if (!requests.length) return
    const responses = transport.batch(requests)
    if (!responses) return
    requests.forEach((request, index) => {
      absorb(request, responses[index])
      remember(request, responses[index])
    })
  }

  function load(response, light) {
    if (response.status !== 200) throw new Error(`tree failed with ${response.status}`)
    forget()
    entries = new Map()
    children = new Map()
    unloaded.clear()
    take(json(response.body), '/')
    if (light) for (const found of entries.values()) if (typeOf(found) === S_IFDIR && found.path.endsWith('/node_modules')) unloaded.set(key(found.path), 'list')
  }

  // Only `root` and the folders above it, which hold nothing else; `root` missing leaves just "/".
  function loadRoot(response) {
    forget()
    entries = new Map()
    children = new Map()
    unloaded.clear()
    if (response.status !== 200) {
      entries.set('/', { path: '/', mode: S_IFDIR | 0o755, size: 64, mtimeMs: 0 })
      return
    }
    const parts = root.split('/').filter(Boolean)
    for (let depth = 0; depth < parts.length; depth++) {
      const folder = join(parts.slice(0, depth))
      entries.set(key(folder), { path: folder, mode: S_IFDIR | 0o755, size: 64, mtimeMs: 0 })
      children.set(key(folder), [parts[depth]])
    }
    take(json(response.body), root)
    markInside(root)
  }

  // Adds a listing's entries below `top` to the snapshot.
  function take(listing, top) {
    forget()
    for (const found of listing) {
      entries.set(key(found.path), found)
      if (found.path === top) continue
      const parent = key(parentOf(found.path))
      if (!children.has(parent)) children.set(parent, [])
      children.get(parent).push(found.path.slice(found.path.lastIndexOf('/') + 1))
    }
  }

  // A listed folder's subfolders: inside node_modules, a scope (`@next`) or a store (`.bun`, `.pnpm`) is listed
  // in turn and anything else is a package, loaded whole; inside a scope, packages; inside a store, listed.
  function markInside(folder) {
    forget()
    const name = folder.slice(folder.lastIndexOf('/') + 1)
    const parentName = parentOf(folder).slice(parentOf(folder).lastIndexOf('/') + 1)
    const scope = name.startsWith('@') && parentName === 'node_modules'
    for (const child of children.get(key(folder)) ?? []) {
      const path = join([folder, child])
      if (typeOf(entry(path)) !== S_IFDIR) continue
      const isPackage = name === 'node_modules' ? !child.startsWith('@') && !child.startsWith('.') : scope
      unloaded.set(key(path), isPackage ? 'tree' : 'list')
    }
  }

  const entry = (path) => entries.get(key(path))

  // Whether the snapshot may have the path: anything but a lookup that ends in ENOENT (a folder not loaded yet, a
  // link that leaves the project) counts as may.
  function inSnapshot(path) {
    try {
      lookup(path, false)
      return true
    } catch (error) {
      return !(error instanceof Refusal && error.code === 'ENOENT')
    }
  }

  // Whether a pack of the folder is worth asking for, from the tree: its regular files up to PACK_FILE_LIMIT, its
  // subfolders' too when `recursive`, links not followed, within PACK_LIMIT bytes and PACK_FILE_COUNT files. The
  // server reads files until a pack passes PACK_LIMIT before refusing it (2.5 s for Next on an iPhone), so one
  // known to be too big isn't asked for.
  function packable(folder, recursive) {
    let total = 0
    let files = 0
    const folders = [folder]
    while (folders.length) {
      const next = folders.pop()
      for (const name of children.get(key(next)) ?? []) {
        const child = join([next, name])
        const found = entry(child)
        if (typeOf(found) === S_IFDIR && recursive) folders.push(child)
        else if (typeOf(found) === S_IFREG && found.size <= PACK_FILE_LIMIT) {
          total += found.size
          if (total > PACK_LIMIT || ++files > PACK_FILE_COUNT) return false
        }
      }
    }
    return true
  }

  // The physical path `path` names, following links on the way and the last one only when `followLast`.
  function lookup(path, followLast) {
    const memo = (followLast ? '1' : '0') + path
    const known = resolved.get(memo)
    if (typeof known === 'string') return known
    if (known) throw known
    try {
      const physical = walk(path, followLast)
      resolved.set(memo, physical)
      return physical
    } catch (error) {
      // A folder not loaded yet isn't kept: it loads, and the walk goes further.
      if (error instanceof Refusal) resolved.set(memo, error)
      throw error
    }
  }

  // The path built as a string as it goes, the folders before each step kept for `..`: joining the parts again at
  // each step cost more the deeper the path, and lookups run tens of thousands of times a start.
  function walk(path, followLast) {
    const parts = path.split('/').filter(Boolean)
    let at = 0
    let current = '/'
    const above = []
    let links = 0
    while (at < parts.length) {
      const part = parts[at++]
      if (part === '.') continue
      if (part === '..') {
        if (!above.length) throw new Refusal('EACCES')
        current = above.pop()
        continue
      }
      const folder = key(current)
      if (typeOf(entries.get(folder)) !== S_IFDIR) throw new Refusal('ENOTDIR')
      if (unloaded.size && unloaded.has(folder)) throw new Unloaded(unloaded.get(folder), current)
      const found = entries.get(key(current === '/' ? '/' + part : current + '/' + part))
      if (!found) throw new Refusal('ENOENT')
      if (typeOf(found) === S_IFLNK && (at < parts.length || followLast)) {
        if (++links > MAX_LINKS) throw new Refusal('ELOOP')
        if (found.outside) throw new Refusal('EACCES')
        if (found.link.startsWith('/')) {
          current = '/'
          above.length = 0
        }
        parts.splice(at, 0, ...found.link.split('/').filter(Boolean))
        continue
      }
      // The name as stored, so realpath answers it as the kernel does.
      above.push(current)
      const name = found.path.slice(found.path.lastIndexOf('/') + 1)
      current = current === '/' ? '/' + name : current + '/' + name
    }
    return current
  }

  // The answer, or the request it needs first: `{ need: [op, path] }`. `peek` (a read ahead) only asks what a read
  // would need: a file that's here answers `{ status: 200 }`, its bytes neither copied nor marked as used.
  function answer(op, path, peek = false) {
    if (root && path !== root && !path.startsWith(root + '/') && !root.startsWith(path === '/' ? '/' : path + '/')) return refuse('ENOENT')
    if (!entries) return { need: root ? ['list', root] : [whole ? 'tree' : 'tree-light', '/'] }
    // Next's output changes as it runs, and the snapshot predates it. What this runtime writes there, memory.js
    // answers before asking here, so what reaches here is on disk or nowhere. On disk are the folders memory.js
    // copies there (isPersisted), which other threads write too, and whatever was there when the snapshot was
    // taken: those are asked. Anything else the snapshot doesn't have doesn't exist, and isn't asked about (Next
    // looks for hundreds of its files before writing them).
    if (path.includes('/.next/')) {
      if (isPersisted(path) || !LOOKUPS.has(op) || inSnapshot(path)) return { need: [op, path] }
      return refuse('ENOENT')
    }
    try {
      switch (op) {
        case 'stat':
        case 'lstat': {
          const { mode, size, mtimeMs } = entry(lookup(path, op === 'stat'))
          return ok({ mode, size, mtimeMs })
        }
        case 'readdir': {
          const folder = lookup(path, true)
          if (typeOf(entry(folder)) !== S_IFDIR) throw new Refusal('ENOTDIR')
          if (unloaded.has(key(folder))) throw new Unloaded(unloaded.get(key(folder)), folder)
          const names = children.get(key(folder)) ?? []
          return ok(names.map((name) => ({ name, type: direntType(entry(join([folder, name]))) })))
        }
        case 'realpath':
          return ok({ path: lookup(path, true) })
        case 'readlink': {
          const link = entry(lookup(path, false))
          if (typeOf(link) !== S_IFLNK) throw new Refusal('EINVAL')
          if (link.outside) throw new Refusal('EACCES')
          return ok({ path: link.link })
        }
        case 'read': {
          const file = lookup(path, true)
          if (typeOf(entry(file)) === S_IFDIR) throw new Refusal('EISDIR')
          // A package.json alone doesn't bring its package: resolving reads one in every package it passes
          // (react-dom's brought 7.3 MB, typescript's 12 MB, for nothing else read), so it comes alone unless its
          // package is already here.
          const alone = file.endsWith('/package.json')
          const known = alone && manifests.get(key(file))
          if (known) return peek ? { status: 200 } : { status: 200, body: known.slice() }
          const tries = [['pack', packageOf(file)], ['pack-folder', parentOf(file)]]
          for (const [op, folder] of tries) {
            if (!folder || unpackable.has(`${op} ${folder}`)) continue
            const pack = packs.get(`${op} ${folder}`)
            // Unless the store has the pack: then it costs no round trip (a package read before is stored as its
            // pack, so its package.json alone would be a trip to Swift each run).
            if (!pack && alone && !transport.cheap?.(op, folder)) continue
            if (!pack && !packable(folder, op === 'pack')) {
              unpackable.add(`${op} ${folder}`)
              continue
            }
            if (!pack) return { need: [op, folder] }
            const bytes = pack.files.get(key(file))
            if (bytes && peek) return { status: 200, bytes }
            if (bytes) {
              // Last to be pushed out of the budget, as the most recently used: Next's busiest packages were the
              // oldest, so they went first and were fetched again.
              packs.delete(`${op} ${folder}`)
              packs.set(`${op} ${folder}`, pack)
              // A copy: the caller may change what it gets, and the pack is shared.
              return { status: 200, body: bytes.slice() }
            }
          }
          return { need: ['read', file] }
        }
      }
    } catch (error) {
      if (error instanceof Refusal) return refuse(error.code)
      if (error instanceof Unloaded) return { need: [error.op, error.folder] }
      throw error
    }
    return { need: [op, path] }
  }

  // Keeps what a request brought; false when its response is the answer itself.
  function absorb([op, path], response) {
    if (root && !entries && op === 'list' && path === root) {
      loadRoot(response)
      return true
    }
    if (op === 'tree-light' && response.status === 404) {
      whole = true
      return true
    }
    if ((op === 'tree' || op === 'tree-light') && path === '/') {
      load(response, op === 'tree-light')
      return true
    }
    if (op === 'tree' || op === 'list') {
      forget()
      unloaded.delete(key(path))
      if (response.status !== 200) return true
      take(json(response.body), path)
      if (op === 'list') markInside(path)
      return true
    }
    // An installed package's (one in the project changes as it's edited).
    if (op === 'read' && response.status === 200 && path.endsWith('/package.json') && path.includes('/node_modules/')) manifests.set(key(path), response.body.slice())
    if (op !== 'pack' && op !== 'pack-folder') return false
    if (response.status !== 200) {
      unpackable.add(`${op} ${path}`)
      return true
    }
    const files = unpack(response.body)
    packedBytes -= packs.get(`${op} ${path}`)?.bytes ?? 0
    packs.set(`${op} ${path}`, { files, bytes: response.body.length })
    packedBytes += response.body.length
    while (packedBytes > budget && packs.size > 1) {
      const [oldest, { bytes }] = packs.entries().next().value
      packs.delete(oldest)
      packedBytes -= bytes
    }
    return true
  }

  return {
    send(op, path) {
      if (isShared(path)) return transport.send(op, path)
      for (;;) {
        const answered = answer(op, path)
        if (!answered.need) return answered
        const response = transport.send(...answered.need)
        remember(answered.need, response)
        if (!absorb(answered.need, response)) return response
        if (entries && !root) warmUp()
      }
    },
    async sendAsync(op, path) {
      if (isShared(path)) return transport.sendAsync(op, path)
      for (;;) {
        const answered = answer(op, path)
        if (!answered.need) return answered
        const requestKey = JSON.stringify(answered.need)
        let request = pending.get(requestKey)
        if (!request) {
          const started = generation
          request = Promise.resolve().then(() => transport.sendAsync(...answered.need)).then((response) => {
            if (started !== generation) return { stale: true }
            remember(answered.need, response)
            const absorbed = absorb(answered.need, response)
            if (absorbed && entries && !root) warmUp()
            return { response, absorbed }
          }).finally(() => {
            if (pending.get(requestKey) === request) pending.delete(requestKey)
          })
          pending.set(requestKey, request)
        }
        const result = await request
        if (result.stale || result.absorbed) continue
        // Direct reads are shared too; each caller owns its returned bytes.
        return { ...result.response, body: result.response.body.slice() }
      }
    },
    // Whether a read ahead can find anything: with a transport that fetches ahead, once its store has missed something.
    readsAhead: () => Boolean(transport.ahead && entries && !root && transport.missed?.()),
    // Fetches ahead, in the background, what the reads the loader expects next will need (module.js): each of `groups`
    // is a module's candidate files, likeliest first, and the first that may exist decides. Only with a transport
    // that fetches ahead (the OPFS store); a read of what's on its way waits for it. Answers `here`, the files that
    // are already here as [path, bytes] (the pack's own bytes: not to be changed), whose requests the loader looks at
    // next, and how many requests the transport sent (`needs`).
    readAhead(groups) {
      const here = []
      if (!transport.ahead || !entries || root) return { here, needs: 0 }
      const needs = []
      const seen = new Set()
      let alone = 0
      for (const candidates of groups) {
        for (const file of candidates) {
          if (isShared(file) || file.includes('/.next/')) break
          let answered
          try {
            answered = answer('read', file, true)
          } catch {
            break
          }
          if (answered.status === 200) {
            if (answered.bytes) here.push([file, answered.bytes])
            break
          }
          if (!answered.need) continue
          const [op, folder] = answered.need
          const name = `${op} ${folder}`
          // Files alone (a folder too big to pack, as lucide-react's 4,000 icons) only up to READ_AHEAD_FILES a call.
          if (op === 'read' && ++alone > READ_AHEAD_FILES) break
          // What the store has already costs no wait: not asked again, nor counted.
          if (!seen.has(name) && (WARM_OPS.has(op) || op === 'read') && !transport.cheap?.(op, folder)) {
            seen.add(name)
            needs.push(answered.need)
          }
          // A package not listed yet: its package.json comes with its tree, and its pack once the tree shows it's
          // small enough to be one (`whenPackable`, as packable decides).
          if (op === 'tree' && file === `${folder}/package.json`) {
            if (!transport.cheap?.('read', file)) needs.push(['read', file])
            if (!unpackable.has(`pack ${folder}`) && !transport.cheap?.('pack', folder)) needs.push(['pack', folder, { whenPackable: { files: PACK_FILE_COUNT, bytes: PACK_LIMIT, fileBytes: PACK_FILE_LIMIT } }])
          }
          // A package.json read alone means its package is here, listed: its pack comes too when a read takes it.
          if (op === 'read' && folder.endsWith('/package.json')) {
            const folderOf = packageOf(folder)
            if (folderOf && !packs.has(`pack ${folderOf}`) && !unpackable.has(`pack ${folderOf}`) && !transport.cheap?.('pack', folderOf) &&
              packable(folderOf, true)) needs.push(['pack', folderOf])
          }
          break
        }
      }
      return { here, needs: needs.length ? transport.ahead(needs) ?? 0 : 0 }
    },
    // Writes what this run fetched to `warm`, for the next run's batch, when it fetched more since the last time.
    saveWarm() {
      if (!warm || !transport.persist || fetched.length === saved) return false
      const bytes = encoder.encode(JSON.stringify({ fetched }))
      if (transport.persist('write', warm, {}, bytes) !== 200) return false
      saved = fetched.length
      return true
    },
    // Each path added, changed or removed since the snapshot, as { path, kind }; the snapshot takes them in.
    async changes() {
      if (!entries || root) return []
      const response = await transport.sendAsync('sources', '/')
      if (response.status !== 200) return []
      const now = new Map(json(response.body).map((one) => [key(one.path), one]))
      const changed = []
      for (const [path, one] of now) {
        const before = entries.get(path)
        if (before && before.mtimeMs === one.mtimeMs && before.size === one.size && before.mode === one.mode && before.link === one.link) continue
        if (!before && one.path !== '/') children.get(key(parentOf(one.path)))?.push(one.path.slice(one.path.lastIndexOf('/') + 1))
        entries.set(path, one)
        changed.push({ path: one.path, kind: before ? 'changed' : 'added' })
      }
      for (const [path, before] of entries) {
        if (now.has(path) || inSkippedFolder(before.path)) continue
        entries.delete(path)
        children.delete(path)
        const siblings = children.get(key(parentOf(before.path)))
        const name = before.path.slice(before.path.lastIndexOf('/') + 1)
        if (siblings) siblings.splice(siblings.findIndex((one) => key(one) === key(name)), 1)
        changed.push({ path: before.path, kind: 'removed' })
      }
      if (changed.length) {
        generation++
        pending.clear()
        forget()
      }
      // A changed file's folder pack is stale; reads take it again.
      for (const { path } of changed) {
        const folder = `pack-folder ${parentOf(path)}`
        unpackable.delete(folder)
        const pack = packs.get(folder)
        if (!pack) continue
        packs.delete(folder)
        packedBytes -= pack.bytes
      }
      return changed
    },
    refresh() {
      forget()
      generation++
      pending.clear()
      entries = null
      children = null
      unloaded.clear()
      packs.clear()
      manifests.clear()
      unpackable.clear()
      packedBytes = 0
    },
  }
}

// Whether the path is in a folder `sources` leaves out: installed packages, Next's output, git.
const SKIPPED_FOLDER = /(?:^|\/)(?:node_modules|\.next|\.git)(?:\/|$)/
function inSkippedFolder(path) {
  return SKIPPED_FOLDER.test(path)
}

// The package folder a file sits in, innermost first: /node_modules/react, /node_modules/@scope/name.
export function packageOf(file) {
  const at = file.lastIndexOf('/node_modules/')
  if (at < 0) return null
  const rest = file.slice(at + '/node_modules/'.length).split('/')
  const depth = rest[0].startsWith('@') ? 2 : 1
  if (rest.length <= depth) return null
  return file.slice(0, at) + '/node_modules/' + rest.slice(0, depth).join('/')
}

// A pack: a 4-byte big-endian header length, the header ([{ path, size }]), then each file's bytes in order.
function unpack(body) {
  const length = new DataView(body.buffer, body.byteOffset, body.byteLength).getUint32(0)
  const header = JSON.parse(decoder.decode(body.subarray(4, 4 + length)))
  const files = new Map()
  let offset = 4 + length
  for (const { path, size } of header) {
    files.set(key(path), body.subarray(offset, offset + size))
    offset += size
  }
  return files
}

// ASCII is already in NFC, so only a path with other characters is normalized.
const NON_ASCII = /[^\x00-\x7f]/
function key(path) {
  return NON_ASCII.test(path) ? path.normalize('NFC') : path
}

function typeOf(entry) {
  return entry.mode & S_IFMT
}

function direntType(entry) {
  const type = typeOf(entry)
  return type === S_IFREG ? 'file' : type === S_IFDIR ? 'directory' : type === S_IFLNK ? 'symlink' : 'other'
}

function join(parts) {
  let joined = ''
  for (const part of parts) {
    if (part === '/') continue
    joined += '/' + (part.charCodeAt(0) === 47 ? part.replace(/^\/+/, '') : part)
  }
  return joined || '/'
}

function parentOf(path) {
  return path.slice(0, path.lastIndexOf('/')) || '/'
}

function ok(value) {
  return answer(200, value)
}

function refuse(code) {
  return answer(code === 'ENOENT' || code === 'ENOTDIR' ? 404 : code === 'EACCES' ? 403 : 400, { code })
}

function json(body) {
  return JSON.parse(decoder.decode(body))
}
