// `bun run setup`: installs every package from its lockfile, builds the SDKs the demo imports, and builds
// nodefs-serve, the Swift NodeFS the demo and the runtime's desktop tests read projects through. Stops at the first
// step that fails. Each package keeps its own node_modules and lockfile, so updating one package's dependencies
// can't move another's (the shipped runtimes bundle theirs).
import { runSteps } from './steps.mjs'

const install = 'bun install --frozen-lockfile'
const steps = [
  { name: 'node runtime', cwd: 'packages/node', run: install },
  { name: 'bundler', cwd: 'packages/bundler', run: install },
  { name: 'sdk', cwd: 'packages/runtime', run: `${install} && bun run build` },
  { name: 'git', cwd: 'packages/git', run: `${install} && bun run build` },
  { name: 'demo', cwd: 'apps/demo', run: install },
  { name: 'demo next-app', cwd: 'apps/demo/examples/next-app', run: install },
  { name: 'nodefs-serve', run: 'swift build -c release --product nodefs-serve' },
]

if (!runSteps(steps)) {
  console.log('\nFix the failed step and run `bun run setup` again; the steps before it are quick to repeat.')
  process.exit(1)
}
console.log('\nReady: `bun run test` for the tests, `bun run demo` for the demo at http://localhost:3000.')
