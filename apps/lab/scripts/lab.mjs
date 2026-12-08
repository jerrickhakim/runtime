import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repo = path.resolve(here, '../..')
const bundleID = 'app.repogo.runtime-lab'
const skip = new Set(['Pods', 'DerivedData', '.build', '.expo', '.gradle', '__pycache__', '.git', '.venv', 'venv', '.next', 'dist', 'build', '.turbo', '.vercel', '.DS_Store', '.npmrc', '.yarnrc', '.yarnrc.yml', '.netrc', '.ssh', '.aws', '.config', '.codex', '.claude', 'environment.json', 'credentials.json', 'token.json', 'secrets.json'])
export function excluded(name, dependencies = false) {
  return skip.has(name) || (!dependencies && name === 'node_modules') || /^\.env($|\.)/i.test(name)
    || /\.(pem|key|p12|pfx|keystore|mobileprovision)$/i.test(name) || /^(id_rsa|id_ed25519|credentials|secrets)$/i.test(name)
}

// The package folders an app needs, relative to the workspace root: its dependencies and theirs, each found as
// Node finds it (the requiring folder's node_modules, then each folder above, to the root).
export function dependencyFolders(root, app) {
  const needed = new Set()
  const visit = (from, manifest) => {
    const fields = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
    for (const name of new Set(fields.flatMap((field) => Object.keys(manifest[field] ?? {})))) {
      for (let folder = from; ; folder = path.dirname(folder)) {
        const candidate = path.join(folder, 'node_modules', name)
        if (fs.existsSync(path.join(candidate, 'package.json'))) {
          // A linked package (bun's node_modules/.bun store, a workspace) resolves its own dependencies from
          // where it really is, as Node does: both places are needed.
          const real = fs.realpathSync(candidate)
          const relative = path.relative(root, candidate)
          if (!needed.has(relative)) {
            needed.add(relative)
            if (real.startsWith(root + path.sep)) needed.add(path.relative(root, real))
            visit(real.startsWith(root + path.sep) ? real : candidate, JSON.parse(fs.readFileSync(path.join(candidate, 'package.json'), 'utf8')))
          }
          break
        }
        if (folder === root || !folder.startsWith(root)) break
      }
    }
  }
  visit(app, JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8')))
  // The workspace root's own packages too: Node finds them from the app by walking up (Next looks for
  // typescript and @types/react there, and installs them with npm when they're missing).
  if (app !== root && fs.existsSync(path.join(root, 'package.json'))) visit(root, JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')))
  return needed
}

// `needed`: package folders to copy (dependencyFolders); without it every installed package is copied.
export function copyProject(source, destination, dependencies = false, needed = null) {
  const root = fs.realpathSync(source)
  let ancestor = path.resolve(destination)
  const suffix = []
  while (!fs.existsSync(ancestor)) { suffix.unshift(path.basename(ancestor)); ancestor = path.dirname(ancestor) }
  destination = path.join(fs.realpathSync(ancestor), ...suffix)
  if (destination === root || destination.startsWith(root + path.sep)) throw Error('Staging must be outside the source project')
  // A path under node_modules is copied when it's a needed package, inside one, or a folder leading to one.
  const wanted = (relative) => {
    if (!needed || !relative.split(path.sep).includes('node_modules')) return true
    for (const folder of needed) {
      if (relative === folder || relative.startsWith(folder + path.sep) || folder.startsWith(relative + path.sep)) return true
    }
    return false
  }
  function copy(from, to, ancestors = new Set()) {
    // A link to something that isn't there (a workspace package never built) is left out.
    if (!fs.existsSync(from)) return
    const real = fs.realpathSync(from)
    // A link to somewhere else in the project stays a link (bun keeps every package in node_modules/.bun and
    // links to it; copied as folders, packages lose the dependencies stored beside them).
    if (from !== root && fs.lstatSync(from).isSymbolicLink() && real.startsWith(root + path.sep)) {
      fs.mkdirSync(path.dirname(to), { recursive: true })
      fs.symlinkSync(path.relative(path.dirname(to), path.join(destination, path.relative(root, real))), to)
      return
    }
    if (real !== root && !real.startsWith(root + path.sep)) {
      // A package linked in from outside the project (`bun link`) isn't copied: nothing outside the project goes
      // to the phone. The app then fails where it needs it, which the run reports.
      if (path.relative(root, from).split(path.sep).includes('node_modules')) {
        console.error(`Skipped a package linked from outside the project: ${path.relative(root, from)}`)
        return
      }
      throw Error(`External symlink excluded: ${path.relative(root, from)}`)
    }
    if (ancestors.has(real)) throw Error(`Symlink cycle: ${path.relative(root, from)}`)
    const relative = path.relative(root, real).split(path.sep)
    if (relative.some(name => excluded(name, true) && !['dist', 'build', '.next', '.turbo', '.vercel'].includes(name))) throw Error('Symlink targets an excluded path')
    const info = fs.statSync(real)
    if (info.isDirectory()) {
      fs.mkdirSync(to, { recursive: true })
      const next = new Set([...ancestors, real])
      for (const entry of fs.readdirSync(real).sort()) {
        // Dependencies need their published dist/build folders.
        const inDependencies = from.split(path.sep).includes('node_modules')
        // Command links in node_modules/.bin aren't needed to run, and some point out of the project.
        if (inDependencies && entry === '.bin') continue
        if (!wanted(path.relative(root, path.join(from, entry)))) continue
        if (inDependencies && ['dist', 'build'].includes(entry)) copy(path.join(from, entry), path.join(to, entry), next)
        else if (!excluded(entry, dependencies)) copy(path.join(from, entry), path.join(to, entry), next)
      }
    } else if (info.isFile()) fs.copyFileSync(real, to)
  }
  copy(root, destination)
}

// Files and links below the folder, links not followed.
function filesBelow(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).sort((a,b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const file = path.join(folder, entry.name)
    return entry.isDirectory() ? filesBelow(file) : entry.isFile() || entry.isSymbolicLink() ? [file] : []
  })
}
export function digest(folder) {
  const hash = createHash('sha256')
  for (const file of filesBelow(folder)) {
    const isLink = fs.lstatSync(file).isSymbolicLink()
    hash.update(path.relative(folder, file)).update('\0').update(isLink ? `link:${fs.readlinkSync(file)}` : fs.readFileSync(file)).update('\0')
  }
  return hash.digest('hex')
}
function run(command, args, options = {}) { return execFileSync(command, args, { stdio: 'inherit', ...options }) }
export function snapshotRuntime(destination) {
  const node = path.join(repo, 'packages/node')
  const packages = fs.mkdtempSync(path.join(os.tmpdir(), 'runtime-lab-'))
  // As packages/ is laid out, so the runtime's imports of the SDK's sources (../../runtime/src) resolve.
  const temp = path.join(packages, 'node')
  try {
    for (const folder of ['src', 'scripts']) fs.cpSync(path.join(node, folder), path.join(temp, folder), { recursive: true })
    fs.cpSync(path.join(repo, 'packages/runtime/src'), path.join(packages, 'runtime/src'), { recursive: true })
    fs.symlinkSync(path.join(node, 'node_modules'), path.join(temp, 'node_modules'), 'dir')
    // Bun plugin paths must match resolved imports through the dependency symlink.
    const script = path.join(temp, 'scripts/bundle.mjs')
    fs.writeFileSync(script, "import fs from 'node:fs'\n" + fs.readFileSync(script, 'utf8').replace("const modules = path.join(here, '../node_modules')", "const modules = fs.realpathSync(path.join(here, '../node_modules'))"))
    run('bun', [path.join(temp, 'scripts/bundle.mjs')])
    fs.mkdirSync(path.join(destination, 'node'), { recursive: true })
    fs.copyFileSync(path.join(temp, 'dist/runtime.js'), path.join(destination, 'node/runtime.js'))
    for (const file of fs.readdirSync(path.join(node, 'app'))) fs.copyFileSync(path.join(node, 'app', file), path.join(destination, 'node', file))
  } finally { fs.rmSync(packages, { recursive: true, force: true }) }
  const bundler = path.join(repo, 'packages/bundler')
  const out = path.join(destination, 'bundler')
  fs.mkdirSync(out, { recursive: true })
  fs.copyFileSync(path.join(bundler, 'boot.js'), path.join(out, 'boot.js'))
  for (const folder of ['host', 'sandbox', 'fixtures']) fs.cpSync(path.join(bundler, folder), path.join(out, folder), { recursive: true })
  fs.mkdirSync(path.join(out, 'vendor'))
  for (const [source, target] of [
    ['esbuild-wasm/esm/browser.js', 'esbuild.js'], ['esbuild-wasm/esbuild.wasm', 'esbuild.wasm'],
    ['@tailwindcss/browser/dist/index.global.js', 'tailwind.js'],
  ]) fs.copyFileSync(path.join(bundler, 'node_modules', source), path.join(out, 'vendor', target))
}

function option(args, flag, fallback) {
  const index = args.indexOf(flag)
  if (index < 0) return fallback
  if (!args[index + 1] || args[index + 1].startsWith('--')) throw Error(`Missing value: ${flag}`)
  return args[index + 1]
}
function within(root, relative) {
  const result = path.resolve(root, relative)
  if (result !== root && !result.startsWith(root + path.sep)) throw Error('Path leaves staged project')
  return result
}
function json(file) { return JSON.parse(fs.readFileSync(file, 'utf8')) }

// The WebAssembly builds the runtime loads in place of native packages, beside those installed, at their versions, as
// the runtime's installers add them (install.js's STAND_INS, NodePackages.standIns): Contentlayer loads esbuild.
const STAND_INS = [['lightningcss', 'lightningcss-wasm'], ['esbuild', 'esbuild-wasm'], ['rollup', '@rollup/wasm-node']]

export function prepareStandins(project) {
  for (const [native, standIn] of STAND_INS) {
    // At the top of node_modules, or in a package store (bun's node_modules/.bun/lightningcss@<version>), from where
    // the WebAssembly build at the top of node_modules is found by walking up.
    const store = path.join(project, 'node_modules/.bun')
    const candidates = [path.join(project, 'node_modules', native, 'package.json'),
      ...(fs.existsSync(store) ? fs.readdirSync(store).filter((name) => name.startsWith(`${native}@`)).map((name) => path.join(store, name, 'node_modules', native, 'package.json')) : [])]
    const manifest = candidates.find((file) => fs.existsSync(file))
    if (!manifest) continue
    const version = json(manifest).version
    const cache = path.join(here, '.runs', 'compilers', `${standIn.replace('/', '+')}-${version}`)
    const installed = path.join(cache, 'node_modules', standIn)
    if (!fs.existsSync(path.join(installed, 'package.json'))) {
      fs.mkdirSync(cache, { recursive: true })
      fs.writeFileSync(path.join(cache, 'package.json'), JSON.stringify({ private: true, dependencies: { [standIn]: version } }))
      run('bun', ['install', '--ignore-scripts'], { cwd: cache })
    }
    // Each package the stand-in brought, a scope's one by one: the project may have others in the same scope.
    const packages = fs.readdirSync(path.join(cache, 'node_modules')).filter((name) => !name.startsWith('.'))
      .flatMap((name) => name.startsWith('@') ? fs.readdirSync(path.join(cache, 'node_modules', name)).map((inner) => `${name}/${inner}`) : [name])
    for (const name of packages) {
      const destination = path.join(project, 'node_modules', name)
      if (!fs.existsSync(destination)) fs.cpSync(path.join(cache, 'node_modules', name), destination, { recursive: true, dereference: true })
    }
  }
}

function stage(args) {
  if (!args[0]) throw Error('stage requires a project path')
  const source = fs.realpathSync(args[0])
  const directory = option(args, '--directory', '.')
  const app = within(source, directory)
  // A folder with an index.html and no package.json is a static page, served as it is and cross-origin isolated:
  // browser experiments (such as experiments/fs-transport) run on the phone this way.
  const isStatic = !fs.existsSync(path.join(app, 'package.json')) && fs.existsSync(path.join(app, 'index.html'))
  const pkg = isStatic ? {} : json(path.join(app, 'package.json'))
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  // Any other project with a dev script (Vite apps included, as RepoGo runs them since 0.1.63) is `node`: its dev
  // script runs in the runtime. A Vite app is built in the page by packages/bundler (`vite`) with --bundler, or when
  // it has no dev script to run (Lab's own fixture).
  const kind = isStatic ? 'static' : deps.next ? 'next'
    : deps.vite && (args.includes('--bundler') || !pkg.scripts?.dev) ? 'vite' : pkg.scripts?.dev ? 'node' : null
  if (!kind) throw Error('Unsupported project: choose an app folder with a dev script (or Next), or a folder with an index.html')
  const id = `${path.basename(source).replace(/[^a-zA-Z0-9_-]/g, '-')}-${randomUUID().slice(0, 8)}`
  const output = path.join(here, '.runs', id)
  const project = path.join(output, 'project')
  fs.mkdirSync(output, { recursive: true })
  try {
    // A workspace app takes only the packages it depends on, not every app's.
    const needed = args.includes('--dependencies') && directory !== '.' ? dependencyFolders(source, app) : null
    copyProject(source, project, args.includes('--dependencies'), needed)
    const stagedApp = within(project, directory)
    if (args.includes('--install')) run('bun', ['install', '--ignore-scripts'], { cwd: project })
    if (kind === 'next') {
      let nextRoot = stagedApp
      while (!fs.existsSync(path.join(nextRoot, 'node_modules/next/package.json'))) {
        if (nextRoot === project) throw Error('Missing Next dependencies: use --dependencies or --install')
        nextRoot = path.dirname(nextRoot)
      }
      const next = path.join(nextRoot, 'node_modules/next')
      const version = json(path.join(next, 'package.json')).version
      const binding = path.join(next, 'wasm/@next/swc-wasm-nodejs')
      if (!fs.existsSync(path.join(binding, 'wasm.js'))) {
        let installed = path.join(nextRoot, 'node_modules/@next/swc-wasm-nodejs')
        if (!fs.existsSync(path.join(installed, 'package.json')) || json(path.join(installed, 'package.json')).version !== version) {
          if (!/^\d+\.\d+\.\d+([-+][a-zA-Z0-9.-]+)?$/.test(version)) throw Error('Invalid installed Next version')
          const cache = path.join(here, '.runs', 'compilers', version)
          installed = path.join(cache, 'node_modules/@next/swc-wasm-nodejs')
          if (!fs.existsSync(path.join(installed, 'package.json'))) {
            fs.mkdirSync(cache, { recursive: true })
            fs.writeFileSync(path.join(cache, 'package.json'), JSON.stringify({ private: true, dependencies: { '@next/swc-wasm-nodejs': version } }))
            run('bun', ['install', '--ignore-scripts'], { cwd: cache })
          }
          if (json(path.join(installed, 'package.json')).version !== version) throw Error('Compiler version mismatch')
        }
        fs.mkdirSync(path.dirname(binding), { recursive: true })
        fs.cpSync(installed, binding, { recursive: true, dereference: true })
      }
    }
    // --env: the project's own variables (.env files, environment.json) go with it, so its services can start.
    // Copied as files, never read here; only the workspace root's and the app folder's.
    if (args.includes('--env')) {
      const folders = app === source ? [[source, project]] : [[source, project], [app, stagedApp]]
      for (const [sourceFolder, stagedFolder] of folders) {
        for (const name of fs.readdirSync(sourceFolder)) {
          if (/^\.env($|\.)/.test(name) || name === 'environment.json') fs.copyFileSync(path.join(sourceFolder, name), path.join(stagedFolder, name))
        }
      }
    }
    // --warm <fetched.json>: what an earlier run fetched (the runtime saves it there), so the first start asks for it
    // all in one `batch` request, as a reopened project does, not one request per file.
    const warm = option(args, '--warm')
    if (warm) {
      const list = json(warm)
      if (!Array.isArray(list.fetched)) throw Error('Invalid --warm list: expected { fetched: [[op, path, bytes]] }')
      fs.mkdirSync(path.join(project, 'node_modules/.cache/repogo'), { recursive: true })
      fs.copyFileSync(warm, path.join(project, 'node_modules/.cache/repogo/fetched.json'))
    } else fs.rmSync(path.join(project, 'node_modules/.cache/repogo/fetched.json'), { force: true })
    prepareStandins(project)
    const checks = option(args, '--checks') ? json(option(args, '--checks')) : []
    const edits = option(args, '--edits') ? json(option(args, '--edits')) : []
    if (!Array.isArray(checks) || checks.some(x => !x || typeof (x.selector ?? x.click) !== 'string')) throw Error('Invalid checks')
    if (!Array.isArray(edits) || edits.some(x => typeof x.path !== 'string' || typeof x.before !== 'string' || typeof x.after !== 'string' || !x.before)) throw Error('Invalid edits')
    for (const edit of edits) within(project, edit.path)
    if (kind === 'vite') {
      const files = {}
      for (const file of filesBelow(stagedApp)) {
        if (file.split(path.sep).includes('node_modules')) continue
        const bytes = fs.readFileSync(file)
        const text = bytes.toString('utf8')
        files['/' + path.relative(stagedApp, file).split(path.sep).join('/')] = Buffer.from(text).equals(bytes) && !bytes.includes(0) ? text : { b64: bytes.toString('base64') }
      }
      fs.writeFileSync(path.join(output, 'files.json'), JSON.stringify(files))
    }
    snapshotRuntime(path.join(output, 'runtime'))
    const config = { id, kind, directory: '/' + path.relative(project, stagedApp).split(path.sep).join('/'),
      route: option(args, '--route', '/'), checks, edits, warm: Boolean(warm),
      // Next and dev scripts: how many times the runtime starts again after the first, in a new page on the same store.
      ...((kind === 'next' || kind === 'node') && option(args, '--restarts') ? { restarts: Number(option(args, '--restarts')) } : {}),
      runtimeHash: digest(path.join(output, 'runtime')), projectHash: digest(project) }
    config.workloadHash = createHash('sha256').update(JSON.stringify({ kind, directory: config.directory, route: config.route, checks, edits, restarts: config.restarts })).digest('hex')
    fs.writeFileSync(path.join(output, 'case.json'), JSON.stringify(config, null, 2))
    console.log(output)
    return output
  } catch (error) {
    fs.writeFileSync(path.join(output, 'stage-error.json'), JSON.stringify({ status: 'blocked', error: error.message }, null, 2))
    throw error
  }
}

export function packCase(folder, output) {
  const names = ['project', 'runtime', 'case.json', ...(fs.existsSync(path.join(folder, 'files.json')) ? ['files.json'] : [])]
  const files = names.flatMap(name => fs.statSync(path.join(folder, name)).isDirectory() ? filesBelow(path.join(folder, name)) : [path.join(folder, name)])
  const isLink = (file) => fs.lstatSync(file).isSymbolicLink()
  const entries = files.map(file => ({ path: path.relative(folder, file).split(path.sep).join('/'),
    ...(isLink(file) ? { size: 0, link: fs.readlinkSync(file) } : { size: fs.statSync(file).size }) }))
  const header = Buffer.from(JSON.stringify(entries))
  const prefix = Buffer.alloc(4); prefix.writeUInt32BE(header.length)
  const destination = fs.openSync(output, 'w')
  const buffer = Buffer.alloc(1 << 20)
  try {
    fs.writeSync(destination, prefix); fs.writeSync(destination, header)
    for (const file of files) {
      if (isLink(file)) continue
      const source = fs.openSync(file, 'r')
      try { let count; while ((count = fs.readSync(source, buffer)) > 0) fs.writeSync(destination, buffer, 0, count) }
      finally { fs.closeSync(source) }
    }
  } finally { fs.closeSync(destination) }
}

function deviceArgs(device) { return ['--device', device, '--domain-type', 'appDataContainer', '--domain-identifier', bundleID] }
async function execute(args) {
  const folder = fs.realpathSync(args[0])
  const device = option(args, '--device')
  if (!device) throw Error('run requires --device <device ID>')
  const config = json(path.join(folder, 'case.json'))
  if (digest(path.join(folder, 'project')) !== config.projectHash || digest(path.join(folder, 'runtime')) !== config.runtimeHash) throw Error('Staged files changed; stage a fresh case before measuring')
  const runID = `${config.id}-${randomUUID().slice(0, 8)}`
  const destination = `Documents/${runID}`
  const result = path.join(folder, 'runs', runID)
  fs.mkdirSync(result, { recursive: true })
  const packed = path.join(result, 'case.labpack.gz')
  packCase(folder, packed.slice(0, -3))
  run('gzip', ['-1', packed.slice(0, -3)])
  console.log(`Transferring ${(fs.statSync(packed).size / (1 << 20)).toFixed(1)} MiB to ${runID}`)
  try {
    run('xcrun', ['devicectl', 'device', 'copy', 'to', ...deviceArgs(device), '--source', packed, '--destination', `Documents/${runID}.labpack`, '--timeout', '120'])
  } finally { fs.rmSync(packed, { force: true }) }
  // --fs-xhr: the runtime's NodeFS calls stay on XHR, not the page's relay to Swift (REPOGO_FS_RELAY=0; the report's
  // `fsRelay` false). --native-swc: Next's async SWC transforms compile in the app's native SWC (REPOGO_NATIVE_SWC=1;
  // the report's `nativeSWC` true).
  run('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', device, '--terminate-existing', bundleID, '--', '--case', runID,
    ...(args.includes('--fs-xhr') ? ['--fs-xhr'] : []), ...(args.includes('--native-swc') ? ['--native-swc'] : [])])
  // The phone may first wait up to 10 minutes to cool down, then has 10 minutes for the run.
  const deadline = Date.now() + 1260000
  while (Date.now() < deadline) {
    try {
      run('xcrun', ['devicectl', 'device', 'copy', 'from', ...deviceArgs(device), '--source', `${destination}/results/report.json`, '--destination', path.join(result, 'report.json'), '--timeout', '10'], { stdio: 'ignore' })
      const report = json(path.join(result, 'report.json'))
      report.deviceID = device
      fs.writeFileSync(path.join(result, 'report.json'), JSON.stringify(report, null, 2))
      run('xcrun', ['devicectl', 'device', 'copy', 'from', ...deviceArgs(device), '--source', `${destination}/results`, '--destination', path.join(result, 'artifacts'), '--timeout', '30'])
      console.log(JSON.stringify({ status: report.status, result }, null, 2))
      if (report.status !== 'passed') process.exitCode = 1
      return { report, result }
    } catch (error) {
      if (fs.existsSync(path.join(result, 'report.json'))) throw error
    }
    await new Promise(resolve => setTimeout(resolve, 3000))
  }
  fs.writeFileSync(path.join(result, 'report.json'), JSON.stringify({ status: 'failed', error: 'No phone report before deadline', deviceID: device }))
  throw Error(`Phone did not report: ${result}`)
}

