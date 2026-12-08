import { readdir, readFile, realpath, stat } from 'node:fs/promises'
import path from 'node:path'
import { needsIsolation, projectKind, viteOnNode, type ProjectFiles } from './project'
import { stackOf, type TechId } from './stack'

export const examplesFolder = path.join(process.cwd(), 'examples')

const namePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function exampleRoot(name: string): string {
  return path.join(examplesFolder, name)
}

export type Example = {
  name: string
  description: string
  /**
   * `vite` examples are built in the browser by the bundler. `next` and `node` examples run on the Node runtime
   * through @repogo/runtime: `next dev`, or whatever their `dev` script runs (an Express or Hono server).
   */
  kind: 'vite' | 'next' | 'node'
  /** What it's built with, for its icons: the first names it. */
  stack: TechId[]
  /** What runs it in the browser: a Vite app with no index.html (SvelteKit, React Router, Nuxt) has the runtime run Vite. */
  engine: 'bundler' | 'runtime'
  /** Whether it needs a cross-origin isolated page (Vite 8's and Astro 7's Rolldown): `?isolated=1`, next.config.ts. */
  isolated: boolean
}

/**
 * The examples in rough order of how widely their framework is used (npm downloads, State of JS), most first, so
 * the home page leads with what most people would try. A version's variant follows its framework.
 */
const adoption = ['next-app', 'react-counter', 'express', 'tailwind', 'vue', 'react-router', 'nuxt', 'nest',
  'sveltekit', 'sveltekit-3', 'svelte', 'svelte-5', 'astro', 'tanstack-router', 'hono']

/** Where an example sorts: its place in `adoption`, after which any example not listed there. */
function rank(name: string): number {
  const index = adoption.indexOf(name)
  return index === -1 ? adoption.length : index
}

/** The example folders that hold a package.json, most adopted first (`adoption`), then the rest by name. */
export async function listExamples(): Promise<Example[]> {
  const entries = await readdir(examplesFolder, { withFileTypes: true })
  const examples: Example[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !namePattern.test(entry.name)) continue
    const example = await findExample(entry.name)
    if (example) examples.push(example)
  }
  return examples.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
}

/** The example called `name`, or null when there is none. */
export async function findExample(name: string): Promise<Example | null> {
  if (!namePattern.test(name)) return null
  try {
    const text = await readFile(path.join(examplesFolder, name, 'package.json'), 'utf8')
    const { description, dependencies = {}, devDependencies = {} } = JSON.parse(text) as { description?: string
      dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
    // Nuxt and Astro run Vite without the project naming it.
    const kind = dependencies.next ? 'next' : dependencies.vite || devDependencies.vite || dependencies.nuxt || dependencies.astro ? 'vite' : 'node'
    const bundled = kind === 'vite' && !viteOnNode && await stat(path.join(examplesFolder, name, 'index.html')).then(() => true, () => false)
    return { name, description: description ?? '', kind, stack: stackOf({ ...dependencies, ...devDependencies }),
      engine: bundled ? 'bundler' : 'runtime', isolated: !bundled && needsIsolation({ '/package.json': text }) }
  } catch {
    return null
  }
}

/**
 * The site an example runs on (lib/hosts.ts): its name, or `<name>--node` for a Vite example the runtime runs, by
 * choice or because it has no index.html for the bundler (SvelteKit, React Router).
 */
export function exampleSite(example: Example, files: ProjectFiles): string {
  return example.kind === 'vite' && (viteOnNode || projectKind(files) !== 'vite') ? `${example.name}--node` : example.name
}

/**
 * The real path of an existing file `parts` names below `root`, or null. Symlinks are resolved first,
 * so a link can't lead outside the root either.
 */
export async function resolveFile(root: string, parts: string[]): Promise<string | null> {
  try {
    const realRoot = await realpath(root)
    const file = await realpath(path.join(realRoot, ...parts))
    if (!file.startsWith(realRoot + path.sep)) return null
    return (await stat(file)).isFile() ? file : null
  } catch {
    return null
  }
}

/** Every file an example's viewer lists, as "/src/App.tsx", skipping hidden files and node_modules. */
export async function listFiles(root: string): Promise<string[]> {
  const files: string[] = []
  const folders = ['']
  for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
    const entries = await readdir(path.join(root, folder), { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const key = `${folder}/${entry.name}`
      if (entry.isDirectory()) folders.push(key)
      else if (entry.isFile()) files.push(key)
    }
  }
  return files.sort()
}

/**
 * An example's own files as a runtime takes them: UTF-8 text by path, other files base64 (`binary`). Not
 * node_modules or hidden files.
 */
export async function readProject(root: string): Promise<ProjectFiles> {
  const project: ProjectFiles = {}
  for (const name of await listFiles(root)) {
    const file = await resolveFile(root, name.slice(1).split('/'))
    if (!file) continue
    const bytes = await readFile(file)
    const text = binaryExtensions.has(path.extname(name).slice(1).toLowerCase()) ? null : utf8(bytes)
    project[name] = text ?? { b64: bytes.toString('base64') }
  }
  return project
}

const binaryExtensions = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'ico', 'bmp', 'mp3', 'mp4', 'webm',
  'woff', 'woff2', 'ttf', 'otf', 'wasm', 'zip', 'gz', 'pdf'])

function utf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}
