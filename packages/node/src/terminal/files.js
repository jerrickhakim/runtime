// The project's files as a just-bash file system, for a terminal's shell (shell.js), mounted at /project. They are
// the session's files as its dev server has them: the terminal's worker reads and writes them through a port of
// its own to the files' holder (port-files.js portFiles), synchronously, as the session's threads do. So what the
// shell writes reaches the dev server's watcher and the session's `change` events, and what the dev server writes
// is what the shell reads. `.git` is out of reach: a shell that could rewrite it could break the repo's history.
// The held files are a tree with no symlinks, and this makes none, so no link can lead into .git or out of the
// project.

const S_IFMT = 0o170000
const S_IFREG = 0o100000
const S_IFDIR = 0o040000
const S_IFLNK = 0o120000

const messages = {
  ENOENT: 'no such file or directory', EEXIST: 'file already exists', EISDIR: 'illegal operation on a directory',
  ENOTDIR: 'not a directory', ENOTEMPTY: 'directory not empty', EACCES: 'permission denied', ENOTSUP: 'operation not supported',
  EROFS: 'read-only file system',
}
const decoder = new TextDecoder()

// Files the shell may read but not change (NodeFS's routes, until NodeFS takes the project's writes): each write
// fails as on a read-only file system.
const WRITES = new Set(['write', 'mkdir', 'rm', 'rename', 'utimes'])
export function readOnly(transport) {
  const refused = new TextEncoder().encode('{"code":"EROFS"}')
  return { send: (op, path, data) => (WRITES.has(op) ? { status: 403, body: refused } : transport.send(op, path, data)) }
}

export class ProjectFiles {
  #transport
  #mountPoint

  /** `transport` is portFiles(port)'s: `send(op, path, data)` → { status, body }, with the runtime's paths. */
  constructor(transport, { mountPoint = '' } = {}) {
    this.#transport = transport
    this.#mountPoint = mountPoint.replace(/\/+$/, '')
  }

  async readFile(path, options) {
    const encoding = (typeof options === 'string' ? options : options?.encoding) ?? 'utf8'
    return decode(await this.readFileBuffer(path), encoding)
  }

  async readFileBuffer(path) {
    return this.#send('read', 'open', path)
  }

  async writeFile(path, content, options) {
    const encoding = (typeof options === 'string' ? options : options?.encoding) ?? 'utf8'
    this.#send('write', 'open', path, { bytes: typeof content === 'string' ? encode(content, encoding) : content })
  }

  async appendFile(path, content, options) {
    const encoding = (typeof options === 'string' ? options : options?.encoding) ?? 'utf8'
    this.#send('write', 'open', path, { bytes: typeof content === 'string' ? encode(content, encoding) : content, append: true })
  }

  async exists(path) {
    return this.stat(path).then(() => true, () => false)
  }

