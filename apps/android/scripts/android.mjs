// Runtime Lab on Android: apps/lab's runner for an emulator or a phone over adb (USB or Wi-Fi).
//
//   node apps/android/scripts/android.mjs install [--serial <adb serial>]
//   node apps/android/scripts/android.mjs run <staged case> [--serial <adb serial>] [--chrome]
//
// A case is what `apps/lab/scripts/lab.mjs stage` writes (the same folder the iPhone Lab runs). `run` packs it as
// lab.mjs does, copies it into the app's external files folder (adb push), launches the app on
// it, waits for results/report.json and copies the results back into the case's runs/<run>/ folder.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { packCase, digest } from '../../lab/scripts/lab.mjs'

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = 'app.repogo.runtimelab'
const sdk = process.env.ANDROID_HOME ?? path.join(os.homedir(), 'Library/Android/sdk')
const adbPath = fs.existsSync(path.join(sdk, 'platform-tools/adb')) ? path.join(sdk, 'platform-tools/adb') : 'adb'

function option(args, flag) {
  const index = args.indexOf(flag)
  return index < 0 ? undefined : args[index + 1]
}
function adb(serial, args, options = {}) {
  return execFileSync(adbPath, [...(serial ? ['-s', serial] : []), ...args], { maxBuffer: 1 << 30, ...options })
}

function install(args) {
  const serial = option(args, '--serial')
  const studio = '/Applications/Android Studio.app/Contents/jbr/Contents/Home'
  const env = { ...process.env, ...(process.env.JAVA_HOME || !fs.existsSync(studio) ? {} : { JAVA_HOME: studio }), ANDROID_HOME: sdk }
  execFileSync(path.join(here, 'gradlew'), ['-p', here, ':app:assembleRelease', '--console=plain'], { stdio: 'inherit', env })
  const apk = path.join(here, 'app/build/outputs/apk/release/app-release.apk')
  adb(serial, ['install', '-r', apk], { stdio: 'inherit' })
}

async function run(args) {
  const folder = fs.realpathSync(args[0])
  const serial = option(args, '--serial')
  const config = JSON.parse(fs.readFileSync(path.join(folder, 'case.json'), 'utf8'))
  if (digest(path.join(folder, 'project')) !== config.projectHash || digest(path.join(folder, 'runtime')) !== config.runtimeHash) {
    throw Error('Staged files changed; stage a fresh case before measuring')
  }
  const runID = `${config.id}-${randomUUID().slice(0, 8)}`
  const result = path.join(folder, 'runs', runID)
  fs.mkdirSync(result, { recursive: true })
  const packed = path.join(result, 'case.labpack')
  packCase(folder, packed)
  execFileSync('gzip', ['-1', packed])
  const size = fs.statSync(packed + '.gz').size
  console.log(`Transferring ${(size / (1 << 20)).toFixed(1)} MiB to ${runID}`)
  const exchange = `/sdcard/Android/data/${pkg}/files`
  const begin = Date.now()
  try {
    adb(serial, ['shell', 'mkdir', '-p', exchange])
    adb(serial, ['push', packed + '.gz', `${exchange}/${runID}.labpack.gz`], { stdio: 'inherit' })
  } finally {
    fs.rmSync(packed + '.gz', { force: true })
  }
  // The app's code compiled ahead of time, as an installed app's is once the phone has optimized it.
  try { adb(serial, ['shell', 'cmd', 'package', 'compile', '-m', 'speed', '-f', pkg]) } catch {}
  console.log(`Copied in ${((Date.now() - begin) / 1000).toFixed(1)} s`)
  adb(serial, ['shell', 'am', 'force-stop', pkg])
  adb(serial, ['logcat', '-c'])
  // --chrome: the run in Chrome's tab (cross-origin isolated) instead of the app's WebView.
  const engine = args.includes('--chrome') ? ['--es', 'engine', 'chrome'] : []
  adb(serial, ['shell', 'am', 'start', '-n', `${pkg}/.LabActivity`, '--es', 'case', runID, ...engine], { stdio: 'inherit' })
  const deadline = Date.now() + 1260000
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 3000))
    let text
    try { text = adb(serial, ['exec-out', 'cat', `${exchange}/${runID}/results/report.json`], { stdio: ['ignore', 'pipe', 'ignore'] }).toString() } catch { continue }
    if (!text.trim().startsWith('{')) continue
    const report = JSON.parse(text)
    report.serial = serial ?? null
    fs.writeFileSync(path.join(result, 'report.json'), JSON.stringify(report, null, 2))
    // The results' screenshots, then the screen as it is, and the app's log.
    const artifacts = path.join(result, 'artifacts')
    fs.mkdirSync(artifacts, { recursive: true })
    const names = adb(serial, ['exec-out', 'ls', `${exchange}/${runID}/results`]).toString().split(/\s+/).filter(Boolean)
    for (const name of names) {
      fs.writeFileSync(path.join(artifacts, name), adb(serial, ['exec-out', 'cat', `${exchange}/${runID}/results/${name}`]))
    }
    fs.writeFileSync(path.join(artifacts, 'screen.png'), adb(serial, ['exec-out', 'screencap', '-p']))
    fs.writeFileSync(path.join(artifacts, 'logcat.txt'), adb(serial, ['logcat', '-d', '-s', 'RuntimeLab:*', 'chromium:*', 'AndroidRuntime:*']))
    console.log(JSON.stringify({ status: report.status, error: report.error, result }, null, 2))
    // The server's side of NodeFS's routes, per op, beside the runtime's own count of its blocking reads.
    const stats = Object.entries(report.serverStats ?? {}).sort((a, b) => b[1].handleMS + b[1].writeMS - a[1].handleMS - a[1].writeMS)
    for (const [op, row] of stats) console.log(`server ${op}: ${row.count} requests, handle ${Math.round(row.handleMS)} ms, write ${Math.round(row.writeMS)} ms, ${(row.bytes / (1 << 20)).toFixed(1)} MiB, slowest ${Math.round(row.maxHandleMS)} ms`)
    const transport = (report.events ?? []).filter((e) => String(e.text ?? '').includes('"fs-transport"')).at(-1)
    if (transport) console.log(`runtime ${String(transport.text).slice(String(transport.text).indexOf('{'))}`)
    for (const phase of report.phases ?? []) console.log(`${phase.phase}: ${phase.status} load ${Math.round(phase.loadMS)} ms, checks ${Math.round(phase.checksMS)} ms`)
    if (report.status !== 'passed') process.exitCode = 1
    return
  }
  fs.writeFileSync(path.join(result, 'report.json'), JSON.stringify({ status: 'failed', error: 'No report before deadline', serial }))
  throw Error(`The device did not report: ${result}`)
}

const [command, ...args] = process.argv.slice(2)
const commands = { install, run }
if (!commands[command]) {
  console.log('install [--serial <adb serial>]\nrun <staged case> [--serial <adb serial>] [--chrome]')
} else {
  Promise.resolve(commands[command](args)).catch((error) => { console.error(error.message); process.exitCode = 1 })
}
