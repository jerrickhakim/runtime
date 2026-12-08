// Opens sites in RepoGo on an iPhone, once each, and reads how far each load got at fixed checkpoints from the dev logs
// (RepoGo's log server, localhost:3939): no waiting for logs to go quiet, no retries. Each site gets a fresh launch of
// the app (so it loads alone), is opened by a `repogo://browser` deep link, then is read at 15, 30 and 45 s; it moves on
// as soon as its page has answered, or after the last checkpoint, recorded as not done. Each run is saved with the
// runtime version and device (benchmarks/<date>_<time>_repogo-<version>.json) and compared with the latest saved run
// of another version on the same device, so the previous version needn't be run again.
//   node scripts/repogo-bench.mjs next-app sveltekit-3 nuxt     (ports read from the phone's sites.json)
//   node scripts/repogo-bench.mjs next-app:5176 sveltekit-3:5182 nuxt:5177
//   --version 0.1.48 (default: the runtime tag of RepoGo's last deploy), --device <devicectl id> (or REPOGO_DEVICE),
//   --rounds 2 opens the list twice, --checkpoints 15,30,45 sets the reads (seconds after the link)
//   --fresh 5174: before each site, RepoGo's `ios-examples --fresh --port 5174 <name>` deletes the phone's copied
//   examples and their ports (a RepoGo Debug build's --reset-copies), writes the site's port and copies the one
//   example, so every site is a first open on the same port. Names are the demo's examples.
//   --clear-caches (with --fresh): the package cache and WebKit's data are deleted too, a first open from nothing.
//   --app-args "<arguments>": passed to RepoGo at each site's launch, e.g. "-repogo.node.nativeSWC NO" (a flag's
//   UserDefaults key and value, for that launch only).
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback)
const device = option('--device', process.env.REPOGO_DEVICE)
if (!device) throw new Error('Pass --device <devicectl id>, or set REPOGO_DEVICE')
// The version RepoGo was last deployed with: its deploy log says `Runtime: <url> @ <tag>`.
// RepoGo's checkout (maintainers only): REPOGO_DIR, else ~/Desktop/apps/repogo/codev2. Outside it, pass --version.
const repogoDir = process.env.REPOGO_DIR ?? join(homedir(), 'Desktop/apps/repogo/codev2')
const deployLog = join(repogoDir, '.logs/ios-deploy/repogo.log')
const deployed = existsSync(deployLog) ? [...readFileSync(deployLog, 'utf8').matchAll(/Runtime: \S+ @ (\S+)/g)].at(-1)?.[1] : undefined
const version = option('--version', option('--label', deployed))
if (!version) throw new Error('No runtime version: pass --version, or deploy RepoGo first (its deploy log names the tag)')
const label = version
const rounds = Number(option('--rounds', 1))
const checkpoints = option('--checkpoints', '15,30,45').split(',').map(Number)
const freshPort = args.includes('--fresh') ? Number(option('--fresh')) : null
if (freshPort !== null && !(freshPort > 0)) throw new Error('--fresh takes the port each site runs on, e.g. --fresh 5174')
const clearCaches = args.includes('--clear-caches')
const appArgs = option('--app-args', '').split(' ').filter(Boolean)
const examplesScript = join(repogoDir, 'scripts/ios/examples.sh')
// The phone's copied examples gone, then this one alone on the fresh port.
function freshCopy(name) {
  const said = execFileSync('bash', [examplesScript, '--fresh', ...(clearCaches ? ['--clear-caches'] : []), '--port', String(freshPort), name],
    { encoding: 'utf8', env: { ...process.env, IOS_DEVICECTL_ID: device } })
  console.error(said.trim().split('\n').map((line) => `  ${line}`).join('\n'))
}
// A bare name takes its port from the phone's own record (RepoGo's LocalHost/sites.json): the folder itself, or
// `<name>-example` as `bun run ios-examples` copies it.
let saved
const savedPort = (name) => {
  if (!saved) {
    const folder = mkdtempSync(join(tmpdir(), 'repogo-sites-'))
    execFileSync('xcrun', ['devicectl', 'device', 'copy', 'from', '--device', device, '--domain-type', 'appDataContainer',
      '--domain-identifier', 'app.repogo', '--source', 'Library/Application Support/LocalHost/sites.json',
      '--destination', join(folder, 'sites.json')], { stdio: 'ignore' })
    saved = JSON.parse(readFileSync(join(folder, 'sites.json'), 'utf8'))
  }
  const site = saved.find((site) => site.root === name) ?? saved.find((site) => site.root === `${name}-example`)
  if (!site?.port) throw new Error(`No port saved on the phone for ${name}: ${saved.map((site) => `${site.root}:${site.port}`).join(' ')}`)
  return site.port
}
const sites = args.filter((arg, i) => /^\w[\w.-]*(:\d+)?$/.test(arg) && !args[i - 1]?.startsWith('--')).map((arg) => {
  const [name, port] = arg.split(':')
  return { name, port: freshPort ?? (port ? Number(port) : savedPort(name)) }
})
if (!sites.length) throw new Error('Name the sites, e.g. next-app (its port read from the phone) or next-app:5176')
console.log(`Sites: ${sites.map((site) => `${site.name}:${site.port}`).join(' ')}`)

const server = process.env.REPOGO_LOG_SERVER ?? 'http://localhost:3939'
const query = async (sql) => {
  const response = await fetch(`${server}/query`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql }) })
  if (!response.ok) throw new Error(`${server}/query answered ${response.status}`)
  return response.json()
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const stamp = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z')

