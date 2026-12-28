// `npm install` for a session whose files are handed over (files.js): installs exactly what the project's lockfile
// lists, package-lock.json (versions 2 and 3, as NodePackages.swift reads it), pnpm-lock.yaml (v5, v6 and v9), or bun.lock, into its node_modules.
// Each tarball comes from the registry (CORS allows it), or from the project's own files for a `file:` archive
// (as NodeLocalPackages.swift installs one), is checked against the lockfile's integrity, unpacked with the
// platform's gzip, and a registry's kept in `cache` (the Cache API) for the next install. Without a lockfile (or with
// only a yarn.lock, which it doesn't read) it resolves package.json's ranges from the registry, as `npm install`
// does and NodePackages.swift does on the phone (resolve.js).
// As NodePackages.swift does, it adds what the runtime loads in place of native code: lightningcss-wasm beside
// lightningcss, esbuild-wasm beside esbuild and @rollup/wasm-node beside rollup (which Vite needs), each at the
// version of what it stands in for, Rolldown's and oxc's WebAssembly builds with their dependencies, and SWC's
// WebAssembly build where Next looks for it.
// Packages for one OS or CPU are native binaries the runtime can't load, so they're skipped, except the WebAssembly
// builds it loads in their place (natives.js's WASM_BUILDS: Rolldown's, oxc's and Astro's). Install scripts
// don't run: report them without preventing unrelated code (such as next dev) from starting. Packages which
// need a skipped build still report their own load error if used. REPLACED packages use WebAssembly instead.
import { fromPnpmLock } from './pnpm-lock.js'
import { resolve } from './resolve.js'
import { WASM_BUILDS } from './natives.js'
import { nativeFetch } from './native-fetch.js'

const DEFAULT_REGISTRY = 'https://registry.npmjs.org'
const LIFECYCLE = ['preinstall', 'install', 'postinstall']
// Their install scripts fetch native binaries the runtime loads WebAssembly builds in place of.
const REPLACED = new Set(['esbuild', '@swc/core', 'lightningcss'])
const PARALLEL = 8
const decoder = new TextDecoder()

class InstallError extends Error {}

// Why a package isn't installed, if it's for one OS or CPU (`os`, `cpu` in its lockfile entry): 'platform', or null.
export const platformOnly = (name, meta) => ((meta.os || meta.cpu) && !WASM_BUILDS.includes(name) ? 'platform' : null)

