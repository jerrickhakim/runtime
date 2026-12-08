import { WASI as WasmUtilWASI } from '@tybys/wasm-util'

// node:wasi: @tybys/wasm-util's WASI preview1, the one emnapi and napi-rs use in browsers, over the runtime's fs.
// Its options are Node's (version, args, env, preopens, returnOnExit); the files a preopen gives are the project's,
// read and written as the rest of the runtime does. Rolldown's WebAssembly binding opens the root this way.
export function createWASI({ fs }) {
  // @tybys/wasm-util opens files with Linux's O_ numbers; the runtime's fs takes macOS's, as Node's on a Mac does.
  const files = Object.create(fs)
  files.openSync = (path, flags, mode) => fs.openSync(path, typeof flags === 'number' ? macOpenFlags(flags) : flags, mode)

  class WASI extends WasmUtilWASI {
    constructor(options = {}) {
      const { version: _version, ...rest } = options
      super({ ...rest, fs: files })
    }

    getImportObject() {
      return { wasi_snapshot_preview1: this.wasiImport }
    }
  }
  return { WASI }
}

// Linux's O_ bits as the macOS ones fs.constants names: the access mode (the low two bits) is the same on both;
// O_CREAT, O_EXCL, O_TRUNC and O_APPEND move. Others (O_DIRECTORY, O_NONBLOCK, O_SYNC) open nothing differently here.
export function macOpenFlags(linux) {
  let flags = linux & 0x3
  if (linux & 0x40) flags |= 0x200 // O_CREAT
  if (linux & 0x80) flags |= 0x800 // O_EXCL
  if (linux & 0x200) flags |= 0x400 // O_TRUNC
  if (linux & 0x400) flags |= 0x8 // O_APPEND
  return flags
}
