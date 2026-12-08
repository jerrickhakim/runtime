// What the running session's files become, saved to the project: a terminal's edits (its shell's and its commands'),
// and what the dev server writes into the project. The session's files are the ones a terminal works on, so the
// project's saved files (LightningFS) follow them, as an editor on a real disk would see them. A file already the
// same, as the editor's own saves come back, isn't written again. Installed packages, build output and caches stay
// the session's.
import type { Session } from '@repogo/runtime'
import type { Project } from './projects'

/** A file the session wrote, or a file or folder it removed (with everything in it), by its path in the project. */
export type ProjectChange = { kind: 'written' | 'removed'; path: string }

const ignored = (path: string) => /^(node_modules|\.next|\.nuxt|\.svelte-kit|\.vite|\.turbo|dist|\.git)(\/|$)/.test(path) || /\.tmp\.\d+\.\d+$/.test(path)

/** Saves each change as the session reports it, in order, then tells `onSaved`; answers a function that stops. */
export function saveSessionChanges(session: Session, { fs, root }: Project['store'], onSaved: (change: ProjectChange) => void): () => void {
  let saving = Promise.resolve()
  const at = (path: string) => `${root}/${path}`

  async function save(kind: 'created' | 'modified' | 'deleted', path: string) {
    if (kind === 'deleted') {
      if (!(await removeTree(at(path)))) return
      await fs.flush?.()
      return onSaved({ kind: 'removed', path })
    }
    const stat = await session.fs.stat(path).catch(() => null)
    if (stat?.kind === 'directory') return void await makeFolders(path)
    if (stat?.kind !== 'file') return
    const bytes = await session.fs.readFile(path)
    const saved = await fs.readFile(at(path)).catch(() => null)
    if (saved !== null && equal(typeof saved === 'string' ? new TextEncoder().encode(saved) : saved, bytes)) return
    await makeFolders(path.slice(0, path.lastIndexOf('/') + 1))
    await fs.writeFile(at(path), bytes)
    await fs.flush?.()
    onSaved({ kind: 'written', path })
  }

  async function makeFolders(path: string) {
    let made = root
    for (const part of path.split('/').filter(Boolean)) {
      made += `/${part}`
      const stat = await fs.lstat(made).catch(() => null)
      if (!stat) await fs.mkdir(made)
    }
  }

  // Whether there was anything to remove.
  async function removeTree(path: string): Promise<boolean> {
    const stat = await fs.lstat(path).catch(() => null)
    if (!stat) return false
    if (!stat.isDirectory()) {
      await fs.unlink(path)
      return true
    }
    for (const name of await fs.readdir(path)) await removeTree(`${path}/${name}`)
    await fs.rmdir(path)
    return true
  }

  return session.fs.watch('', ({ kind, path }) => {
    const relative = path.replace(/^\//, '')
    if (!relative || ignored(relative)) return
    saving = saving.then(() => save(kind, relative)).catch(() => {})
  })
}

function equal(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((byte, index) => byte === b[index])
}
