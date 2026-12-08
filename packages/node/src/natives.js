// Native addons the runtime can't load, and what loads in their place: a request for the key loads the value
// instead. A string is another package, resolved from the same place (a WebAssembly build of the same
// library); a function makes the module itself. The runtime reports Darwin on arm64, so these are the names
// packages ask for there.
//   lightningcss-darwin-arm64       → lightningcss-wasm, the same compiler as WebAssembly, loaded synchronously
//   @tailwindcss/oxide-darwin-arm64 → a Scanner in JavaScript (below). Oxide's WebAssembly build needs threads
//                                     (shared memory, WASI, worker threads), more than a page's worker gives.
//   @rollup/rollup-darwin-arm64     → @rollup/wasm-node's parser, the same Rust parser as WebAssembly
//   @rolldown/binding-darwin-arm64  → fails as a native addon fails to load, so napi-rs's loader goes on to
//                                     @rolldown/binding-wasm32-wasi, Rolldown (Vite 8's bundler) as WebAssembly, and
//                                     records that it loaded that one (Rolldown 1.2.2 and later refuse a WebAssembly
//                                     build handed over as the native one). Its threads are worker_threads Workers
//                                     sharing one memory, and its files come through node:wasi, so it needs a
//                                     cross-origin isolated page and NodeFS.
//   @oxc-parser/binding-darwin-arm64,  → the same, for their wasm32-wasi builds, napi-rs WebAssembly as Rolldown's
//   @oxc-transform/…, @oxc-minify/…      is: Nuxt loads all three as it starts
//   @astrojs/compiler-binding-darwin-arm64, → the same: Astro 7's compiler (compiler-rs) and its Markdown (satteri)
//   @bruits/satteri-darwin-arm64
//   esbuild                         → esbuild-wasm's browser build, in this thread: the package starts its native
//                                     binary as a child process, and esbuild-wasm's Node build a node process or
//                                     worker threads, none of which the runtime has. It starts itself on first use;
//                                     its synchronous calls (transformSync, buildSync) fail, saying so. Its Go code
//                                     reads files through the runtime's fs (goFS below), and a build that writes
//                                     (esbuild's default, which Vite's dependency optimizer relies on) has its output
//                                     written through it here.
//   @napi-rs/simple-git-darwin-arm64 → a Repository whose every way in (discover, open, init, clone) fails, saying
//                                     the runtime can't read git repositories: Nextra imports it for pages' last
//                                     edit times and goes on without them when that fails.
//   @next/swc-darwin-arm64          → fails as a native addon fails to load, installed or not, so Next goes to
//                                     its WebAssembly build. Missing, Next would try to download it from npm.
//   next/dist/compiled/jest-worker  → itself, except that Next dev's static-paths worker runs in this runtime
//                                     (staticPathsWorker below). Not a native addon: a child process here shares the
//                                     page's globals, unlike Node's.
import { counted } from './page-work.js'

// The WebAssembly builds above that a lockfile lists as packages for one CPU (wasm32): the installers keep these,
// where they skip every other package for one OS or CPU.
export const WASM_BUILDS = ['@rolldown/binding-wasm32-wasi', '@oxc-parser/binding-wasm32-wasi',
  '@oxc-transform/binding-wasm32-wasi', '@oxc-minify/binding-wasm32-wasi', '@astrojs/compiler-binding-wasm32-wasi',
  '@bruits/satteri-wasm32-wasi']

