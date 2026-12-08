// Clones the source the runtime is built against into .repos (ignored by git and deploys), or moves an existing
// clone to the pinned version. Node is pinned to the version the runtime reports (NODE_VERSION in
// packages/node/src/process.js): its lib/ (the JavaScript the runtime vendors), src/ and typings/ (the internal
// bindings under it) and test/ (its own tests, to measure the runtime against). Shallow and sparse: no history,
// no deps/ or doc/.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const process_ = fs.readFileSync(path.join(root, 'packages/node/src/process.js'), 'utf8')
const version = /const NODE_VERSION = '([\d.]+)'/.exec(process_)?.[1]
if (!version) throw new Error("NODE_VERSION isn't in packages/node/src/process.js")

const repos = [{ name: 'node', url: 'https://github.com/nodejs/node.git', tag: `v${version}`, folders: ['lib', 'src', 'typings', 'test'] }]

const git = (args, cwd) => execFileSync('git', ['-c', 'advice.detachedHead=false', ...args], { cwd, stdio: 'inherit' })
fs.mkdirSync(path.join(root, '.repos'), { recursive: true })
for (const { name, url, tag, folders } of repos) {
  const dir = path.join(root, '.repos', name)
  if (!fs.existsSync(path.join(dir, '.git'))) {
    git(['clone', '--depth', '1', '--branch', tag, '--filter=blob:none', '--sparse', url, dir], root)
  } else {
    git(['fetch', '--depth', '1', 'origin', 'tag', tag], dir)
    git(['checkout', '--quiet', tag], dir)
  }
  git(['sparse-checkout', 'set', ...folders], dir)
  console.log(`.repos/${name} at ${tag} (${folders.join(', ')})`)
}
