// Builds the Node runtime into Sources/WebRuntime/Runtime, the files an app ships through the WebRuntime package,
// and the bundler into packages/bundler/dist, which only the demo serves. With --check, fails when the build
// differs from what's committed, so a runtime change can't be tagged without its shipped files.
import { execFileSync } from 'node:child_process'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const run = (command, args, cwd) => execFileSync(command, args, { cwd: path.join(root, cwd), stdio: 'inherit' })

run('node', ['scripts/app-runtime.mjs'], 'packages/node')
run('bun', ['run', 'bundle'], 'packages/bundler')

// The licenses travel with each shipped runtime: the runtime's own and the third-party notices.
import fs from 'node:fs'
for (const dir of ['Sources/WebRuntime/Runtime', 'packages/bundler/dist']) {
  for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md']) fs.copyFileSync(path.join(root, file), path.join(root, dir, file))
}

if (process.argv.includes('--check')) {
  const changed = execFileSync('git', ['status', '--porcelain', '--', 'Sources/WebRuntime/Runtime', 'packages/bundler/dist'], { cwd: root }).toString()
  if (changed) {
    console.error(`The shipped runtime is out of date; run \`bun run ship\` and commit:\n${changed}`)
    process.exit(1)
  }
  console.log('The shipped runtime matches the sources.')
}