export function createSubstitutes({ fs, realThreads = true }) {
  return {
    // sharp's WebAssembly build (Emscripten) blocks its thread until the thread it asks for has started, so where a
    // Worker runs on this thread (sameThreadWorkers: Next's runtime, handed-over files) it would wait for good. It
    // fails to load instead, as with no build at all: @vercel/og (Next's ImageResponse) then draws without it.
    ...(realThreads ? {} : { '@img/sharp-wasm32/sharp.node': () => notLoadable('@img/sharp-wasm32', null, 'needs real threads, which this session has none of') }),
    'next/dist/compiled/jest-worker': ({ require }) => {
      const jestWorker = require('next/dist/compiled/jest-worker/index.js')
      return { ...jestWorker, Worker: staticPathsWorker(jestWorker.Worker, require) }
    },
    'lightningcss-darwin-arm64': 'lightningcss-wasm',
    '@rollup/rollup-darwin-arm64': '@rollup/wasm-node/dist/native.js',
    ...Object.fromEntries(WASM_BUILDS.map((build) => {
      const native = build.replace('wasm32-wasi', 'darwin-arm64')
      return [native, () => notLoadable(native, build)]
    })),
    esbuild: ({ require, resolve }) => esbuildInThisThread(require, resolve, fs),
    '@tailwindcss/oxide-darwin-arm64': () => ({ Scanner: scannerFor(fs) }),
    '@napi-rs/simple-git-darwin-arm64': () => ({ Repository: noGitRepository() }),
    '@next/swc-darwin-arm64': () => notLoadable('@next/swc-darwin-arm64'),
  }
}

// What loading a native addon does here: fail, so a package's loader goes on to its WebAssembly build.
function notLoadable(name, instead, why = "native addons can't load in the iPhone runtime") {
  const error = new Error(`${name}: ${why}${instead ? `; ${instead} loads in its place` : ''}`)
  error.code = 'ERR_DLOPEN_FAILED'
  throw error
}

function noGitRepository() {
  const refuse = () => {
    throw new Error("@napi-rs/simple-git: the runtime can't read git repositories (a native addon)")
  }
  return class Repository {
    static discover = refuse
    static open = refuse
    static init = refuse
    static clone = refuse
    static cloneWithOptions = refuse
    constructor() {
      refuse()
    }
  }
}

// The engine's fetch, as it was before any code replaced the global one.
const ENGINE_FETCH = globalThis.fetch

