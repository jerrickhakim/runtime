import type { CloneProgress, Repo } from '@repogo/git'
import type { EditorSource } from '@/components/editor/types'
import { gitClient } from './git-client'
import { runtimeFiles, type ProjectFiles } from './project'

/** The calls made on a project's store: Node's fs.promises names, which LightningFS shares. */
export type StoreFs = {
  readFile(path: string): Promise<Uint8Array | string>
  writeFile(path: string, data: Uint8Array): Promise<void>
  mkdir(path: string): Promise<unknown>
  rmdir(path: string): Promise<void>
  unlink(path: string): Promise<void>
  readdir(path: string): Promise<string[]>
  stat(path: string): Promise<StoreStat>
  lstat(path: string): Promise<StoreStat>
  rename(from: string, to: string): Promise<void>
  symlink(target: string, path: string): Promise<void>
  readlink(path: string): Promise<string>
  /** LightningFS saves its index a moment after a write; this saves it now. */
  flush?(): Promise<void>
}

type StoreStat = { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean; mode: number; size: number; mtimeMs: number }

export type ProjectInfo = {
  id: string
  name: string
  href: string
  sample?: { name: string; kind: 'vite' | 'next' | 'node'; next?: string }
  git?: Repo
}

/** The editor and preview consume the same saved working files, regardless of their origin. */
export type Project = ProjectInfo & EditorSource & {
  snapshot(): Promise<ProjectFiles>
  /** One file, as `snapshot` has it. */
  file(path: string): Promise<ProjectFiles[string]>
  /** Where its files are saved: a folder in the page's LightningFS, which follows the running session's (session-saver.ts). */
  store: { fs: StoreFs; root: string }
}

// `next`: the Next.js version a Next sample was set to (lib/next-version.ts), kept as a project named for it.
type Sample = { name: string; kind: 'vite' | 'next' | 'node'; files: ProjectFiles; next?: string }
const samplesRoot = '/projects'
const sampleInfo = (name: string, { kind, next }: Pick<Sample, 'kind' | 'next'>): ProjectInfo => ({
  id: `sample:${name}`, name, sample: { name, kind, next },
  href: next ? `/examples/${name.slice(0, name.indexOf('--next-'))}?next=${encodeURIComponent(next)}` : `/examples/${name}`,
})
const repoInfo = (git: Repo): ProjectInfo => ({ id: `git:${git.name}`, name: git.name, href: `/${git.name}`, git })

export async function listProjects(): Promise<ProjectInfo[]> {
  const git = await gitClient()
  const projects = (await git.list()).map(repoInfo)
  for (const name of await git.fs.readdir(samplesRoot).catch(() => [] as string[])) {
    const sample = await readSample(name)
    if (sample) projects.push(sampleInfo(name, sample))
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name))
}

/**
 * A repo by "owner/name", cloned from GitHub first when this browser doesn't have it yet, so a link to
 * /owner/name opens it. GitHub's names ignore case, so a link in other casing finds the same clone.
 */
export async function openRepo(name: string, onProgress?: (progress: CloneProgress) => void): Promise<Project> {
  return navigator.locks.request(`repo:${name.toLowerCase()}`, async () => {
    const git = await gitClient()
    const repo = (await git.list()).find((repo) => repo.name.toLowerCase() === name.toLowerCase())
      ?? await git.clone(name, { onProgress })
    return openProject(repoInfo(repo), repo.dir)
  })
}

/** Seed once. Returning to a sample never overwrites the user's saved working files. */
export async function openSample(sample: Sample): Promise<Project> {
  if (!/^[a-z0-9-]+$/.test(sample.name)) throw new Error('Invalid sample name')
  return navigator.locks.request(`project:${sample.name}`, async () => {
    const git = await gitClient()
    const dir = `${samplesRoot}/${sample.name}`
    let stored = await readSample(sample.name)
    if (!stored) {
      for (const [path, contents] of Object.entries(runtimeFiles(sample.files))) {
        const target = `${dir}/files/${safePath(path.slice(1))}`
        await mkdirp(target.slice(0, target.lastIndexOf('/')))
        if (typeof contents === 'string') await git.fs.writeFile(target, contents, 'utf8')
        else await git.fs.writeFile(target, contents)
      }
      // Written last: an interrupted import can be retried safely.
      await git.fs.writeFile(`${dir}/project.json`, JSON.stringify(sample), 'utf8')
      await git.fs.flush()
      stored = sample
    }
    return openProject(sampleInfo(sample.name, stored), `${dir}/files`, stored.files)
  })
}