// `project` is files.js's: read with send('read'), installed files go in with place(). Answers the exit code.
export async function install({ project, fetch = nativeFetch, cache = null, log = console.log, warn = console.warn,
  now = () => performance.now() }) {
  const started = now()
  try {
    const manifest = readJSON(project, '/package.json')
    if (!manifest) throw new InstallError('There is no package.json to install from')
    let planned = plan(project)
    if (!planned) {
      if (readText(project, '/yarn.lock') !== null) warn("yarn.lock isn't read yet: versions are resolved from package.json's ranges, so they may differ from yarn.lock's")
      const resolving = now()
      const resolved = await resolve(manifest, { fetch, registry: DEFAULT_REGISTRY, warn, skip: platformOnly })
      log(`Resolved ${resolved.length} packages from the registry in ${((now() - resolving) / 1000).toFixed(1)} s`)
      planned = { lockfile: 'package.json (no lockfile)', packages: resolved }
    } else {
      // What package.json asks for that the lockfile doesn't list (just added, by `npm install <name>` or by hand), from the
      // registry, as npm adds it: what the lockfile placed stays where it is.
      const missing = Object.fromEntries(Object.entries({ ...manifest.dependencies, ...manifest.devDependencies })
        .filter(([name]) => !planned.packages.some((one) => one.path === `/node_modules/${name}`)))
      if (Object.keys(missing).length) {
        log(`${planned.lockfile} doesn't list ${Object.keys(missing).join(', ')}: resolved from the registry`)
        const resolved = await resolve({ dependencies: missing }, { fetch, registry: DEFAULT_REGISTRY, warn, skip: platformOnly })
        const placed = new Set(planned.packages.map((one) => one.path))
        planned = { ...planned, packages: [...planned.packages, ...resolved.filter((one) => !placed.has(one.path))] }
      }
    }
    const packages = planned.packages.filter((one) => !one.skip)
    const skipped = planned.packages.length - packages.length
    log(`Installing ${packages.length} packages from ${planned.lockfile}${skipped ? ` (${skipped} for another OS or CPU skipped)` : ''}`)

    let cached = 0
    const scripts = []
    const installed = new Map() // path → package.json
    // Next needs another copy under next/wasm. Keep only this package's unpacked files
    // until the registry confirms the exact archive Next needs (see addFromRegistry).
    let swc
    await inParallel(packages, PARALLEL, async (one) => {
      const { bytes, fromCache } = await tarball(one, { project, fetch, cache })
      if (fromCache) cached++
      const keep = one.path === '/node_modules/@next/swc-wasm-nodejs' && one.integrity ? [] : null
      const manifestOf = await unpack(bytes, one.path, project, keep)
      if (keep) swc = { url: one.url, integrity: one.integrity, files: keep }
      installed.set(one.path, manifestOf)
      if (LIFECYCLE.some((name) => manifestOf?.scripts?.[name]) && !REPLACED.has(one.name)) scripts.push(one.name)
    })

    const added = await addReplacements(installed, { project, fetch, cache, log, warn, swc })
    const ownScripts = LIFECYCLE.concat('prepare').filter((name) => manifest.scripts?.[name])
    if (ownScripts.length) warn(`package.json's ${ownScripts.join(', ')} script${ownScripts.length > 1 ? 's' : ''} didn't run: the runtime doesn't run install scripts`)

    const seconds = ((now() - started) / 1000).toFixed(1)
    log(`Added ${packages.length + added} packages in ${seconds} s${cached ? ` (${cached} from the cache)` : ''}`)
    if (scripts.length) {
      warn(`These packages have install scripts, which the runtime doesn't run, so they may be missing what the scripts build: ${scripts.sort().join(', ')}`)
    }
    return 0
  } catch (error) {
    warn(error instanceof InstallError ? error.message : `The install failed: ${error.stack ?? error}`)
    return 1
  }
}

