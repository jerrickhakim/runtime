// Install a test payload with the separate app when CoreDevice file transfer stalls.
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { spawn, execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { digest, packCase } from './lab.mjs'
const lab = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const folder = fs.realpathSync(process.argv[2])
const device = process.argv[3]
if (!device) throw Error('Usage: embedded.mjs <staged folder> <physical device ID>')
const config = JSON.parse(fs.readFileSync(path.join(folder, 'case.json')))
if (digest(path.join(folder, 'project')) !== config.projectHash || digest(path.join(folder, 'runtime')) !== config.runtimeHash) throw Error('Staged files changed; prepare a fresh case')
const id = config.id + '-' + randomUUID().slice(0,8)
const output = path.join(folder, 'runs', id)
fs.mkdirSync(output, { recursive: true })
const payloadDir = path.join(lab, 'Generated/Payload')
fs.mkdirSync(payloadDir, { recursive: true })
const payload = path.join(payloadDir, 'Payload.labpack')
packCase(folder, payload)
execFileSync('gzip', ['-1', payload])
fs.renameSync(payload + '.gz', payload)
const buildLog = fs.openSync(path.join(output, 'install.log'), 'w')
try { execFileSync('bash', [path.join(lab, 'scripts/install.sh'), device], { stdio: ['ignore', buildLog, buildLog] }) }
finally { fs.closeSync(buildLog) }
console.log('Installed test payload; running ' + id)
const log = fs.createWriteStream(path.join(output, 'console.log'))
const child = spawn('xcrun', ['devicectl', 'device', 'process', 'launch', '--device', device, '--terminate-existing', '--console', 'app.repogo.runtime-lab', '--', '--case', id])
let pending = '', report
await new Promise((resolve, reject) => {
  const timeout = setTimeout(() => { child.kill(); reject(Error('No report within 12 minutes')) }, 720000)
  child.once('close', () => log.end())
  child.stderr.on('data', bytes => log.write(bytes))
  child.stdout.on('data', bytes => {
    log.write(bytes); pending += bytes
    let newline
    while ((newline = pending.indexOf('\n')) >= 0) {
      const line = pending.slice(0,newline); pending = pending.slice(newline+1)
      const index = line.indexOf('LAB_REPORT ')
      if (index < 0) continue
      try {
        report = JSON.parse(line.slice(index+11)); report.deviceID = device; report.platform = 'physical-iphone'
        fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
        clearTimeout(timeout); child.kill(); resolve()
      } catch (error) { clearTimeout(timeout); child.kill(); reject(error) }
    }
  })
  child.on('error', error => { clearTimeout(timeout); reject(error) })
  child.on('exit', code => { clearTimeout(timeout); if (!report) reject(Error('Console ended before report: ' + code)) })
})
console.log(JSON.stringify({status: report.status, error: report.error, phases: report.phases, output}, null, 2))
try { execFileSync('xcrun', ['devicectl', 'device', 'copy', 'from', '--device', device, '--domain-type', 'appDataContainer', '--domain-identifier', 'app.repogo.runtime-lab', '--source', `Documents/${id}/results`, '--destination', path.join(output, 'artifacts'), '--timeout', '10'], {stdio:'ignore'}) }
catch { console.log('Screenshots remain in Runtime Lab; file transfer unavailable.') }
if (report.status !== 'passed') process.exitCode = 1
