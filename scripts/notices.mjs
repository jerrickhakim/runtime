// Writes THIRD_PARTY_NOTICES.md: the licenses of the third-party code the shipped runtimes contain. That's the npm
// dependencies of packages/node (bundled into Sources/WebRuntime/Runtime) and of packages/bundler (esbuild and
// Tailwind, copied into packages/bundler/dist/vendor; esbuild's WebAssembly carries Go's runtime), the Rust crates
// compiled to the runtime's WebAssembly, and Node's own lib modules with the minimatch Node bundles
// (packages/node/src/vendor). A package that ships no license file takes its text from scripts/licenses
// (<scope>__<name>.txt), or the run fails. With --check, fails when the file differs from what's written, like
// `ship:check`. `bun run ship` copies the file into each shipped runtime.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const out = path.join(root, 'THIRD_PARTY_NOTICES.md')
const licenseFile = (dir) => {
  const names = fs.readdirSync(dir).filter((name) => /^(licen[cs]e|copying)/i.test(name)).sort()
  // A dual-licensed crate ships one file per license; MIT is the one we use.
  const name = names.find((n) => /mit/i.test(n)) ?? names.find((n) => !/apache/i.test(n)) ?? names[0]
  return name ? fs.readFileSync(path.join(dir, name), 'utf8').trim() : null
}

const kept = (name) => {
  const file = path.join(root, 'scripts/licenses', `${name.replace('/', '__')}.txt`)
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : null
}

const entries = new Map()
const add = (id, license, text) => {
  if (!text) throw new Error(`${id} has no license file`)
  entries.set(id, { id, license, text })
}

// npm: the production dependencies, followed the way Node resolves them.
const resolve = (name, from) => {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const manifest = path.join(dir, 'node_modules', name, 'package.json')
    if (fs.existsSync(manifest)) return manifest
    if (path.dirname(dir) === dir) throw new Error(`${name} isn't installed below ${from}; run \`bun run setup\``)
  }
}
const walk = (name, from) => {
  const manifest = resolve(name, from)
  const json = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  const id = `${json.name}@${json.version}`
  if (entries.has(id)) return
  const text = licenseFile(path.dirname(manifest)) ?? kept(json.name)
  add(id, json.license ?? 'see below', text)
  for (const dependency of Object.keys(json.dependencies ?? {})) walk(dependency, path.dirname(manifest))
}
for (const folder of ['packages/node', 'packages/bundler']) {
  const json = JSON.parse(fs.readFileSync(path.join(root, folder, 'package.json'), 'utf8'))
  for (const dependency of Object.keys(json.dependencies ?? {})) walk(dependency, path.join(root, folder))
}

// Rust: the crates each WebAssembly module is built from, for the wasm target only.
for (const crate of ['zlib-rs', 'sha256-rs', 'buffer-rs']) {
  const metadata = JSON.parse(execFileSync('cargo', ['metadata', '--format-version', '1', '--filter-platform', 'wasm32-unknown-unknown'], {
    cwd: path.join(root, 'packages/node', crate),
    maxBuffer: 64 << 20,
  }))
  const used = new Set(metadata.resolve.nodes.map((node) => node.id))
  for (const pkg of metadata.packages) {
    if (!pkg.source || !used.has(pkg.id)) continue // our own crate
    add(`${pkg.name}@${pkg.version} (Rust)`, pkg.license, licenseFile(path.dirname(pkg.manifest_path)))
  }
}

// Node: the first section of its LICENSE is Node's own; of deps/, the runtime vendors only minimatch (below).
const version = /const NODE_VERSION = '([\d.]+)'/.exec(fs.readFileSync(path.join(root, 'packages/node/src/process.js'), 'utf8'))[1]
const local = path.join(root, '.repos/node/LICENSE')
const nodeLicense = fs.existsSync(local)
  ? fs.readFileSync(local, 'utf8')
  : await (await fetch(`https://raw.githubusercontent.com/nodejs/node/v${version}/LICENSE`)).text()
// Node's minimatch (deps/minimatch, bundled with the two @isaacs packages it depends on) is in node-lib.js too.
const section = (name) => new RegExp(`- ${name}, located at [^\\n]*\\n\\s*"""\\n([\\s\\S]*?)\\n\\s*"""`).exec(nodeLicense)[1].replace(/^ {4}/gm, '').trim()
add(`minimatch (Node ${version}'s deps/minimatch)`, 'ISC', section('minimatch'))
add('@isaacs/balanced-match@4.0.1 (in Node\'s minimatch)', 'MIT', kept('@isaacs/balanced-match'))
add('@isaacs/brace-expansion@5.0.0 (in Node\'s minimatch)', 'MIT', kept('@isaacs/brace-expansion'))
add('Go runtime (in esbuild-wasm\'s esbuild.wasm)', 'BSD-3-Clause', kept('go'))
add(`node@${version} (lib/: path, querystring, url, assert, util, and the internal modules they use, in packages/node/src/vendor)`, 'MIT', /"""\n([\s\S]*?)\n"""/.exec(nodeLicense)[1].trim())

// One section per license text, listing every package it covers.
const byText = new Map()
for (const entry of [...entries.values()].sort((a, b) => a.id.localeCompare(b.id))) {
  const group = byText.get(entry.text) ?? byText.set(entry.text, []).get(entry.text)
  group.push(entry)
}
const sections = [...byText].map(([text, group]) => [
  `## ${group.map((entry) => entry.id).join(', ')}`,
  '',
  `License: ${[...new Set(group.map((entry) => entry.license))].join(', ')}`,
  '',
  '```',
  text,
  '```',
].join('\n'))
const notices = [
  '# Third-party notices',
  '',
  'The runtimes this package ships (`Sources/WebRuntime/Runtime`, and the bundler in `packages/bundler/dist`) contain',
  'the following third-party code. This file is written by `bun run notices`, and `bun run ship` copies it into each;',
  'don\'t edit it by hand.',
  '',
  ...sections.flatMap((section) => [section, '']),
].join('\n')

if (process.argv.includes('--check')) {
  if (!fs.existsSync(out) || fs.readFileSync(out, 'utf8') !== notices) {
    console.error('THIRD_PARTY_NOTICES.md is out of date; run `bun run notices` and commit it.')
    process.exit(1)
  }
  console.log(`THIRD_PARTY_NOTICES.md is up to date (${entries.size} packages).`)
} else {
  fs.writeFileSync(out, notices)
  console.log(`THIRD_PARTY_NOTICES.md: ${entries.size} packages, ${byText.size} license texts`)
}
