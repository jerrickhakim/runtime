import { devScript } from '@repogo/runtime'

/** One transport format for sample imports, saved projects, and the bundler. Paths start with '/'. */
export type ProjectFiles = Record<string, string | { b64: string }>

export function runtimeFiles(files: ProjectFiles): Record<string, string | Uint8Array> {
  return Object.fromEntries(Object.entries(files).map(([path, file]) => [path, runtimeFile(file)]))
}

/** A file as the runtime takes it: text, or bytes. */
export function runtimeFile(file: ProjectFiles[string]): string | Uint8Array {
  return typeof file === 'string' ? file : Uint8Array.from(atob(file.b64), (char) => char.charCodeAt(0))
}

/** With NEXT_PUBLIC_DEMO_ENGINE=node, a Vite app runs real Vite on the Node runtime (its `--node` origin), not the bundler. */
export const viteOnNode = process.env.NEXT_PUBLIC_DEMO_ENGINE === 'node'

/** Pick the runner from the working project, not from whether it was cloned or loaded as a sample. */
export function projectKind(files: ProjectFiles): 'next' | 'node' | 'vite' {
  const raw = files['/package.json']
  if (typeof raw === 'string') {
    const manifest = JSON.parse(raw)
    if (manifest.dependencies?.next || manifest.devDependencies?.next) return 'next'
    // A dev server the runtime runs: package.json's dev script, or Gatsby's develop, or start (Eleventy's).
    const script = devScript(manifest.scripts)
    if (!files['/index.html'] && script) return 'node'
    if (script && needsVitePlugins(files)) return 'node'
  }
  return 'vite'
}

// The bundler builds a Vite app's framework itself (React, Vue, Svelte, Preact, Solid, Qwik) and Tailwind in the page,
// but runs none of the project's Vite plugins. An app whose vite.config imports any other (vitesse-lite's UnoCSS, file
// routes and auto-imports: the bundler looked for UnoCSS's virtual `uno.css` on esm.sh) runs real Vite on the runtime.
// The same list as the bundler's own check (packages/bundler/scripts/check.mjs handledPlugins).
const BUNDLER_HANDLES = new Set(['@vitejs/plugin-react', '@vitejs/plugin-react-swc', '@tailwindcss/vite',
  '@sveltejs/vite-plugin-svelte', '@vitejs/plugin-vue', 'vite-plugin-solid', '@preact/preset-vite', '@builder.io/qwik/optimizer',
  'vite', 'vitest/config', 'path', 'url'])
const VITE_CONFIGS = ['/vite.config.ts', '/vite.config.js', '/vite.config.mts', '/vite.config.mjs']

function needsVitePlugins(files: ProjectFiles): boolean {
  const config = VITE_CONFIGS.map((path) => files[path]).find((file) => typeof file === 'string')
  if (typeof config !== 'string') return false
  const imported = [...config.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\brequire\(\s*['"]([^'"]+)['"]/g)].map((match) => match[1] ?? match[2])
  return imported.some((name) => !name.startsWith('node:') && !name.startsWith('.') && !BUNDLER_HANDLES.has(name))
}

/**
 * Whether the project needs a cross-origin isolated page: Vite 8 and later bundle with Rolldown, whose WebAssembly
 * runs in threads that share memory (SharedArrayBuffer), and the runtime's session is isolated only inside an
 * isolated page. A range with no version in it (`latest`) is taken as the latest, Vite 8. Astro 7 and later bring Vite 8
 * without the project naming it. The runtime's worker
 * (packages/node/app/worker.js, runsRolldown) gives such a project real threads by the same rule.
 */
export function needsIsolation(files: ProjectFiles): boolean {
  const raw = files['/package.json']
  if (typeof raw !== 'string') return false
  const manifest = JSON.parse(raw)
  const dependencies: Record<string, unknown> = { ...manifest.dependencies, ...manifest.devDependencies }
  if (dependencies.rolldown || dependencies['rolldown-vite']) return true
  if (typeof dependencies.astro === 'string') {
    const major = /\d+/.exec(dependencies.astro)
    if (!major || Number(major[0]) >= 7) return true
  }
  const vite = dependencies.vite
  if (typeof vite !== 'string') return false
  if (vite.includes('rolldown')) return true
  const major = /\d+/.exec(vite)
  return !major || Number(major[0]) >= 8
}

/**
 * Whether the project's dev server watches its files, so a saved edit is written into the running session and the
 * server updates the page itself (HMR, or a reload): Next, and anything on Vite (SvelteKit, React Router and
 * TanStack name it; Nuxt and Astro run it without). A plain Node server (Express, Hono) doesn't, and starts again instead.
 */
export function watchesFiles(files: ProjectFiles): boolean {
  const raw = files['/package.json']
  if (typeof raw !== 'string') return true
  const manifest = JSON.parse(raw)
  const dependencies = { ...manifest.dependencies, ...manifest.devDependencies }
  return Boolean(dependencies.next || dependencies.vite || dependencies.nuxt || dependencies.astro)
}
