// Whether a project bundles with Rolldown, whose WebAssembly runs in real threads that share memory, so a worker of
// its own must hold the project's files (files-worker.js): Vite 8 or later (a range with no version in it, `latest`,
// is taken as Vite 8), Rolldown itself, or Astro 7 or later, which brings Vite 8 without the project naming it. The page
// (host.js) and the session's worker (worker.js) both ask.

/** `manifest` is the project's package.json, parsed. */
export function bundlesWithRolldown(manifest) {
  if (!manifest) return false
  const dependencies = { ...manifest.dependencies, ...manifest.devDependencies }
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

/** The same for files handed over: `tree` maps paths to strings or bytes. */
export function runsRolldown(tree) {
  const raw = tree['/package.json'] ?? tree['package.json']
  try {
    return bundlesWithRolldown(JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw)))
  } catch {
    return false
  }
}
