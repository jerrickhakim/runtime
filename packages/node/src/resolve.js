// Versions for a project without a lockfile, from package.json's ranges and the registry, as NodePackages.swift's
// NodeResolver picks them on the phone: `latest` when it satisfies the range, otherwise the highest that does, each
// package as high in node_modules as it can go, nested under the package that needs it when a different version
// already stands higher up. Peers take whatever stands where they look (npm's legacy peer handling), and are
// installed beside their dependent when nothing does. Answers install.js's plan: [{ name, version, path, url,
// integrity, skip }]. Each package's metadata is the registry's abbreviated document (what npm itself fetches).
import maxSatisfying from 'semver/ranges/max-satisfying.js'
import satisfies from 'semver/functions/satisfies.js'
import validRange from 'semver/ranges/valid.js'

const PARALLEL = 16
const ABBREVIATED = 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8'
const options = { loose: true, includePrerelease: false }

// `skip(name, manifest)` says why a package isn't installed (install.js's platformOnly): its dependencies aren't
// resolved either. Dependencies that aren't on the registry (git, file:, workspace:) are warned about, not installed.
export async function resolve(manifest, { fetch, registry, warn = () => {}, skip = () => null }) {
  const documents = new Map() // name → Promise of the registry's document
  const tree = new Map() // 'node_modules/a/node_modules/b' → version
  const placed = new Map() // the same paths → plan entry
  const overrides = { ...stringsOf(manifest.resolutions), ...stringsOf(manifest.pnpm?.overrides), ...stringsOf(manifest.overrides) }

  const document = (name) => {
    if (!documents.has(name)) {
      documents.set(name, fetch(`${registry}/${name.replace('/', '%2f')}`, { headers: { accept: ABBREVIATED } }).then(async (response) => {
        if (!response.ok) throw new Error(`${name}: the registry answered ${response.status}`)
        return response.json()
      }))
    }
    return documents.get(name)
  }

  // The package a require from `location` finds: its own node_modules, then each folder above.
  const lookup = (name, location) => {
    for (;;) {
      const path = `${location ? `${location}/` : ''}node_modules/${name}`
      if (tree.has(path)) return { path, version: tree.get(path) }
      if (!location) return null
      location = parent(location)
    }
  }

  let level = [
    ...requests('', manifest.dependencies), ...requests('', manifest.devDependencies),
    ...requests('', manifest.optionalDependencies, { optional: true }),
  ]
  while (level.length) {
    level = level.map((one) => ({ ...one, spec: overrides[one.name] ?? one.spec }))
    const wanted = level.map((one) => registrySpec(one.name, one.spec)).filter(Boolean)
    await inParallel([...new Set(wanted.map((one) => one.name))], PARALLEL, (name) => document(name).catch(() => {}))
    const next = []
    for (const request of level) {
      const spec = registrySpec(request.name, request.spec)
      if (!spec) {
        if (!request.optional && !request.peer && !request.location) warn(`${request.name}@${request.spec} isn't a registry package (git, file: or workspace:), which the runtime doesn't install`)
        continue
      }
      const found = lookup(request.name, request.location)
      if (found && (request.peer || fits(found.version, spec.range))) continue
      let doc
      try { doc = await document(spec.name) } catch (error) {
        if (request.optional || request.peer) continue
        throw error
      }
      const version = best(doc, spec.range)
      if (!version) {
        if (request.optional || request.peer) continue
        throw new Error(`No version of ${spec.name} matches ${request.spec}`)
      }
      const meta = doc.versions[version]
      const path = found && request.location ? `${request.location}/node_modules/${request.name}` : found?.path ?? `node_modules/${request.name}`
      const why = skip(spec.name, meta)
      tree.set(path, version)
      placed.set(path, { name: spec.name, version, path: `/${path}`, url: meta.dist.tarball, integrity: meta.dist.integrity, skip: why })
      if (why) continue
      next.push(...requests(path, meta.dependencies), ...requests(path, meta.optionalDependencies, { optional: true }))
      const optionalPeers = meta.peerDependenciesMeta ?? {}
      for (const [name, peerSpec] of Object.entries(meta.peerDependencies ?? {})) {
        if (!optionalPeers[name]?.optional) next.push({ location: parent(path), name, spec: peerSpec, peer: true })
      }
    }
    level = next
  }
  return [...placed.values()]
}

const requests = (location, dependencies, extra = {}) =>
  Object.entries(dependencies ?? {}).map(([name, spec]) => ({ location, name, spec, ...extra }))

// The package whose node_modules holds this one; '' for the project.
const parent = (path) => {
  const at = path.lastIndexOf('/node_modules/')
  return at < 0 ? '' : path.slice(0, at)
}

// The registry package and range a dependency asks for: a range, a dist tag, or an alias (`npm:other@^1`).
// null for git, file:, link:, workspace: and URL dependencies, and GitHub's `owner/repo`.
export function registrySpec(name, spec) {
  spec = String(spec ?? '').trim()
  if (spec.startsWith('npm:')) {
    const alias = spec.slice(4)
    const at = alias.indexOf('@', 1)
    name = at < 0 ? alias : alias.slice(0, at)
    spec = at < 0 ? '' : alias.slice(at + 1)
  }
  if (spec.includes(':') || spec.includes('/')) return null
  return { name, range: spec || '*' }
}

const fits = (version, range) => validRange(range, options) !== null && satisfies(version, range, options)

// `latest` when it satisfies the range, otherwise the highest that does; a dist tag names its version.
function best(doc, range) {
  const tags = doc['dist-tags'] ?? {}
  if (tags[range] && doc.versions[tags[range]]) return tags[range]
  if (validRange(range, options) === null) return null
  if (tags.latest && doc.versions[tags.latest] && satisfies(tags.latest, range, options)) return tags.latest
  return maxSatisfying(Object.keys(doc.versions), range, options)
    // A range naming a prerelease (`16.4.0-canary.12`, `^19.0.0-rc`) matches prereleases too.
    ?? maxSatisfying(Object.keys(doc.versions), range, { ...options, includePrerelease: true })
}

function stringsOf(object) {
  return Object.fromEntries(Object.entries(object ?? {}).filter(([, value]) => typeof value === 'string'))
}

async function inParallel(items, limit, work) {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++])
  }))
}