// package.json's text with `add`'s packages (commands.ts's plan of `npm install <name>…`) in dependencies, or
// devDependencies when `dev`, and out of the other, as npm moves them: each at its range, or `^` the registry's latest.
// Keeps the file's order and indent.
export async function addToPackageJSON(text, { packages, dev }, { fetch = nativeFetch, registry = DEFAULT_REGISTRY } = {}) {
  const manifest = JSON.parse(text)
  const into = dev ? 'devDependencies' : 'dependencies'
  const other = dev ? 'dependencies' : 'devDependencies'
  for (const { name, range } of packages) {
    let wanted = range
    if (wanted === undefined) {
      const response = await fetch(`${registry}/${name.replace('/', '%2f')}`, { headers: { accept: 'application/vnd.npm.install-v1+json' } })
      if (!response.ok) throw new InstallError(`${name}: the registry answered ${response.status}`)
      const latest = (await response.json())['dist-tags']?.latest
      if (!latest) throw new InstallError(`${name}: the registry has no latest version`)
      wanted = `^${latest}`
    }
    manifest[into] = sortedKeys({ ...manifest[into], [name]: wanted })
    if (manifest[other]) delete manifest[other][name]
  }
  const indent = text.match(/^[ \t]+(?=")/m)?.[0] ?? '  '
  return JSON.stringify(manifest, null, indent) + (text.endsWith('\n') ? '\n' : '')
}

const sortedKeys = (object) => Object.fromEntries(Object.entries(object).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

// What to install, from the project's lockfile: [{ name, version, path, url, integrity, skip }]; null without one.
export function plan(project) {
  const npm = readJSON(project, '/package-lock.json')
  if (npm) return { lockfile: 'package-lock.json', packages: fromPackageLock(npm) }
  const pnpm = readText(project, '/pnpm-lock.yaml')
  if (pnpm !== null) return { lockfile: 'pnpm-lock.yaml', packages: fromPnpmLock(pnpm) }
  const bun = readText(project, '/bun.lock')
  if (bun !== null) return { lockfile: 'bun.lock', packages: fromBunLock(parseLoose(bun)) }
  if (readText(project, '/bun.lockb') !== null) throw new InstallError("bun.lockb is binary, which the runtime can't read: run `bun install --save-text-lockfile` to write bun.lock")
  return null
}

// package-lock.json version 2 or 3: `packages`, each at the path npm put it.
function fromPackageLock(lock) {
  if (!lock.packages) throw new InstallError(`package-lock.json version ${lock.lockfileVersion} has no "packages"; the runtime reads versions 2 and 3`)
  const packages = []
  for (const [key, entry] of Object.entries(lock.packages)) {
    // The project itself, and packages that come inside another package's tarball (as NodePackages.swift skips them).
    if (key === '' || !key.includes('node_modules/') || entry.inBundle) continue
    const name = entry.name ?? key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length)
    if (entry.link) throw new InstallError(`${name} is a link to ${entry.resolved} (a workspace or file: package), which the runtime doesn't install`)
    if (!entry.resolved?.startsWith('http') && !archive(entry.resolved)) {
      throw new InstallError(`${name} comes from ${entry.resolved ?? 'nowhere the lockfile says'}, neither a registry nor a .tgz in the project`)
    }
    packages.push({ name, version: entry.version, path: `/${key}`, url: entry.resolved, integrity: entry.integrity,
      skip: platformOnly(name, entry) })
  }
  return packages
}

// bun.lock: `packages`, keyed by where they go ("send/debug" is debug inside send), each
// [name@version, registry, { os, cpu, ... }, integrity].
function fromBunLock(lock) {
  const packages = []
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    const [spec, registry, meta = {}, integrity] = entry
    const at = spec.lastIndexOf('@')
    const name = spec.slice(0, at)
    const version = spec.slice(at + 1)
    const path = '/' + placement(key).map((one) => `node_modules/${one}`).join('/')
    // A file: archive is ["name@vendor/name-1.0.0.tgz", { dependencies }, integrity].
    if (archive(`file:${version}`)) {
      packages.push({ name, version, path, url: `file:${version}`, integrity: entry[2] })
      continue
    }
    if (!/^\d/.test(version)) throw new InstallError(`${spec} isn't a registry package (a workspace, git or file: one), which the runtime doesn't install`)
    packages.push({ name, version, path, url: tarballURL(name, version, registry), integrity,
      skip: platformOnly(name, meta) })
  }
  return packages
}

// "a/@scope/b" → ["a", "@scope/b"]
function placement(key) {
  const parts = key.split('/')
  const names = []
  for (let index = 0; index < parts.length; index++) names.push(parts[index].startsWith('@') ? `${parts[index]}/${parts[++index]}` : parts[index])
  return names
}

function tarballURL(name, version, registry) {
  if (registry && /\.tgz($|\?)/.test(registry)) return registry
  const base = (registry || DEFAULT_REGISTRY).replace(/\/$/, '')
  return `${base}/${name}/-/${name.slice(name.lastIndexOf('/') + 1)}-${version}.tgz`
}

// A `file:` tarball's place among the project's files ("file:vendor/a.tgz" → "/vendor/a.tgz"), or null when
// `resolved` isn't one. Lockfiles write it relative to the project, which it may not leave.
export function archive(resolved) {
  if (!resolved?.startsWith('file:') || !/\.(tgz|tar\.gz)$/.test(resolved)) return null
  const parts = []
  for (const part of resolved.slice('file:'.length).split('/')) {
    if (part === '..') {
      if (!parts.length) throw new InstallError(`${resolved} is outside the project`)
      parts.pop()
    } else if (part && part !== '.') parts.push(part)
  }
  return '/' + parts.join('/')
}

// The tarball's bytes, from the project for a `file:` one, otherwise from the cache when it holds them, checked
// against `integrity` either way.
async function tarball({ name, version, url, integrity }, { project, fetch, cache }) {
  const local = archive(url)
  if (local) {
    const read = project.send('read', local)
    if (read.status !== 200) throw new InstallError(`${name}: ${local.slice(1)}, which the lockfile installs it from, isn't in the project`)
    const bytes = new Uint8Array(read.body)
    if (integrity && !(await matches(bytes, integrity))) throw new InstallError(`${name}: ${local.slice(1)} doesn't match the lockfile's integrity`)
    return { bytes, fromCache: false }
  }
  let response = await cache?.match(url)
  const fromCache = Boolean(response)
  if (!response) {
    response = await fetch(url)
    if (!response.ok) throw new InstallError(`${name}@${version}: ${url} answered ${response.status}`)
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (integrity && !(await matches(bytes, integrity))) {
    if (fromCache) await cache.delete(url)
    throw new InstallError(`${name}@${version}: the tarball doesn't match the lockfile's integrity`)
  }
  if (!fromCache && cache) await cache.put(url, new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } }))
  return { bytes, fromCache }
}

