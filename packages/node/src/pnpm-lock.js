import { parseAllDocuments } from 'yaml'
import { archive, platformOnly } from './install.js'

// Turn pnpm's resolved snapshot graph into ordinary Node module placements. Reserve direct dependencies first;
// hoist other packages when possible, nesting conflicting versions/peer contexts so Node resolves the right one.
export function fromPnpmLock(text) {
  // pnpm can write a key twice (sveltejs/realworld's lists devalue@5.8.1 twice) and reads such a file itself. pnpm 11
  // and later write two documents when they manage pnpm's own version: pnpm's environment first (pnpm itself, in
  // `packageManagerDependencies`), then the project's (vitesse-lite's); the project's is the last.
  const documents = parseAllDocuments(text, { uniqueKeys: false })
  const last = Array.isArray(documents) ? documents.at(-1) : documents
  if (last.errors?.length) throw last.errors[0]
  const parsed = last.toJS()
  const major = Math.floor(Number(parsed.lockfileVersion))
  if (![5, 6, 9].includes(major)) throw new Error(`pnpm-lock.yaml is version ${parsed.lockfileVersion}; the browser installer reads versions 5, 6 and 9`)
  const lock = major === 9 ? parsed : asVersion9(parsed, major)
  const importer = lock.importers?.['.']
  if (!importer) throw new Error('pnpm-lock.yaml has no root project importer')
  const installed = new Map()
  const queue = []
  function place(alias, reference, parent = '') {
    const ref = typeof reference === 'object' ? reference.version : reference
    if (typeof ref !== 'string' || /^(link:|workspace:)/.test(ref)) throw new Error(`${alias}: workspace dependencies are not supported by the browser installer`)
    // A file: archive is keyed by where it is: "name@file:vendor/name-1.0.0.tgz".
    const local = ref.startsWith('file:')
    const key = /^\d/.test(ref) || local ? `${alias}@${ref}` : ref
    const base = local ? key : key.split('(')[0]
    const split = local ? alias.length : base.lastIndexOf('@')
    const name = base.slice(0, split)
    const meta = lock.packages?.[base]
    const version = local ? meta?.version : base.slice(split + 1)
    const snapshot = lock.snapshots?.[key]
    if (!meta || !snapshot) throw new Error(`pnpm-lock.yaml has no resolved snapshot for ${key}`)
    // Native platform-specific packages cannot run inside the browser; the WebAssembly builds it loads can.
    if (platformOnly(name, meta)) return
    let ancestor = parent
    while (true) {
      const existing = installed.get(`${ancestor}/node_modules/${alias}`)
      if (existing) {
        if (existing.key === key) return
        break
      }
      if (!ancestor) break
      ancestor = ancestor.slice(0, ancestor.lastIndexOf('/node_modules/'))
    }
    const root = `/node_modules/${alias}`
    const path = installed.has(root) ? `${parent}/node_modules/${alias}` : root
    if (installed.has(path)) throw new Error(`Conflicting pnpm dependency ${alias} at ${path}`)
    if (local && !meta.resolution?.tarball) throw new Error(`${alias}: ${ref} is a folder, which the browser installer doesn't install; npm pack it into a .tgz`)
    const url = meta.resolution?.tarball ?? `https://registry.npmjs.org/${name}/-/${name.split('/').at(-1)}-${version}.tgz`
    if (!url.startsWith('https://') && !archive(url)) throw new Error(`${name}: ${url} is neither a registry nor a .tgz in the project`)
    const one = { key, name, version, path, url, integrity: meta.resolution?.integrity, snapshot }
    installed.set(path, one)
    queue.push(one)
  }
  for (const [name, ref] of Object.entries({ ...importer.dependencies, ...importer.devDependencies, ...importer.optionalDependencies })) place(name, ref)
  for (let index = 0; index < queue.length; index++) {
    const { path, snapshot } = queue[index]
    for (const [name, ref] of Object.entries({ ...snapshot.dependencies, ...snapshot.optionalDependencies })) place(name, ref, path)
  }
  return queue.map(({ key, snapshot, ...one }) => one)
}

// pnpm 7 and 8's lockfiles (5.x, 6.x) in version 9's shape: a package's details and its dependencies sit
// together under `packages`, keyed "/name@1.0.0(peer@2.0.0)" (6) or "/name/1.0.0_peer@2.0.0" (5), and a
// single project's dependencies are at the top rather than under `importers`.
function asVersion9(lock, major) {
  // A reference as version 9 writes it: "1.0.0(peer@2.0.0)", or "name@1.0.0" for an alias.
  const reference = (ref) => {
    if (ref && typeof ref === 'object') return { ...ref, version: reference(ref.version) }
    if (typeof ref !== 'string' || /^(link:|workspace:|file:)/.test(ref)) return ref
    if (major === 5) {
      const [, path = '', version, peers] = ref.match(/^(?:\/(.+)\/)?([^/_]+)(?:_(.+))?$/) ?? []
      if (!version) return ref
      return `${path ? `${path}@` : ''}${version}${peers ? `(${peers})` : ''}`
    }
    return ref.startsWith('/') ? ref.slice(1) : ref
  }
  const references = (dependencies) => dependencies && Object.fromEntries(Object.entries(dependencies).map(([name, ref]) => [name, reference(ref)]))
  const importer = (project) => ({
    dependencies: references(project.dependencies),
    devDependencies: references(project.devDependencies),
    optionalDependencies: references(project.optionalDependencies),
  })
  const packages = {}
  const snapshots = {}
  for (const [path, entry] of Object.entries(lock.packages ?? {})) {
    const key = path.startsWith('file:') ? `${entry.name}@${path}` : reference(path)
    snapshots[key] = { dependencies: references(entry.dependencies), optionalDependencies: references(entry.optionalDependencies) }
    packages[path.startsWith('file:') ? key : key.split('(')[0]] ??= entry
  }
  const root = lock.importers?.['.'] ?? lock
  return { lockfileVersion: '9.0', importers: { '.': importer(root) }, packages, snapshots }
}