function esbuildInThisThread(require, resolve, fs) {
  let esbuild
  try {
    esbuild = require('esbuild-wasm/lib/browser.js')
  } catch {
    throw new Error("esbuild needs esbuild-wasm, at esbuild's version, in this runtime: its native binary can't run here")
  }
  let started = null
  const start = () => (started ??= (() => {
    // Go's file system is globalThis.fs, read through as Go starts: without one, it has none. Astro's compiler, Go
    // too, defines one first that can't be replaced (Node's fs, this runtime's, as its wasm_exec does under Node), and
    // esbuild's Go then reads that one, as it would under Node (astro-landing-page).
    Reflect.defineProperty(globalThis, 'fs', { value: goFS(fs), configurable: true, writable: true })
    const bytes = fs.readFileSync(resolve('esbuild-wasm/esbuild.wasm'))
    // Older esbuild takes the WebAssembly by URL only, and refuses wasmModule, the oldest `worker` too
    // (svelte-starter-kit's): each is tried in turn, as an option is refused before anything starts.
    const ways = [{ wasmModule: new WebAssembly.Module(bytes), worker: false },
      { wasmURL: URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' })), worker: false },
      { wasmURL: URL.createObjectURL(new Blob([bytes], { type: 'application/wasm' })) }]
    // A wasmURL is fetched with the global fetch, which an old SvelteKit replaces with node-fetch, which can't read a
    // blob: URL: the engine's own fetch is the global while esbuild starts.
    const attempt = (at) => {
      const given = globalThis.fetch
      if (ways[at].wasmURL) globalThis.fetch = ENGINE_FETCH
      return Promise.resolve().then(() => esbuild.initialize(ways[at])).finally(() => {
        if (globalThis.fetch === ENGINE_FETCH) globalThis.fetch = given
      }).catch((error) => {
        if (at + 1 < ways.length && /Invalid option/.test(error?.message)) return attempt(at + 1)
        throw error
      })
    }
    return attempt(0)
  })())
  // Each call counted until it answers (page-work.js), as Node's esbuild holds the process while a request is out.
  const later = (name) => (...args) => counted((async () => {
    await start()
    return esbuild[name](...args)
  })())
  const synchronous = (name) => () => {
    throw new Error(`esbuild.${name} can't run in this runtime, where esbuild is WebAssembly in this thread: use ${name.replace(/Sync$/, '')}`)
  }
  // esbuild writes a build's files unless told `write: false`; here it can't, so it's asked for them and they're
  // written to the runtime's fs, the result left without them as esbuild leaves it.
  const writes = (options) => options?.write !== false && Boolean(options?.outdir || options?.outfile)
  const asked = (options) => (writes(options) ? { ...options, write: false } : options)
  const written = (options, result) => {
    if (!writes(options) || !result?.outputFiles) return result
    for (const file of result.outputFiles) {
      fs.mkdirSync(file.path.slice(0, file.path.lastIndexOf('/')) || '/', { recursive: true })
      fs.writeFileSync(file.path, file.contents)
    }
    delete result.outputFiles
    return result
  }
  const api = { ...esbuild, initialize: start, stop: async () => {} }
  for (const name of ['transform', 'formatMessages', 'analyzeMetafile']) api[name] = later(name)
  api.build = (options) => counted((async () => {
    await start()
    return written(options, await esbuild.build(asked(options)))
  })())
  // esbuild's browser build has no watch mode ("Cannot use the "watch" API in this environment"), which Contentlayer
  // starts to compile its config, waiting on its plugin's onEnd. Here watch() builds as watch mode does at first (the
  // plugins' onEnd hears the result, errors included), then watches the files that build read, through the runtime's
  // fs.watch, and builds again when one changes. Each build's metafile (asked for here) names the files it read.
  api.context = async (options) => {
    await counted(start())
    const context = await counted(esbuild.context({ ...asked(options), metafile: true }))
    const rebuild = async () => {
      const result = written(options, await counted(context.rebuild()))
      if (!options?.metafile) delete result?.metafile
      return result
    }
    let watchers = null
    const watch = async () => {
      if (watchers) return
      watchers = new Map() // file → its fs.watch watcher
      let timer = null
      const build = async () => {
        if (!watchers) return
        let result = null
        try {
          result = written(options, await counted(context.rebuild()))
        } catch (error) {
          result = { metafile: error?.metafile } // The plugins' onEnd has had the errors.
        }
        const base = options?.absWorkingDir ?? '/'
        for (const input of Object.keys(result?.metafile?.inputs ?? {})) {
          if (/^[\w-]+:/.test(input)) continue // a plugin's namespace, not a file
          const file = input.startsWith('/') ? input : `${base.replace(/\/$/, '')}/${input}`
          if (!watchers || watchers.has(file) || file.includes('/node_modules/')) continue
          try {
            watchers.set(file, fs.watch(file, () => {
              clearTimeout(timer)
              timer = setTimeout(build, 50)
            }))
          } catch {}
        }
      }
      build()
    }
    const dispose = async () => {
      for (const watcher of watchers?.values() ?? []) watcher.close()
      watchers = null
      return context.dispose()
    }
    return { ...context, rebuild, watch, dispose }
  }
  for (const name of ['buildSync', 'transformSync', 'formatMessagesSync', 'analyzeMetafileSync']) api[name] = synchronous(name)
  return { ...api, default: api }
}

// The file system Go's syscall/js expects of globalThis.fs (Node's callback API, file descriptors), over the
// runtime's fs, for reading: esbuild reads sources and lists folders, and writes nothing (Vite passes write: false).
// esbuild's browser build takes descriptors 0, 1 and 2 for its service, setting `read` and `writeSync` to its own;
// those are kept for them, and files' reads and writes go here.
export function goFS(fs) {
  const files = new Map() // fd → { path, bytes?, position, folder }
  let nextFD = 100
  let serviceRead = null
  let serviceWrite = null
  // Node answers an fs callback later, never inside the call, and Go's syscall/js relies on it: a callback run while
  // Go is still in its Value.Call re-enters Go there, and a goroutine stack that grows or moves meanwhile is left
  // corrupt ("traceback did not unwind completely", esbuild crashing on the iPhone). The work runs now; its answer
  // goes after Go's call has returned.
  const later = (callback, ...answer) => queueMicrotask(() => callback(...answer))
  const call = (callback, work) => {
    let result
    try {
      result = work()
    } catch (error) {
      return later(callback, error)
    }
    later(callback, null, result)
  }
  const refused = (callback) => later(callback, Object.assign(new Error('The runtime gives esbuild files to read, not write'), { code: 'EROFS' }))
  const stats = (stat) => ({ dev: 0, ino: 0, mode: stat.mode, nlink: 1, uid: 0, gid: 0, rdev: 0, size: stat.size, blksize: 4096,
    blocks: Math.ceil(stat.size / 512), atimeMs: stat.mtimeMs, mtimeMs: stat.mtimeMs, ctimeMs: stat.mtimeMs,
    isDirectory: () => stat.isDirectory(), isFile: () => stat.isFile(), isSymbolicLink: () => stat.isSymbolicLink() })
  const constants = { O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 0x200, O_TRUNC: 0x400, O_APPEND: 0x8, O_EXCL: 0x800, O_DIRECTORY: 0x100000 }
  const api = {
    constants,
    open(path, flags, mode, callback) {
      if (flags & (constants.O_WRONLY | constants.O_RDWR | constants.O_CREAT | constants.O_TRUNC | constants.O_APPEND)) return refused(callback)
      call(callback, () => {
        const folder = fs.statSync(path).isDirectory()
        const fd = nextFD++
        files.set(fd, { path, folder, position: 0, bytes: folder ? null : fs.readFileSync(path) })
        return fd
      })
    },
    fstat(fd, callback) {
      call(callback, () => stats(fs.statSync(open(fd).path)))
    },
    close(fd, callback) {
      files.delete(fd)
      later(callback, null)
    },
    stat(path, callback) {
      call(callback, () => stats(fs.statSync(path)))
    },
    lstat(path, callback) {
      call(callback, () => stats(fs.lstatSync(path)))
    },
    readdir(path, callback) {
      call(callback, () => fs.readdirSync(path))
    },
    readlink(path, callback) {
      call(callback, () => fs.readlinkSync(path))
    },
    fsync: (fd, callback) => later(callback, null),
    write(fd, buffer, offset, length, position, callback) {
      if (fd > 2) return refused(callback)
      call(callback, () => api.writeSync(fd, buffer.subarray(offset, offset + length)))
    },
  }
  for (const name of ['chmod', 'chown', 'fchmod', 'fchown', 'ftruncate', 'lchown', 'link', 'mkdir', 'rename', 'rmdir', 'symlink',
    'truncate', 'unlink', 'utimes']) {
    api[name] = (...args) => refused(args.at(-1))
  }
  function open(fd) {
    const file = files.get(fd)
    if (!file) throw Object.assign(new Error(`bad file descriptor ${fd}`), { code: 'EBADF' })
    return file
  }
  function readFile(fd, buffer, offset, length, position, callback) {
    call(callback, () => {
      const file = open(fd)
      if (file.folder) throw Object.assign(new Error('is a directory'), { code: 'EISDIR' })
      const at = position ?? file.position
      const chunk = file.bytes.subarray(at, at + length)
      buffer.set(chunk, offset)
      if (position == null) file.position += chunk.length
      return chunk.length
    })
  }
  Object.defineProperty(api, 'read', {
    get: () => (fd, ...rest) => (fd === 0 ? serviceRead(fd, ...rest) : readFile(fd, ...rest)),
    set: (read) => { serviceRead = read },
  })
  Object.defineProperty(api, 'writeSync', {
    get: () => (fd, buffer) => {
      if (fd > 2) throw Object.assign(new Error('The runtime gives esbuild files to read, not write'), { code: 'EROFS' })
      return serviceWrite ? serviceWrite(fd, buffer) : buffer.length
    },
    set: (write) => { serviceWrite = write },
  })
  return api
}

// jest-worker's Worker, except for Next dev's static-paths worker, which it starts for each request to a dynamic
// page: as a child process here, its fresh copy of Next set its own singletons on the shared globalThis (the
// manifests' work store among them), and every request after the first failed with "Cannot access entryCSSFiles
// without a work store". In this runtime its exports are called directly, on the server's own copy of Next.
function staticPathsWorker(Worker, require) {
  return function StaticPathsAwareWorker(workerPath, options) {
    if (!/[\\/]static-paths-worker(\.js)?$/.test(String(workerPath))) return new Worker(workerPath, options)
    const exported = require(workerPath)
    const { PassThrough } = require('stream')
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    const worker = { getStdout: () => stdout, getStderr: () => stderr, end: async () => ({ forceExited: false }) }
    for (const [name, value] of Object.entries(exported)) {
      if (typeof value === 'function') worker[name] = async (...args) => value(...args)
    }
    return worker
  }
}

// Folders and files Tailwind's own scanner never looks in when it detects sources.
const SKIPPED_FOLDERS = new Set(['node_modules', '.git', '.hg', '.svn', '.next', '.turbo', '.vercel', '.yarn'])
const SKIPPED_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'ico', 'bmp', 'tiff', 'svgz', 'woff',
  'woff2', 'ttf', 'otf', 'eot', 'mp3', 'mp4', 'webm', 'wav', 'ogg', 'mov', 'pdf', 'zip', 'gz', 'tgz', 'wasm', 'node',
  'lock', 'lockb', 'map', 'css', 'scss', 'sass', 'less', 'styl'])
