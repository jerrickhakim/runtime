// RepoGo git in the browser: repositories cloned with isomorphic-git into a file system kept in IndexedDB
// (LightningFS), so they're still there after a reload. Each lives at /repos/<owner>/<name>.
import './buffer.js'
import FS from '@isomorphic-git/lightning-fs'
import git from 'isomorphic-git'
import http from 'isomorphic-git/http/web'
import type { GitHubAuth } from './github.js'

export * from './github.js'

export type GitOptions = {
  /** The IndexedDB database the repositories are kept in. */
  name?: string
  /**
   * Where git's HTTP requests go: `${corsProxy}/github.com/owner/repo.git/...`. Git hosts don't send CORS
   * headers, so a page can't reach them directly.
   */
  corsProxy?: string
  /** The user's GitHub sign-in. While signed in, its token goes with requests to github.com that need one. */
  github?: GitHubAuth
}

export type Commit = { oid: string; message: string; author: string; timestamp: number }

export type Repo = {
  /** Its folder in the file system, "/repos/owner/name". */
  dir: string
  /** "owner/name". */
  name: string
  url: string
  branch: string | null
  commit: Commit | null
}

/** How a working file differs from the last commit. */
export type Change = { path: string; status: 'added' | 'modified' | 'deleted' | 'untracked' }

/** A change with its size, as `git diff --numstat` counts it: lines added and removed, or `binary`. */
export type ChangeStats = Change & { added: number; removed: number; binary: boolean }

export type Author = { name: string; email: string }

export type CloneProgress = { phase: string; loaded: number; total: number | null }

export type CloneOptions = {
  onProgress?: (progress: CloneProgress) => void
  /** Commits of history to fetch; 1 by default. `null` fetches all of it. */
  depth?: number | null
}

export type Git = {
  /** `url` is an HTTPS git URL, or "owner/name" for GitHub. */
  clone(url: string, options?: CloneOptions): Promise<Repo>
  /** The cloned repositories, by name. */
  list(): Promise<Repo[]>
  remove(dir: string): Promise<void>
  /** A repository's files, as paths from its root ("src/index.ts"), from git's index. */
  files(dir: string): Promise<string[]>
  /** A file's text, by its path from the repository's root; null when it isn't UTF-8 text. */
  read(dir: string, path: string): Promise<string | null>
  /** Saves a file's text, by its path from the repository's root. */
  write(dir: string, path: string, text: string): Promise<void>
  /** A file's text as the last commit has it; null when the commit has no such text file. */
  readCommitted(dir: string, path: string): Promise<string | null>
  /** The working files that differ from the last commit. */
  changes(dir: string): Promise<Change[]>
  /** The changes with how many lines each adds and removes. */
  diffStats(dir: string): Promise<ChangeStats[]>
  /** Commits every change, as `git add -A && git commit` does; rejects when there's nothing to commit. */
  commit(dir: string, options: { message: string; author: Author }): Promise<Commit>
  /** The file system they live in, with Node's fs.promises API. */
  fs: FS.PromisifiedFS
}

const root = '/repos'