// Subresource integrity: "sha512-<base64>" (or sha256, sha1), any of several.
async function matches(bytes, integrity) {
  for (const one of integrity.trim().split(/\s+/)) {
    const [algorithm, expected] = [one.slice(0, one.indexOf('-')), one.slice(one.indexOf('-') + 1)]
    const name = { sha512: 'SHA-512', sha384: 'SHA-384', sha256: 'SHA-256', sha1: 'SHA-1' }[algorithm]
    if (!name) continue
    const digest = new Uint8Array(await crypto.subtle.digest(name, bytes))
    if (base64(digest) === expected) return true
  }
  return false
}

// A .tgz's files under `path`, without the tarball's top folder ("package/"); answers its package.json.
async function unpack(bytes, path, project, keep) {
  const tar = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
  let manifest = null
  for (const { name, contents } of entries(tar)) {
    const inside = name.split('/').slice(1).filter((part) => part && part !== '.' && part !== '..').join('/')
    if (!inside) continue
    project.place(`${path}/${inside}`, contents)
    keep?.push([inside, contents])
    if (inside === 'package.json') manifest = JSON.parse(decoder.decode(contents))
  }
  return manifest
}

// A tar's regular files: ustar headers, with pax and GNU long names.
export function* entries(tar) {
  let longName = null
  for (let offset = 0; offset + 512 <= tar.length;) {
    const header = tar.subarray(offset, offset + 512)
    if (header.every((byte) => byte === 0)) break
    const size = parseInt(text(header, 124, 12).trim() || '0', 8)
    const type = String.fromCharCode(header[156] || 48)
    const body = tar.subarray(offset + 512, offset + 512 + size)
    offset += 512 + Math.ceil(size / 512) * 512
    if (type === 'x') {
      const path = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(decoder.decode(body))
      if (path) longName = path[1]
      continue
    }
    if (type === 'L') {
      longName = text(body, 0, body.length)
      continue
    }
    const prefix = text(header, 345, 155)
    const name = longName ?? (prefix ? `${prefix}/${text(header, 0, 100)}` : text(header, 0, 100))
    longName = null
    if (type === '0' || type === '\0' || type === '7') yield { name, contents: body.slice() }
  }
}

function text(bytes, start, length) {
  const field = bytes.subarray(start, start + length)
  const end = field.indexOf(0)
  return decoder.decode(end < 0 ? field : field.subarray(0, end))
}

// The packages the runtime loads in place of native code, when what they stand in for is installed: answers
// how many it added.
// Native packages and the WebAssembly builds the runtime loads in their place.
const STAND_INS = [['lightningcss', 'lightningcss-wasm'], ['esbuild', 'esbuild-wasm'], ['rollup', '@rollup/wasm-node']]
// napi-rs WebAssembly builds (natives.js's WASM_BUILDS), added with their dependencies (the napi-rs and emnapi
// runtimes) when a lockfile doesn't list them: Rolldown 1.2.2 and later no longer name theirs as an optional dependency.
// sharp (Emscripten, with the emnapi runtime) goes on to its WebAssembly build when the native one fails, but only names
// it through @img/sharp-webcontainers-wasm32, a package for one CPU.
const WASM_STAND_INS = [['rolldown', '@rolldown/binding-wasm32-wasi'], ['oxc-parser', '@oxc-parser/binding-wasm32-wasi'],
  ['oxc-transform', '@oxc-transform/binding-wasm32-wasi'], ['oxc-minify', '@oxc-minify/binding-wasm32-wasi'],
  ['sharp', '@img/sharp-wasm32']]

