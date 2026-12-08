// `session.fs`: the project's files through the page's repogoFS (host.js), named as Node's fs/promises names the
// calls. Paths go to the page as the runtime names them ("/app/page.tsx") and come back project-relative.
import { CallError, type Channel } from './channel.js'
import { FSError, fsErrorCodes, RuntimeError } from './errors.js'
import type { Change, Entry, FileContents, FileSystem, Stat } from './types.js'

const decoder = new TextDecoder()

/** A path inside the project as the runtime names it, or EACCES: "app/page.tsx" → "/app/page.tsx". */
export function runtimePath(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/').filter((part) => part !== '' && part !== '.')
  if (parts.includes('..')) throw new FSError('EACCES', path, `"${path}" is outside the project`)
  return '/' + parts.join('/')
}

/** `edited` runs after each edit has reached the dev server's watcher. */
export function createFileSystem(channel: Channel, { live, edited }: { live: () => void; edited: () => void }): FileSystem {
  async function call<T>(op: string, path: string, options: Record<string, unknown> = {}, transfer: Transferable[] = []): Promise<T> {
    live()
    const target = runtimePath(path)
    if (target === '/' && op !== 'readdir' && op !== 'stat') throw new FSError('EACCES', path, `${op} needs a path inside the project, not its root`)
    try {
      return await channel.call<T>('fs', { op, path: target, options }, transfer)
    } catch (error) {
      throw failure(error, path)
    }
  }

  async function edit(op: string, path: string, options: Record<string, unknown> = {}, transfer: Transferable[] = []) {
    await call(op, path, options, transfer)
    edited()
  }

  async function readFile(path: string): Promise<Uint8Array>
  async function readFile(path: string, encoding: 'utf8'): Promise<string>
  async function readFile(path: string, encoding?: 'utf8'): Promise<Uint8Array | string> {
    const bytes = await call<Uint8Array>('readFile', path)
    return encoding === 'utf8' ? decoder.decode(bytes) : bytes
  }

  async function writeFile(path: string, contents: FileContents) {
    // Bytes are copied, so the caller's stay usable; a string goes as it is.
    const sent = typeof contents === 'string' ? contents : contents.slice()
    await edit('writeFile', path, { contents: sent }, typeof sent === 'string' ? [] : [sent.buffer as ArrayBuffer])
  }

  async function stat(path: string): Promise<Stat> {
    const { kind, size, modified } = await call<{ kind: Stat['kind']; size: number; modified: number }>('stat', path)
    return { kind, size, modified: new Date(modified) }
  }

  return {
    readFile,
    async readJSON<T = unknown>(path: string): Promise<T> {
      const text = await readFile(path, 'utf8')
      try {
        return JSON.parse(text) as T
      } catch (error) {
        throw new RuntimeError('unsupported-operation', `${path} isn't valid JSON: ${(error as Error).message}`, { cause: error })
      }
    },
    writeFile,
    writeJSON: (path, value) => writeFile(path, `${JSON.stringify(value, null, 2)}\n`),
    rename: (from, to) => edit('rename', from, { to: runtimePath(to) }),
    rm: (path, options = {}) => edit('rm', path, { recursive: options.recursive === true }),
    mkdir: (path) => edit('mkdir', path),
    async readdir(path, options = {}) {
      return call<Entry[]>('readdir', path, { recursive: options.recursive === true })
    },
    stat,
    async exists(path) {
      try {
        await stat(path)
        return true
      } catch {
        return false
      }
    },
    watch(path, listener) {
      live()
      const root = runtimePath(path)
      return channel.on('change', (changes) => {
        for (const change of changes) {
          if (root !== '/' && change.path !== root && !change.path.startsWith(`${root}/`)) continue
          listener({ kind: change.kind, path: change.path.slice(1) } satisfies Change)
        }
      })
    },
  }
}

// The page's failure as the SDK's: Node's codes as FSError, files on NodeFS (EROFS) as unsupported-operation.
function failure(error: unknown, path: string): Error {
  if (error instanceof RuntimeError) return error
  if (error instanceof CallError && error.code && fsErrorCodes.has(error.code)) {
    return new FSError(error.code as FSError['code'], path, error.message, { cause: error })
  }
  if (error instanceof CallError && error.code === 'EROFS') {
    return new RuntimeError('unsupported-operation', error.message, { cause: error })
  }
  return new RuntimeError('session-unavailable', error instanceof Error ? error.message : String(error), { cause: error })
}

