// Copies the demo's examples, the ones its home page lists, to RepoGo on an iPhone or iPad: each lands as
// `<name>-example` in the app's projects folder (Documents/RepoGo), a project under "This iPhone".
//
//   bun run ios-examples                       every example on the home page
//   bun run ios-examples hono express          only these
//   bun run ios-examples --device "14 Pro"     on this phone: its id, name or model, or part of one
//
// Without --device (or IOS_DEVICECTL_ID) it uses the one physical iPhone devicectl can reach; an iPad only by --device. node_modules and
// build output are left out: the phone installs packages when a site first opens. An example already on the
// phone is copied over. RepoGo must be installed on the phone.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const examplesFolder = path.join(root, 'apps/demo/examples')
const bundleId = 'app.repogo'
// The home page's rule (apps/demo/lib/examples.ts, listExamples): a folder with this name and a package.json.
const namePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const skipped = new Set(['node_modules', '.next', '.nuxt', '.output', '.svelte-kit', '.tanstack', '.vscode', 'dist'])

const args = process.argv.slice(2)
let wanted = process.env.IOS_DEVICECTL_ID
const names = []
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--device') wanted = args[++i]
  else names.push(args[i])
}

const examples = fs.readdirSync(examplesFolder, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && namePattern.test(entry.name)
    && fs.existsSync(path.join(examplesFolder, entry.name, 'package.json')))
  .map((entry) => entry.name).sort()
for (const name of names) {
  if (!examples.includes(name)) fail(`No example named ${name}; there are: ${examples.join(', ')}`)
}

const device = findDevice(wanted)
console.log(`Copying to ${device.name} (${device.model}, ${device.id})`)

const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-examples-'))
try {
  for (const name of names.length ? names : examples) {
    const source = path.join(staging, `${name}-example`)
    fs.cpSync(path.join(examplesFolder, name), source, { recursive: true,
      filter: (file) => !skipped.has(path.basename(file)) })
    execFileSync('xcrun', ['devicectl', 'device', 'copy', 'to', '--device', device.id,
      '--domain-type', 'appDataContainer', '--domain-identifier', bundleId,
      '--source', source, '--destination', `Documents/RepoGo/${name}-example`], { stdio: ['ignore', 'ignore', 'inherit'] })
    console.log(`Copied ${name}-example`)
  }
} finally {
  fs.rmSync(staging, { recursive: true, force: true })
}

/** The physical iPhone or iPad `wanted` names (id, name or model, or part of one), or the only iPhone devicectl can reach. */
function findDevice(wanted) {
  const list = path.join(os.tmpdir(), `ios-examples-devices-${process.pid}.json`)
  execFileSync('xcrun', ['devicectl', 'list', 'devices', '--json-output', list], { stdio: 'ignore' })
  const devices = JSON.parse(fs.readFileSync(list, 'utf8')).result.devices
    .filter((d) => d.hardwareProperties?.reality === 'physical' && ['iPhone', 'iPad'].includes(d.hardwareProperties?.deviceType))
    .map((d) => ({ id: d.identifier, udid: d.hardwareProperties.udid, name: d.deviceProperties?.name, type: d.hardwareProperties.deviceType,
      model: d.hardwareProperties.marketingName, reachable: d.connectionProperties?.tunnelState !== 'unavailable' }))
  fs.rmSync(list, { force: true })
  const describe = (ds) => ds.map((d) => `  ${d.name} (${d.model}, ${d.id})${d.reachable ? '' : ', unavailable'}`).join('\n')
  if (wanted) {
    const needle = wanted.toLowerCase()
    const matches = devices.filter((d) => [d.id, d.udid, d.name, d.model].some((v) => v?.toLowerCase().includes(needle)))
    if (matches.length !== 1) fail(`${matches.length ? 'More than one' : 'No'} device matches "${wanted}":\n${describe(matches.length ? matches : devices)}`)
    if (!matches[0].reachable) fail(`${matches[0].name} (${matches[0].model}) is unavailable: connect it, unlocked`)
    return matches[0]
  }
  const reachable = devices.filter((d) => d.reachable && d.type === 'iPhone')
  if (reachable.length === 1) return reachable[0]
  fail(`${reachable.length ? 'More than one iPhone is' : 'No iPhone is'} reachable; pick one with --device:\n${describe(devices)}`)
}

function fail(message) {
  console.error(message)
  process.exit(1)
}