// How far one site's load got: the first runtime run in the launch is the linked site's (the app was relaunched for it).
async function state(launch, port) {
  const rows = await query(`SELECT id, message FROM logs WHERE launch_id='${launch}' AND category='node' ORDER BY id`)
  const starts = rows.filter((row) => row.message.startsWith('Starting '))
  const mine = starts.find((row) => row.message.includes(`for port ${port}`))
  const out = { project: mine?.message.match(/\(([^)]+)\)/)?.[1], serverStartedS: null, nextPreparedMS: null, firstPageMS: null, firstPageHandlerMS: null, slowestHandlerMS: null, requests: 0, ended: null, otherSites: starts.filter((row) => row !== mine).length }
  let run
  for (const { message } of rows) {
    const started = /^The server started in ([\d.]+) s/.exec(message)
    if (started && out.serverStartedS === null) out.serverStartedS = Number(started[1])
    if (/web process ended/.test(message) && message.includes(`port ${port}`)) out.ended ??= message.slice(0, 160)
    const lifecycle = /^log: lifecycle (\{.*\})$/.exec(message)
    if (!lifecycle) continue
    let line
    try { line = JSON.parse(lifecycle[1]) } catch { continue }
    if (!line.run) continue
    run ??= line.run
    if (line.run !== run) continue
    if (line.phase === 'next-prepared') out.nextPreparedMS = line.elapsedMS
    if (line.phase !== 'response') continue
    out.requests++
    out.slowestHandlerMS = Math.max(out.slowestHandlerMS ?? 0, line.handlerMS)
    if (line.status === 200 && out.firstPageMS === null) {
      out.firstPageMS = line.elapsedMS
      out.firstPageHandlerMS = line.handlerMS
    }
  }
  return out
}

const results = []
for (let round = 1; round <= rounds; round++) {
  for (const { name, port } of sites) {
    if (freshPort !== null) freshCopy(name)
    const linkedAt = stamp()
    const started = Date.now()
    execFileSync('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', device, '--terminate-existing',
      '--payload-url', `repogo://browser?url=http://localhost:${port}/`, 'app.repogo', ...(appArgs.length ? ['--', ...appArgs] : [])], { stdio: 'ignore' })
    const result = { version, label, round, name, port, linkedAt, launch: null, checkpoints: [] }
    for (const at of checkpoints) {
      await sleep(Math.max(0, started + at * 1000 - Date.now()))
      result.launch ??= (await query(`SELECT launch_id FROM logs WHERE timestamp >= '${linkedAt}' AND message LIKE 'Starting % for port ${port}%' AND launch_id IS NOT NULL ORDER BY id LIMIT 1`))[0]?.launch_id ?? null
      const now = result.launch ? await state(result.launch, port) : { notStarted: true }
      result.checkpoints.push({ at, ...now })
      console.error(`  ${name} @${at}s: ${now.notStarted ? 'no start logged' : `server ${now.serverStartedS ?? '–'} s, page ${now.firstPageMS ?? '–'} ms, ${now.requests} requests${now.ended ? ', web process ended' : ''}`}`)
      // A site the runtime hasn't started yet (or never will: one RepoGo's bundler serves) waits for the next check.
      if ((!now.notStarted && now.firstPageMS !== null) || now.ended) break
    }
    const last = result.checkpoints.at(-1)
    result.outcome = last.notStarted ? 'not started' : last.firstPageMS !== null ? 'page' : last.ended ? 'ended' : `not done by ${last.at} s`
    result.final = last
    results.push(result)
    console.log(JSON.stringify(result))
  }
}
const folder = join(resolve(import.meta.dirname, '..'), 'benchmarks')
// The latest saved run of another version on this device, to compare with.
const previous = readdirSync(folder).filter((name) => /_repogo-.*\.json$/.test(name)).sort().reverse()
  .map((name) => ({ name, ...JSON.parse(readFileSync(join(folder, name), 'utf8')) }))
  .find((run) => run.device === device && (run.version ?? run.label) !== version && !String(run.version ?? run.label).startsWith(`${version}-`))
const file = join(folder, `${stamp().replace('T', '_').replaceAll(':', '-').replace('Z', '')}_repogo-${version}.json`)
writeFileSync(file, JSON.stringify({ device, version, label, checkpoints, ...(freshPort !== null && { fresh: freshPort }), ...(clearCaches && { clearCaches }), ...(appArgs.length && { appArgs }), results }, null, 2) + '\n')
console.error(`Saved ${file}`)

const describe = (result) => {
  if (!result) return '–'
  const final = result.final
  if (result.outcome !== 'page') return `${result.outcome}${final.serverStartedS ? ` (server ${final.serverStartedS} s)` : ''}`
  return `server ${final.serverStartedS ?? '–'} s, page ${(final.firstPageMS / 1000).toFixed(2)} s`
}
const earlier = previous?.results ?? []
console.error(previous ? `\nAgainst ${previous.version ?? previous.label} (${previous.name}):` : '\nNo earlier run of another version on this device to compare with.')
for (const { name } of sites) {
  const now = results.filter((result) => result.name === name)
  const before = earlier.filter((result) => result.name === name)
  console.error(`  ${name}: ${before.length ? before.map(describe).join('; ') : 'not in the earlier run'}  →  ${now.map(describe).join('; ')}`)
}