export function createGit({ name = 'repogo-git', corsProxy, github }: GitOptions = {}): Git {
  const fs = new FS(name)
  const pfs = fs.promises

  async function exists(path: string): Promise<boolean> {
    try {
      await pfs.stat(path)
      return true
    } catch {
      return false
    }
  }

  async function mkdirp(path: string): Promise<void> {
    let current = ''
    for (const part of path.split('/').filter(Boolean)) {
      current += `/${part}`
      if (!(await exists(current))) await pfs.mkdir(current)
    }
  }

  // LightningFS has no recursive rmdir.
  async function removeTree(path: string): Promise<void> {
    const stat = await pfs.lstat(path)
    if (!stat.isDirectory()) return pfs.unlink(path)
    for (const entry of await pfs.readdir(path)) await removeTree(`${path}/${entry}`)
    await pfs.rmdir(path)
  }

  async function describe(dir: string): Promise<Repo> {
    const url = (await git.getConfig({ fs, dir, path: 'remote.origin.url' })) ?? ''
    const branch = (await git.currentBranch({ fs, dir })) ?? null
    let commit: Commit | null = null
    try {
      const [entry] = await git.log({ fs, dir, depth: 1 })
      if (entry) {
        commit = { oid: entry.oid, message: entry.commit.message.trim(), author: entry.commit.author.name,
          timestamp: entry.commit.author.timestamp * 1000 }
      }
    } catch {
      // An empty repository has no commits to read.
    }
    return { dir, name: dir.slice(root.length + 1), url, branch, commit }
  }

  // isomorphic-git asks only when the host answers 401, so a public clone sends no token. GitHub takes the
  // OAuth token as the password with any username.
  function auth(url: string) {
    if (!github || new URL(url).hostname !== 'github.com') return {}
    return {
      onAuth: async () => {
        const token = await github.token()
        return token ? { username: 'x-access-token', password: token } : { cancel: true }
      },
      onAuthFailure: async () => {
        await github.refused()
        return { cancel: true }
      },
    }
  }

  async function changes(dir: string): Promise<Change[]> {
    checkRepo(dir)
    const changes: Change[] = []
    // Each row is [path, HEAD, working tree, index]: 0 absent, 1 as HEAD has it, 2 different from HEAD.
    for (const [path, head, workdir, stage] of await git.statusMatrix({ fs, dir })) {
      if (head === 1 && workdir === 1) continue
      if (head === 0) changes.push({ path, status: stage === 0 ? 'untracked' : 'added' })
      else if (workdir === 0) changes.push({ path, status: 'deleted' })
      else changes.push({ path, status: 'modified' })
    }
    return changes
  }

  // A file's bytes as the last commit has them; empty when it has no such file.
  async function committed(dir: string, path: string): Promise<Uint8Array> {
    try {
      const oid = await git.resolveRef({ fs, dir, ref: 'HEAD' })
      return (await git.readBlob({ fs, dir, oid, filepath: path })).blob
    } catch {
      return new Uint8Array()
    }
  }

  return {
    fs: pfs,

    async clone(input, { onProgress, depth = 1 } = {}) {
      const { url, owner, repo } = parseURL(input)
      const dir = `${root}/${owner}/${repo}`
      if (await exists(dir)) throw new Error(`${owner}/${repo} is already cloned`)
      await mkdirp(dir)
      try {
        await git.clone({
          fs, http, dir, url, singleBranch: true,
          ...(depth === null ? {} : { depth }),
          ...(corsProxy ? { corsProxy } : {}),
          ...auth(url),
          ...(onProgress ? { onProgress: ({ phase, loaded, total }) => onProgress({ phase, loaded, total: total ?? null }) } : {}),
        })
      } catch (error) {
        // A failed clone leaves a partial folder that would block the next try.
        await removeTree(dir).catch(() => {})
        await pfs.flush()
        throw error
      }
      // LightningFS saves its file index a moment after the last write; a reload before then would lose the
      // newest files (the branch ref, written last).
      await pfs.flush()
      return describe(dir)
    },

    async list() {
      if (!(await exists(root))) return []
      const repos: Repo[] = []
      for (const owner of await pfs.readdir(root)) {
        for (const repo of await pfs.readdir(`${root}/${owner}`)) repos.push(await describe(`${root}/${owner}/${repo}`))
      }
      return repos.sort((a, b) => a.name.localeCompare(b.name))
    },

    async files(dir) {
      checkRepo(dir)
      // listFiles answers [] for a folder that isn't there.
      if (!(await exists(`${dir}/.git`))) throw new Error(`${dir.slice(root.length + 1)} isn't cloned`)
      return git.listFiles({ fs, dir })
    },

    async read(dir, path) {
      checkFile(dir, path)
      return decode((await pfs.readFile(`${dir}/${path}`)) as Uint8Array)
    },

    async write(dir, path, text) {
      checkFile(dir, path)
      await mkdirp(`${dir}/${path.split('/').slice(0, -1).join('/')}`)
      await pfs.writeFile(`${dir}/${path}`, text, 'utf8')
      await pfs.flush()
    },

    async readCommitted(dir, path) {
      checkFile(dir, path)
      try {
        const oid = await git.resolveRef({ fs, dir, ref: 'HEAD' })
        const { blob } = await git.readBlob({ fs, dir, oid, filepath: path })
        return decode(blob)
      } catch {
        // No commit yet, or the commit has no such file.
        return null
      }
    },

    changes,

    async diffStats(dir) {
      const stats: ChangeStats[] = []
      for (const change of await changes(dir)) {
        const before = change.status === 'added' || change.status === 'untracked' ? new Uint8Array() : await committed(dir, change.path)
        const after = change.status === 'deleted' ? new Uint8Array() : (await pfs.readFile(`${dir}/${change.path}`)) as Uint8Array
        const [old, now] = [decode(before), decode(after)]
        if (old === null || now === null) {
          stats.push({ ...change, added: 0, removed: 0, binary: true })
          continue
        }
        stats.push({ ...change, ...lineStats(lines(old), lines(now)), binary: false })
      }
      return stats
    },

    async commit(dir, { message, author }) {
      checkRepo(dir)
      if (!message.trim()) throw new Error('A commit needs a message')
      let staged = 0
      for (const [path, head, workdir, stage] of await git.statusMatrix({ fs, dir })) {
        if (head === 1 && workdir === 1 && stage === 1) continue
        if (workdir === 0) await git.remove({ fs, dir, filepath: path })
        else await git.add({ fs, dir, filepath: path })
        staged++
      }
      if (!staged) throw new Error('There are no changes to commit')
      await git.commit({ fs, dir, message, author })
      await pfs.flush()
      return (await describe(dir)).commit!
    },

    async remove(dir) {
      checkRepo(dir)
      await removeTree(dir)
      const owner = dir.slice(0, dir.lastIndexOf('/'))
      if ((await pfs.readdir(owner)).length === 0) await pfs.rmdir(owner)
      await pfs.flush()
    },
  }
}

