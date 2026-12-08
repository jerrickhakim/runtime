// Writes the runtime an app ships to Sources/WebRuntime/Runtime/node (`bun run ship`): the bundled runtime, the
// pages and scripts in app/, and `version`, a hash of them, that the routes put in their URLs (RuntimeFolders).
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const root = path.join(here, '..')
const out = path.join(root, '../../Sources/WebRuntime/Runtime/node')

execFileSync('bun', ['scripts/bundle.mjs'], { cwd: root, stdio: 'inherit' })
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(out, { recursive: true })
const files = { 'runtime.js': 'dist/runtime.js', 'host.html': 'app/host.html', 'host.js': 'app/host.js', 'worker.js': 'app/worker.js',
  // The page @repogo/runtime frames on a session's origin, its script, and the Service Worker that serves the origin.
  'session.html': 'app/session.html', 'session.js': 'app/session.js', 'sw.js': 'app/sw.js', 'swc-pool.js': 'app/swc-pool.js', 'thread.js': 'app/thread.js', 'files-worker.js': 'app/files-worker.js', 'swc-worker.js': 'app/swc-worker.js', 'lifecycle.js': 'app/lifecycle.js',
  // A terminal's worker: its shell, just-bash, and the line editor (src/terminal/).
  'terminal.js': 'dist/terminal.js',
  // Whether a project bundles with Rolldown, which the page and the session's worker both ask.
  'rolldown.js': 'app/rolldown.js',
  // The OPFS store for installed packages' answers, and its file worker.
  'store.js': 'app/store.js', 'store-worker.js': 'app/store-worker.js', 'store-file.js': 'app/store-file.js',
  // A child process run ahead on a thread of its own (worker.js childrenAhead).
  'process.js': 'app/process.js',
  // The Rust modules (scripts/wasm.mjs builds them) that src/wasm.js loads from beside runtime.js: zlib's one-shot
  // calls (zlib-rs/), createHash('sha256') (sha256-rs/) and Buffer validation (buffer-rs/).
  'zlib-rs.wasm': 'app/zlib-rs.wasm', 'sha256.wasm': 'app/sha256.wasm', 'buffer.wasm': 'app/buffer.wasm',
  // The page a site shows while its packages install, Next starts or a page compiles, with the app's icon.
  'loader.html': 'app/loader.html',
  'icon.svg': 'app/icon.svg',
  'icon-dark.svg': 'app/icon-dark.svg' }
const hash = createHash('sha256')
for (const [name, source] of Object.entries(files)) {
  const bytes = fs.readFileSync(path.join(root, source))
  fs.writeFileSync(path.join(out, name), bytes)
  hash.update(bytes)
}
fs.writeFileSync(path.join(out, 'version'), hash.digest('hex').slice(0, 12) + '\n')
console.log(`Runtime/node written (${Object.keys(files).join(', ')})`)