export function compare(before, after) {
  if (before.status !== 'passed' || after.status !== 'passed') throw Error('Only passing runs can be compared')
  for (const key of ['projectHash', 'workloadHash', 'harnessHash', 'deviceID', 'os']) if (!before[key] || before[key] !== after[key]) throw Error(`Comparison mismatch: ${key}`)
  if (!before.phases?.length || before.phases.length !== after.phases?.length) throw Error('Phase mismatch')
  return after.phases.map(phase => {
    const baseline = before.phases.find(x => x.phase === phase.phase)
    if (!baseline || baseline.thermalState !== phase.thermalState) throw Error('Phase or thermal state mismatch')
    return { phase: phase.phase, beforeMS: baseline.checksMS, afterMS: phase.checksMS,
      changePercent: baseline.checksMS ? 100 * (phase.checksMS / baseline.checksMS - 1) : null }
  })
}

async function suite(file, device) {
  if (!device) throw Error('suite requires --device <ID>')
  const base = path.dirname(path.resolve(file))
  const cases = json(file)
  if (!Array.isArray(cases)) throw Error('Suite must be an array')
  const results = []
  for (const entry of cases) {
    try {
      const args = [path.resolve(base, entry.project)]
      for (const name of ['directory', 'route', 'checks', 'edits']) {
        if (entry[name]) args.push('--' + name, ['checks', 'edits'].includes(name) ? path.resolve(base, entry[name]) : entry[name])
      }
      if (entry.dependencies) args.push('--dependencies')
      if (entry.install) args.push('--install')
      const staged = stage(args)
      const { report, result } = await execute([staged, '--device', device])
      results.push({ project: entry.project, status: report.status, result })
    } catch (error) {
      results.push({ project: entry.project, status: 'blocked', error: error.message })
      process.exitCode = 1
    }
  }
  const out = path.join(here, '.runs', `suite-${randomUUID()}.json`)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, JSON.stringify(results, null, 2))
  console.table(results)
  console.log(out)
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'stage') return stage(args)
  if (command === 'run') return execute(args)
  if (command === 'suite') return suite(args[0], option(args, '--device'))
  if (command === 'compare') return console.table(compare(json(args[0]), json(args[1])))
  console.log('stage <project> [--directory member] [--dependencies|--install] [--bundler] [--checks checks.json] [--edits edits.json] [--restarts N]\nrun <staged folder> --device <ID>\ncompare <before report.json> <after report.json>\nsuite <suite.json> --device <ID>')
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) main().catch(error => { console.error(error.message); process.exitCode = 1 })
