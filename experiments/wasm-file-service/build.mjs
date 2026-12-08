// node build.mjs: nightly-2026-07-29 (rust-toolchain.toml), core rebuilt with atomics so the module can import a
// shared memory. Output: dist/store.wasm, and its sha256.
import { execFileSync } from 'node:child_process'
import { mkdirSync, copyFileSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const cwd = import.meta.dirname
const flags = ['-Ctarget-feature=+atomics,+bulk-memory,+mutable-globals', '-Clink-arg=--import-memory', '-Clink-arg=--shared-memory',
  '-Clink-arg=--max-memory=1073741824', '-Clink-arg=--initial-memory=8388608', '-Clink-arg=-zstack-size=65536', '-Clink-arg=--export=__heap_base']
execFileSync('cargo', ['build', '--release', '--target', 'wasm32-unknown-unknown', '-Zbuild-std=core,panic_abort'],
  { cwd, stdio: 'inherit', env: { ...process.env, RUSTFLAGS: flags.join(' '), CARGO_TARGET_DIR: `${cwd}/target` } })
mkdirSync(`${cwd}/dist`, { recursive: true })
copyFileSync(`${cwd}/target/wasm32-unknown-unknown/release/wasm_file_service.wasm`, `${cwd}/dist/store.wasm`)
const bytes = readFileSync(`${cwd}/dist/store.wasm`)
console.log('dist/store.wasm', bytes.length, 'bytes, sha256', createHash('sha256').update(bytes).digest('hex'))
