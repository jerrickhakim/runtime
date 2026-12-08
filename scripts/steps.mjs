// Runs named shell steps from the repo root, each in its own folder, with its output streamed under a header, then a
// summary of what passed, failed or was skipped and how long each took. Used by setup.mjs and test.mjs.
import { spawnSync } from 'node:child_process'
import path from 'node:path'

export const root = path.resolve(import.meta.dirname, '..')
const color = process.stdout.isTTY && !process.env.NO_COLOR
const paint = (code) => (text) => (color ? `\x1b[${code}m${text}\x1b[0m` : text)
const [bold, dim, green, red, yellow] = [paint(1), paint(2), paint(32), paint(31), paint(33)]

// steps: [{ name, cwd, run }]. With `keepGoing`, a failed step doesn't stop the ones after it.
export function runSteps(steps, { keepGoing = false } = {}) {
  const results = []
  for (const step of steps) {
    if (!keepGoing && results.some((result) => !result.ok)) {
      results.push({ ...step, skipped: true })
      continue
    }
    console.log(`\n${bold(`▸ ${step.name}`)} ${dim(`${step.cwd ?? '.'}: ${step.run}`)}`)
    const started = performance.now()
    const { status } = spawnSync(step.run, { cwd: path.join(root, step.cwd ?? '.'), shell: true, stdio: 'inherit' })
    results.push({ ...step, ok: status === 0, seconds: (performance.now() - started) / 1000 })
  }
  console.log(`\n${bold('Summary')}`)
  for (const result of results) {
    const mark = result.skipped ? yellow('–') : result.ok ? green('✓') : red('✗')
    const time = result.skipped ? dim('skipped') : dim(`${result.seconds.toFixed(1)} s`)
    console.log(`  ${mark} ${result.name.padEnd(18)} ${time}`)
  }
  const failed = results.filter((result) => result.ok === false)
  if (failed.length) console.log(`\n${red(`${failed.length} failed:`)} ${failed.map((result) => result.name).join(', ')}`)
  return failed.length === 0
}