function checkRepo(dir: string): void {
  if (!dir.startsWith(`${root}/`) || dir.split('/').length !== 4) throw new Error(`${dir} is not a cloned repository`)
}

function checkFile(dir: string, path: string): void {
  checkRepo(dir)
  const parts = path.split('/')
  if (parts.some((part) => part === '' || part === '..') || parts[0] === '.git') throw new Error(`${path} is not a file in the repository`)
}

/** UTF-8 text, or null for anything else (a binary file). */
function decode(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function lines(text: string): string[] {
  if (!text) return []
  const all = text.split('\n')
  if (all.at(-1) === '') all.pop()
  return all
}

/**
 * Lines added and removed between two versions, from the shortest edit script (Myers' algorithm, which git
 * uses too): its length is the lines removed plus the lines added, and their difference is the change in length.
 */
export function lineStats(before: string[], after: string[]): { added: number; removed: number } {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let end = 0
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  const a = before.slice(start, before.length - end)
  const b = after.slice(start, after.length - end)
  const [n, m] = [a.length, b.length]
  // Past this many edits, counting every line as changed is close enough and keeps a huge file quick.
  const limit = Math.min(n + m, 4000)
  const furthest = new Int32Array(2 * limit + 3)
  let edits = n + m
  search: for (let d = 0; d <= limit; d++) {
    for (let k = -d; k <= d; k += 2) {
      const index = k + limit + 1
      let x = k === -d || (k !== d && furthest[index - 1]! < furthest[index + 1]!) ? furthest[index + 1]! : furthest[index - 1]! + 1
      let y = x - k
      while (x < n && y < m && a[x] === b[y]) x++, y++
      furthest[index] = x
      if (x >= n && y >= m) {
        edits = d
        break search
      }
    }
  }
  return { added: (edits + m - n) / 2, removed: (edits - m + n) / 2 }
}

/** An HTTPS git URL, or GitHub's "owner/name", as the URL to clone and the folder names it goes in. */
export function parseURL(input: string): { url: string; owner: string; repo: string } {
  const text = input.trim()
  const shorthand = /^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/.exec(text)
  const url = new URL(shorthand ? `https://github.com/${shorthand[1]}/${shorthand[2]}` : text)
  if (url.protocol !== 'https:') throw new Error('Only HTTPS git URLs can be cloned')
  const parts = url.pathname.replace(/\.git$/, '').split('/').filter(Boolean)
  const owner = parts.at(-2)
  const repo = parts.at(-1)
  if (!owner || !repo) throw new Error(`${text} doesn't name a repository`)
  return { url: `${url.origin}${url.pathname.replace(/\/$/, '')}`, owner, repo }
}