const SKIPPED_FILES = new Set(['package-lock.json', 'pnpm-lock.yaml', 'bun.lock', 'yarn.lock'])

// Tailwind's oxide Scanner (`@tailwindcss/oxide`), in JavaScript: it finds the files the sources name and pulls
// out every token that could be a class. Tailwind's compiler builds only the ones that are real utilities, so
// a token too many costs nothing; one missed would drop a style.
function scannerFor(fs) {
  return class Scanner {
    #sources
    #files = []
    constructor({ sources = [] } = {}) {
      this.#sources = sources
    }

    // Every candidate in every file the sources name.
    scan() {
      const candidates = new Set()
      this.#files = this.#findFiles()
      for (const file of this.#files) {
        for (const candidate of extract(fs.readFileSync(file, 'utf8'))) candidates.add(candidate)
      }
      return [...candidates]
    }

    // Candidates in changed files or content.
    scanFiles(changes) {
      const candidates = new Set()
      for (const { file, content } of changes) {
        const text = content ?? (file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '')
        for (const candidate of extract(text)) candidates.add(candidate)
      }
      return [...candidates]
    }

    getCandidatesWithPositions({ file, content }) {
      return extractWithPositions(content ?? fs.readFileSync(file, 'utf8'))
    }

    get files() {
      return this.#files
    }

    get scannedFiles() {
      return this.#files
    }

    // What to watch: each source as given.
    get globs() {
      return this.#sources.filter((source) => !source.negated).map(({ base, pattern }) => ({ base, pattern }))
    }

    get normalizedSources() {
      return this.#sources.map(({ base, pattern }) => ({ base, pattern }))
    }

    #findFiles() {
      const found = new Set()
      const excluded = this.#sources.filter((source) => source.negated).map((source) => globMatcher(source.base, source.pattern))
      for (const source of this.#sources.filter((one) => !one.negated)) {
        const matches = globMatcher(source.base, source.pattern)
        const ignored = gitignoreOf(fs, source.base)
        const visit = (folder) => {
          let entries
          try {
            entries = fs.readdirSync(folder, { withFileTypes: true })
          } catch {
            return
          }
          for (const entry of entries) {
            const path = `${folder === '/' ? '' : folder}/${entry.name}`
            if (ignored(path)) continue
            if (entry.isDirectory()) {
              if (!SKIPPED_FOLDERS.has(entry.name)) visit(path)
              continue
            }
            if (!entry.isFile() || SKIPPED_FILES.has(entry.name)) continue
            const extension = entry.name.includes('.') ? entry.name.slice(entry.name.lastIndexOf('.') + 1).toLowerCase() : ''
            if (SKIPPED_EXTENSIONS.has(extension)) continue
            if (matches(path) && !excluded.some((exclude) => exclude(path))) found.add(path)
          }
        }
        visit(source.base)
      }
      return [...found].sort()
    }
  }
}

