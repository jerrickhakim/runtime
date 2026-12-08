// Builds the runtime's Rust modules to WebAssembly into app/, which ships beside runtime.js (app-runtime.mjs):
// zlib-rs/ → app/zlib-rs.wasm (zlib's one-shot calls, src/zlib.js), sha256-rs/ → app/sha256.wasm
// (createHash('sha256'), src/crypto.js), buffer-rs/ → app/buffer.wasm (SIMD validation, src/buffer-rust.js).
// Needs Rust's wasm32-unknown-unknown target.
//   node scripts/wasm.mjs        from packages/node
import { execFileSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

// Source paths compiled into panic and location strings are remapped, so no machine's folders end up in the modules.
const cargoHome = process.env.CARGO_HOME ?? join(homedir(), '.cargo')
const remap = [`--remap-path-prefix=${cargoHome}=/cargo`, `--remap-path-prefix=${resolve(import.meta.dirname, '../../..')}=/runtime`]

const modules = { 'zlib-rs': ['runtime_zlib', 'zlib-rs.wasm'], 'sha256-rs': ['runtime_sha256', 'sha256.wasm'], 'buffer-rs': ['runtime_buffer', 'buffer.wasm'] }
for (const [crate, [built, shipped]] of Object.entries(modules)) {
  const folder = join(import.meta.dirname, '..', crate)
  const flags = [...remap, ...(crate === 'buffer-rs' ? ['-C', 'target-feature=+simd128'] : [])]
  execFileSync('cargo', ['build', '--locked', '--release', '--target', 'wasm32-unknown-unknown'], { cwd: folder, stdio: 'inherit',
    env: { ...process.env, RUSTFLAGS: flags.join(' ') } })
  copyFileSync(join(folder, `target/wasm32-unknown-unknown/release/${built}.wasm`), join(import.meta.dirname, '../app', shipped))
  console.log(`app/${shipped} written`)
}