async function addReplacements(installed, { project, fetch, cache, log, warn, swc }) {
  let added = 0
  // A stand-in is extra: when the registry has none for this version (sharp 0.31 predates @img/sharp-wasm32), the
  // install goes on without it and the native package fails as it would without one.
  const tryAdding = async (native, standIn, version, add) => {
    try {
      added += await add()
      log(`Added ${standIn}@${version}, which the runtime loads in place of ${native}'s native code`)
    } catch (error) {
      warn(`${standIn}@${version} couldn't be added, so ${native}'s native code won't load: ${error.message ?? error}`)
    }
  }
  // Beside each copy installed, at its version: a nested one (fuwari's astro/node_modules/vite/node_modules/rollup)
  // resolves its stand-in from where it is.
  for (const [native, standIn] of STAND_INS) {
    for (const [where, found] of [...installed]) {
      if (!where.endsWith(`/node_modules/${native}`)) continue
      const beside = `${where.slice(0, -native.length)}${standIn}`
      if (installed.has(beside)) continue
      await tryAdding(native, standIn, found.version, async () => {
        await addFromRegistry(standIn, found.version, beside, { project, fetch, cache })
        installed.set(beside, { version: found.version })
        return 1
      })
    }
  }
  for (const [native, standIn] of WASM_STAND_INS) {
    const found = installed.get(`/node_modules/${native}`)
    if (!found || installed.has(`/node_modules/${standIn}`)) continue
    await tryAdding(native, standIn, found.version, () => addWithDependencies(standIn, found.version, { project, fetch, cache }))
  }
  const next = installed.get('/node_modules/next')
  const swcPath = '/node_modules/next/wasm/@next/swc-wasm-nodejs'
  if (next && !installed.has(swcPath)) {
    await addFromRegistry('@next/swc-wasm-nodejs', next.version, swcPath, { project, fetch, cache }, swc)
    log(`Added @next/swc-wasm-nodejs@${next.version} where Next looks for its WebAssembly compiler`)
    added++
  }
  return added
}

// A package and what it depends on, resolved from the registry (resolve.js): the package goes in the project's
// node_modules, its dependencies in its own, so they can't displace what the lockfile installed. Answers how many.
async function addWithDependencies(name, version, { project, fetch, cache }) {
  const resolved = await resolve({ dependencies: { [name]: version } }, { fetch, registry: DEFAULT_REGISTRY, skip: platformOnly })
  const packages = resolved.filter((one) => !one.skip).map((one) => one.path === `/node_modules/${name}` ? one
    : { ...one, path: `/node_modules/${name}${one.path}` })
  await inParallel(packages, PARALLEL, async (one) => {
    const { bytes } = await tarball(one, { project, fetch, cache })
    await unpack(bytes, one.path, project)
  })
  return packages.length
}

async function addFromRegistry(name, version, path, { project, fetch, cache }, verified) {
  const response = await fetch(`${DEFAULT_REGISTRY}/${name}/${version}`)
  if (!response.ok) throw new InstallError(`${name}@${version}: the registry answered ${response.status}`)
  const { dist } = await response.json()
  // The first tarball already passed this integrity check. place copies each file,
  // so edits at either path remain independent.
  if (verified && verified.url === dist.tarball && verified.integrity === dist.integrity) {
    for (const [inside, contents] of verified.files) project.place(`${path}/${inside}`, contents)
    return
  }
  const { bytes } = await tarball({ name, version, url: dist.tarball, integrity: dist.integrity }, { project, fetch, cache })
  await unpack(bytes, path, project)
}

async function inParallel(items, limit, work) {
  let next = 0
  const run = async () => {
    while (next < items.length) await work(items[next++])
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run))
}

function readText(project, path) {
  const response = project.send('read', path)
  return response.status === 200 ? decoder.decode(response.body) : null
}

function readJSON(project, path) {
  const text = readText(project, path)
  if (text === null) return null
  try {
    return JSON.parse(text)
  } catch {
    throw new InstallError(`${path.slice(1)} isn't valid JSON`)
  }
}

// JSON with trailing commas, as bun.lock writes it.
export function parseLoose(source) {
  let out = ''
  let inString = false
  for (let index = 0; index < source.length; index++) {
    const char = source[index]
    if (inString) {
      out += char
      if (char === '\\') out += source[++index]
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    if (char === ',') {
      let ahead = index + 1
      while (/\s/.test(source[ahead] ?? '')) ahead++
      if (source[ahead] === '}' || source[ahead] === ']') continue
    }
    out += char
  }
  return JSON.parse(out)
}

function base64(bytes) {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
  return btoa(binary)
}