  async stat(path) {
    return toStat(this.#json('stat', 'stat', path))
  }

  async lstat(path) {
    return toStat(this.#json('lstat', 'lstat', path))
  }

  async mkdir(path, options) {
    this.#send('mkdir', 'mkdir', path, { recursive: options?.recursive === true })
  }

  async readdir(path) {
    return (await this.readdirWithFileTypes(path)).map((entry) => entry.name)
  }

  async readdirWithFileTypes(path) {
    const entries = this.#json('readdir', 'scandir', path)
    return entries
      .filter(({ name }) => !(normalize(path) === '/' && name === '.git'))
      .map(({ name, type }) => ({ name, isFile: type === 'file', isDirectory: type === 'directory', isSymbolicLink: type === 'symlink' }))
  }

  async rm(path, options) {
    const stat = await this.lstat(path).catch((error) => {
      if (options?.force && error.code === 'ENOENT') return null
      throw error
    })
    if (!stat) return
    if (stat.isDirectory && !options?.recursive) throw fsError('EISDIR', 'rm', this.#shown(path))
    this.#send('rm', 'rm', path, { recursive: options?.recursive === true })
  }

  async cp(src, dest, options) {
    const stat = await this.stat(src)
    if (!stat.isDirectory) return this.writeFile(dest, await this.readFileBuffer(src))
    if (!options?.recursive) throw fsError('EISDIR', 'cp', this.#shown(src))
    if (`${normalize(dest)}/`.startsWith(`${normalize(src)}/`)) throw fsError('EACCES', 'cp', this.#shown(dest))
    await this.mkdir(dest, { recursive: true })
    for (const name of await this.readdir(src)) await this.cp(join(src, name), join(dest, name), options)
  }

  async mv(src, dest) {
    this.#send('rename', 'rename', src, { to: this.#at(dest, 'rename') })
  }

  resolvePath(base, path) {
    return path.startsWith('/') ? normalize(path) : normalize(`${base}/${path}`)
  }

  // Used by none of just-bash's commands.
  getAllPaths() {
    return []
  }

  // The held files keep no permissions: a file is as git checks it out.
  async chmod(path) {
    await this.stat(path)
  }

  async utimes(path, _atime, mtime) {
    this.#send('utimes', 'utime', path, { mtimeMs: new Date(mtime).getTime() })
  }

  async symlink(_target, linkPath) {
    throw fsError('ENOTSUP', 'symlink', this.#shown(linkPath))
  }

  async link(_existing, newPath) {
    throw fsError('ENOTSUP', 'link', this.#shown(newPath))
  }

  async readlink(path) {
    await this.lstat(path)
    throw Object.assign(new Error(`EINVAL: invalid argument, readlink '${this.#shown(path)}'`), { code: 'EINVAL' })
  }

  async realpath(path) {
    await this.stat(path)
    return normalize(path)
  }

  /** The call's answer, its body as bytes; a failure said as Node says it, with the path as the shell named it. */
  #send(op, syscall, path, data) {
    const { status, body } = this.#transport.send(op, this.#at(path, syscall), data)
    if (status === 200) return body
    let code = 'EIO'
    try {
      code = JSON.parse(decoder.decode(body)).code ?? code
    } catch {}
    throw fsError(code, syscall, this.#shown(path))
  }

  #json(op, syscall, path) {
    return JSON.parse(decoder.decode(this.#send(op, syscall, path)))
  }

  // The runtime's path for one the shell gives, which is already relative to the mount point.
  #at(path, syscall) {
    const normal = normalize(path)
    if (normal === '/.git' || normal.startsWith('/.git/')) throw fsError('EACCES', syscall, this.#shown(path))
    return normal
  }

  #shown(path) {
    const normal = normalize(path)
    return this.#mountPoint ? (normal === '/' ? this.#mountPoint : `${this.#mountPoint}${normal}`) : normal
  }
}

function toStat({ mode, size, mtimeMs }) {
  const type = mode & S_IFMT
  return { isFile: type === S_IFREG, isDirectory: type === S_IFDIR, isSymbolicLink: type === S_IFLNK,
    mode: mode & 0o7777, size, mtime: new Date(mtimeMs) }
}

function fsError(code, syscall, path) {
  return Object.assign(new Error(`${code}: ${messages[code] ?? 'operation failed'}, ${syscall} '${path}'`), { code })
}

/** An absolute path with `.`, `..` and repeated slashes resolved: "/a/./b/../c//d" is "/a/c/d". */
export function normalize(path) {
  const parts = []
  for (const part of path.split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return `/${parts.join('/')}`
}

function join(dir, name) {
  return normalize(`${dir}/${name}`)
}

function encode(text, encoding) {
  switch (encoding) {
    case 'base64': return Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
    case 'hex': return Uint8Array.from(text.match(/[0-9a-f]{2}/gi) ?? [], (pair) => parseInt(pair, 16))
    case 'binary': case 'latin1': case 'ascii': return Uint8Array.from(text, (char) => char.charCodeAt(0) & 0xff)
    default: return new TextEncoder().encode(text)
  }
}

function decode(bytes, encoding) {
  switch (encoding) {
    case 'base64': return btoa(latin1(bytes))
    case 'hex': return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    case 'binary': case 'latin1': return latin1(bytes)
    case 'ascii': return latin1(bytes.map((byte) => byte & 0x7f))
    default: return decoder.decode(bytes)
  }
}

function latin1(bytes) {
  let text = ''
  for (let index = 0; index < bytes.length; index += 0x8000) text += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  return text
}