async function openProject(info: ProjectInfo, dir: string, baseline?: ProjectFiles): Promise<Project> {
  const git = await gitClient()
  const paths = await walk(dir)
  const read = async (path: string) => {
    const bytes = await git.fs.readFile(`${dir}/${safePath(path)}`) as Uint8Array
    return decode(path, bytes)
  }
  const file = async (path: string) => {
    const bytes = await git.fs.readFile(`${dir}/${safePath(path)}`) as Uint8Array
    const text = decode(path, bytes)
    // Chunk conversion avoids overflowing the argument stack on large assets.
    let binary = ''
    if (text === null) for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return text ?? { b64: btoa(binary) }
  }
  return {
    ...info, paths,
    store: { fs: git.fs, root: dir },
    read,
    async write(path, text) {
      await git.fs.writeFile(`${dir}/${safePath(path)}`, text, 'utf8')
      await git.fs.flush()
    },
    readCommitted: info.git
      ? (path) => git.readCommitted(dir, safePath(path))
      : async (path) => { const file = baseline?.[`/${safePath(path)}`]; return typeof file === 'string' ? file : null },
    changes: info.git ? () => git.changes(dir) : async () => {
      const changed: Awaited<ReturnType<EditorSource['changes']>> = []
      for (const path of paths) {
        const original = baseline?.[`/${path}`]
        if (typeof original === 'string' && await read(path) !== original) changed.push({ path, status: 'modified' })
      }
      return changed
    },
    file,
    async snapshot() {
      const files: ProjectFiles = {}
      for (const path of await walk(dir)) files[`/${path}`] = await file(path)
      return files
    },
  }
}

export async function removeProject(project: ProjectInfo) {
  const git = await gitClient()
  if (project.git) return git.remove(project.git.dir)
  if (!project.sample || !/^[a-z0-9-]+$/.test(project.sample.name)) throw new Error('Invalid project')
  async function remove(path: string) {
    const stat = await git.fs.lstat(path)
    if (!stat.isDirectory()) return git.fs.unlink(path)
    for (const name of await git.fs.readdir(path)) await remove(`${path}/${name}`)
    await git.fs.rmdir(path)
  }
  await remove(`${samplesRoot}/${project.sample.name}`)
  await git.fs.flush()
}

async function readSample(name: string): Promise<Sample | null> {
  const git = await gitClient()
  try { return JSON.parse(await git.fs.readFile(`${samplesRoot}/${name}/project.json`, 'utf8') as string) }
  catch (error) { if ((error as { code?: string }).code === 'ENOENT') return null; throw error }
}

async function mkdirp(path: string) {
  const { fs } = await gitClient()
  let dir = ''
  for (const part of path.split('/').filter(Boolean)) {
    dir += `/${part}`
    try { await fs.mkdir(dir) } catch (error) { if ((error as { code?: string }).code !== 'EEXIST') throw error }
  }
}

const unlisted = new Set(['.git', 'node_modules', 'dist', '.next'])

/** Whether a project's file is one the editor lists and a snapshot has: not in .git, packages or build output. */
export function listed(path: string) {
  return !path.split('/').some((part) => unlisted.has(part))
}

async function walk(dir: string, prefix = ''): Promise<string[]> {
  const { fs } = await gitClient()
  const paths: string[] = []
  for (const name of await fs.readdir(`${dir}/${prefix}`)) {
    if (unlisted.has(name)) continue
    const path = `${prefix}${name}`
    const stat = await fs.lstat(`${dir}/${path}`)
    if (stat.isDirectory()) paths.push(...await walk(dir, `${path}/`))
    else if (stat.isFile()) paths.push(path) // Do not follow symlinks outside the project.
  }
  return paths.sort()
}

function safePath(path: string): string {
  if (path.split('/').some((part) => !part || part === '.' || part === '..' || part === '.git')) throw new Error('Invalid project path')
  return path
}

function decode(path: string, bytes: Uint8Array): string | null {
  if (/\.(png|jpe?g|gif|webp|avif|ico|bmp|mp[34]|webm|woff2?|ttf|otf|wasm|zip|gz|pdf)$/i.test(path)) return null
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return null }
}
