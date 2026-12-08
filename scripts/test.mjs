// `bun run test [suite…]`: every suite, or the ones named, run to the end with a summary. `bun run check`
// (`--check`) adds what a commit needs on top: the browser suites, the notices, and the shipped runtimes up to
// date. The demo's Playwright tests are their own command (`bun run test:demo`): they take minutes.
import { runSteps } from './steps.mjs'

const suites = [
  { name: 'swift', run: 'swift test' },
  { name: 'node', cwd: 'packages/node', run: 'bun run unit' },
  { name: 'bundler', cwd: 'packages/bundler', run: 'node test/unit.mjs' },
  { name: 'sdk', cwd: 'packages/runtime', run: 'bun run check && bun test' },
  { name: 'git', cwd: 'packages/git', run: 'bun run check' },
  { name: 'micro', run: 'node --test benchmarks/micro/timing.test.mjs' },
]
const checks = [
  // The browser suites: Chromium and WebKit for the bundler, the system's WKWebView for the runtime's fs. They
  // open windows, so they run from a logged-in session.
  { name: 'node-browser', cwd: 'packages/node', run: 'node test/e2e.mjs' },
  { name: 'bundler-browser', cwd: 'packages/bundler', run: 'node test/e2e.mjs && BROWSER=webkit node test/e2e.mjs' },
  { name: 'notices', run: 'node scripts/notices.mjs --check' },
  { name: 'shipped', run: 'node scripts/ship.mjs --check' },
]

const args = process.argv.slice(2)
const all = args.includes('--check') ? [...suites, ...checks] : suites
const names = args.filter((arg) => !arg.startsWith('--'))
const unknown = names.filter((name) => ![...suites, ...checks].some((suite) => suite.name === name))
if (unknown.length) {
  console.error(`No suite named ${unknown.join(', ')}. Suites: ${suites.map((s) => s.name).join(', ')}; checks: ${checks.map((s) => s.name).join(', ')}`)
  process.exit(1)
}
const chosen = names.length ? [...suites, ...checks].filter((suite) => names.includes(suite.name)) : all
process.exit(runSteps(chosen, { keepGoing: true }) ? 0 : 1)