// Tokens that could be classes: runs of characters between whitespace, quotes, markup and code punctuation.
// Brackets keep what's inside them together (`w-[calc(100%-2px)]`), and so do parentheses right after a dash
// (`bg-(--brand)`); any other parenthesis is code (`return (`) and separates.
function extractWithPositions(text) {
  const found = []
  let start = -1
  let brackets = 0
  let parens = 0
  // A token run straight into `(` is a call or a markdown link (`[text](url)`), not a class, as oxide reads it.
  const flush = (end) => {
    if (start >= 0 && text[end] !== '(') {
      const token = text.slice(start, end).replace(/[.:,!]+$/, '')
      if (/[a-zA-Z]/.test(token) && token.length < 200) found.push({ candidate: token, position: start })
    }
    start = -1
    brackets = 0
    parens = 0
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '[' && start >= 0) brackets++
    else if (char === ']' && brackets > 0) brackets--
    else if (char === '(' && (brackets > 0 || (start >= 0 && text[i - 1] === '-'))) parens++
    else if (char === ')' && parens > 0) parens--
    else if (brackets === 0 && parens === 0 && /[\s"'`<>{}();,=\\]/.test(char)) {
      flush(i)
      continue
    }
    if (start < 0) start = i
  }
  flush(text.length)
  return found
}

