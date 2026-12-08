import type { ProjectFiles } from './project'

// `/examples/next-app?next=15.5.4`: the Next.js sample on another version of Next. Its package.json asks for that
// version, of `next` and of the WASM compiler that must match it, its lockfiles go, so the install resolves the new
// version from the registry instead of reading the sample's node_modules from disk, and it's kept apart from the sample
// as its own project (`nextVersionSample`), since a sample once opened keeps its files. Older Next needs more: before
// 16, `next dev` has no `--webpack` (webpack is the default); before 15, React 18.

/** A version, a major or a dist-tag: 15.5.4, 15, 16.0.0-canary.3, latest, canary. */
export const nextVersion = /^(?:\d+(?:\.\d+){0,2}(?:-[0-9a-z.]+)?|latest|canary|rc)$/

/** The project the sample is kept as on `version`, as openSample names one: next-app--next-15-5-4. */
export function nextVersionSample(name: string, version: string): string {
  return `${name}--next-${version.replace(/[^a-z0-9]+/g, '-')}`
}

export function withNextVersion(files: ProjectFiles, version: string): ProjectFiles {
  const manifest = JSON.parse(files['/package.json'] as string)
  const major = /^\d+/.test(version) ? Number(/^\d+/.exec(version)![0]) : Infinity
  for (const dependencies of [manifest.dependencies, manifest.devDependencies]) {
    for (const name of ['next', '@next/swc-wasm-nodejs', 'eslint-config-next']) {
      if (dependencies?.[name]) dependencies[name] = version
    }
    if (major < 15) {
      for (const name of ['react', 'react-dom', '@types/react', '@types/react-dom']) {
        if (dependencies?.[name]) dependencies[name] = '^18'
      }
    }
  }
  if (major < 16 && manifest.scripts?.dev) manifest.scripts.dev = manifest.scripts.dev.replace(/\s+--webpack\b/, '')
  const kept = Object.entries(files).filter(([path]) => !['/package-lock.json', '/bun.lock', '/pnpm-lock.yaml'].includes(path))
  return { ...Object.fromEntries(kept), '/package.json': `${JSON.stringify(manifest, null, 2)}\n` }
}