function extract(text) {
  return new Set(extractWithPositions(text).map((found) => found.candidate))
}

// A glob as a test on absolute paths: `**` any folders, `*` within one, `?` one character, `{a,b}` either.
function globMatcher(base, pattern) {
  const root = base.endsWith('/') ? base : `${base}/`
  let regex = ''
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i]
    if (char === '*' && pattern[i + 1] === '*') {
      regex += pattern[i + 2] === '/' ? '(?:.*/)?' : '.*'
      i += pattern[i + 2] === '/' ? 2 : 1
    } else if (char === '*') regex += '[^/]*'
    else if (char === '?') regex += '[^/]'
    else if (char === '{') {
      const end = pattern.indexOf('}', i)
      regex += `(?:${pattern.slice(i + 1, end).split(',').map(escape).join('|')})`
      i = end
    } else regex += escape(char)
  }
  const test = new RegExp(`^${regex}$`)
  return (path) => path.startsWith(root) && test.test(path.slice(root.length))
}

function escape(text) {
  return text.replace(/[.+^$()|[\]\\]/g, '\\$&')
}

// The base folder's .gitignore as a test on absolute paths: its plain patterns, a leading `/` anchoring one
// to the folder; negations and nested .gitignore files aren't read.
function gitignoreOf(fs, base) {
  let lines = []
  try {
    lines = fs.readFileSync(`${base === '/' ? '' : base}/.gitignore`, 'utf8').split('\n')
  } catch {
    return () => false
  }
  const tests = lines
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#') && !line.startsWith('!'))
    .map((line) => {
      const anchored = line.startsWith('/')
      const body = line.replace(/^\//, '').replace(/\/$/, '')
      return globMatcher(base, anchored ? body : `**/${body}`)
    })
  return (path) => tests.some((test) => test(path))
}
