// Node's CommonJS `require` for the runtime, following Node's resolution: relative and absolute paths with
// .js, .json and .node; folders through package.json `main` and their index files; node_modules up the tree;
// package `exports`, `imports` and self-reference, under the require, node and default conditions (an ES
// module's imports under import, node and default). A file
// runs once in Node's wrapper and is cached by its real path. ES modules and TypeScript files load too, as
// in Node 22, converted to CommonJS by Sucrase.
import { transform as sucrase } from 'sucrase'
// Sucrase's parser, the one its transform uses: CommonJS here, as Node loads `sucrase`; the bundle takes the ES
// module copy its transform uses (scripts/bundle.mjs).
import { parse as sucraseParse } from 'sucrase/dist/parser/index.js'
import { TokenType } from 'sucrase/dist/parser/tokenizer/types.js'
import { parse as parseJS } from 'acorn'
import { BUILTIN_NAMES, builtinName } from './builtins.js'
import { UNCHANGED_BY_IMPORTS } from './import-verdicts.js'
import { createNodePath } from './vendor/node-lib.js'

// The loader only joins absolute paths, so the cwd never comes into it.
const path = createNodePath({ cwd: () => '/' })

// What `require` matches in `exports` and `imports`, in Node's order. Node 22 also matches `module-sync`,
// which leads to ES modules; leaving it out sends those packages to their CommonJS build, when they have one.
const CONDITIONS = ['require', 'node', 'node-addons', 'default']
// What an ES module's `import` matches, which reaches it here as a require once Sucrase has converted the file:
// a package with only an `import` entry (ESM-only) resolves for it as it does in Node.
const IMPORT_CONDITIONS = ['import', 'node', 'node-addons', 'default']
const EXTENSIONS = ['.js', '.json', '.node']
// From a TypeScript file, an extensionless path may also be TypeScript (`require('../module-path')` for
// module-path.ts), as TypeScript tooling resolves it. Node's own type stripping doesn't, but there Next falls
// back to its SWC require hook, which does; here that fallback can't run (the WebAssembly SWC leaves imports in).
const TYPESCRIPT_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts']

// `globals` are what module code sees as process, Buffer, global and the timer functions, by name.
// What engines say when CommonJS meets ES module syntax (V8 and JavaScriptCore).
// Marks a CommonJS module's exports that an ES module's default import takes whole, as Node's does (markNodeDefault).
// A string key, not a symbol: converted modules read it in their own scope, where a module may name its own `Symbol`
// (d3-shape's `export default function Symbol`).
const NODE_DEFAULT = '__repogoNodeDefault'
// What converted code's import() calls (makeRequire): a parameter of its own in the module's wrapper, as a module
// may declare its own `require` (Vite's createRequire), which a call on require would then reach instead.
const IMPORT = '__repogoImport'
// Sucrase's import(x): a promise of require(x), which import() errors differently from require (makeRequire IMPORT).
const SUCRASE_IMPORT = /Promise\.resolve\(\)\.then\(\(\) => (_interopRequireWildcard\d*)\(require\(/g
// A declaration of its own `exports` in an ES module (withOwnExports).
const OWN_EXPORTS = /(?:^|[^\w$.])(?:(?:const|let|var|class)\s+exports\b|function\s+exports\s*\()/
// An ES module's exports → its top-level await's promise, while code may import it before it has finished.
const EVALUATING = new WeakMap()
const withImport = (code) => code.replace(SUCRASE_IMPORT, `Promise.resolve().then(() => $1(${IMPORT}(`)
// V8 and JavaScriptCore word them their own way: `Unexpected token 'export'` is V8's, `Unexpected keyword 'export'` WebKit's.
const ESM_SYNTAX = /import statement outside a module|Unexpected token 'export'|Unexpected keyword 'export'|import\.meta|Unexpected identifier|Unexpected keyword 'import'|Unexpected token '\{'. import call expects/

// A project here sits at `/`, so an app/ folder at its top is `/app`, and Next's manifest plugins key the
// layout's CSS and fonts by `dirname(appDir) + sep`: `//app/layout`, which the page's lookup of `/app/layout`
// misses. path.join gives `/` there and the same as before anywhere else.
const NEXT_APP_DIR_BASE = '_path.default.dirname(this.appDir) + _path.default.sep'
// webpack also resolves an absolute import from each of `resolve.roots`, which defaults to the project: under
// Node the project's path joined to an absolute one doesn't exist, but at `/` it's the file itself. Resolved
// that way, a request keeps its unsuffixed form, so Next's aliases keyed by file (`next/dynamic.js` →
// app-dynamic for App Router pages) never match, and `next/dynamic` breaks the server build. At `/` the roots add
// nothing an absolute path doesn't already reach, so there are none.
const NEXT_RESOLVE = 'resolve: resolveConfig,'
// webpack's resolver (enhanced-resolve's DescriptionFilePlugin, up to 5.26 at least) gives each file its path
// relative to its package.json's folder as "." + the rest of its path: under a folder, `./pages/index.mdx`, but at `/`,
// `.pages/index.mdx`. Loaders that join the two back (Nextra opens descriptionFileRoot + relativePath) then read
// `/.pages/index.mdx`. Native Node does the same with a project at / (experiments/next-compat/resolver.mjs).
// At `/`, the separator is kept. Minified names differ between Next versions, so the expression is matched by shape.
const WEBPACK_RELATIVE_PATH = /const ([\w$]+)="\."\+([\w$]+)\.slice\(([\w$]+)\.directory\.length\)\.replace\(\/\\\\\/g,"\/"\);/
// Rolldown's WebAssembly loader (napi-rs's) makes its shared memory 1 GiB from the start, where its module asks for
// 62.5 MiB (1001 pages) and the memory grows as it needs: on an iPhone that start counts against a web process's
// memory, which SvelteKit 3's first page then took past what iOS allows. It starts at 128 MiB here, still twice what
// the module asks for.
const ROLLDOWN_MEMORY = /(new WebAssembly\.Memory\(\{\s*initial:\s*)16384(,)/
export const ROLLDOWN_INITIAL_PAGES = 2048
// Next's WebAssembly SWC (wasm-bindgen's glue): as Rust's serde reads SWC's options, each shape it tries and rejects
// makes a JavaScript Error, thousands a start, each capturing a stack it never shows (72 ms of large-next-app's first
// start in Chromium, the most of any one function in the glue). They're made without one; their messages stay.
const SWC_ERROR = /(__wbg_Error_\w+\s*[:=]\s*function\s*\(arg0,\s*arg1\)\s*\{[^}]*?)const ret = Error\(([^;]*)\);/
// WebKit leaves such an Error's stack undefined, where V8 gives its first line; it gets that line, as code may split it.
const SWC_ERROR_WITHOUT_STACK = '$1const ret = ((limit) => { Error.stackTraceLimit = 0; try { const error = Error($2); if (error.stack === undefined) error.stack = `Error: ${error.message}`; return error } finally { Error.stackTraceLimit = limit } })(Error.stackTraceLimit);'
// Next 14.2 tries its WebAssembly SWC first only on a platform it doesn't build for (or in a browser sandbox it recognises), and after
// its native binding fails here (no native addons) it gives up: `Failed to load SWC binary` (next14-app). Next 15+
// falls back to WebAssembly itself. Here it always tries WebAssembly first, which loads from next/wasm, where the
// installers put @next/swc-wasm-nodejs (its download step skips a package already there).
const NEXT14_WASM_FIRST = /const shouldLoadWasmFallbackFirst = !disableWasmFallback && unsupportedPlatform && useWasmBinary \|\| isWebContainer;/
export function nextAtRoot(filename, source) {
  // next-contentlayer2 starts a watcher in webpack's beforeCompile hook but returns
  // before it writes the first generated module. Share the first result across
  // Next's compilers. Keep the stream running for edits and preserve error logging.
  if (/[\\/]next-contentlayer2[\\/]dist[\\/]plugin\.js$/.test(filename)) {
    const watch = 'const runContentlayerDev = async ({ configPath, esbuildOptions }) =>'
    const report = 'S.tap(E.fold((error) => T.log(errorToString(error)), core.logGenerateInfo))'
    const start = /else if \(isNextDev && !devServerStartedRef\.current\) \{\s*devServerStartedRef\.current = true;\s*(?:\/\/[^\n]*\s*)?runContentlayerDev\(\{ configPath, esbuildOptions \}\);\s*\}/
    if (!source.includes(watch) || !source.includes(report) || !start.test(source)) return source
    return source.replace(watch, 'const runContentlayerDev = async ({ configPath, esbuildOptions }, ready) =>')
      .replace(report, 'S.tap(result => { ready(); return E.fold((error) => T.log(errorToString(error)), core.logGenerateInfo)(result) })')
      .replace(start, `else if (isNextDev) {
        return devServerStartedRef.current ||= new Promise((ready, reject) => {
          runContentlayerDev({ configPath, esbuildOptions }, ready).then(ready, reject)
        })
      }`)
  }
  // Next 16 asks tsc --showConfig for webpack's options. TypeScript 7's tsc needs a
  // native executable. For that case use Next's own JSONC/extends reader, which already
  // resolves paths, pathsBasePath and baseUrl. Round-trip its comment-json arrays to
  // plain JSON like the CLI output. Leave tsc and type checking alone.
  if (/[\\/]next[\\/]dist[\\/]build[\\/]load-jsconfig\.js$/.test(filename) &&
      source.includes('_loadTsConfig.loadTsConfigOptions') && source.includes('_runTypeScriptCli.getTypeScriptConfigurationCli')) {
    return source.replace('if (useTypeScriptCli) {', `if (useTypeScriptCli && typeScriptPackage?.version?.startsWith('7.') && !typeScriptPackage.apiPath) {
      jsConfig = { compilerOptions: JSON.parse(JSON.stringify(_loadTsConfig.loadTsConfigOptions(tsConfigPath))) }
    } else if (useTypeScriptCli) {`)
  }
  if (/[\\/]next[\\/]dist[\\/]lib[\\/]typescript[\\/]loadTsConfig\.js$/.test(filename)) {
    // Carry the SWC options through each level of extends, including explicit false.
    return source.replace("if (Object.hasOwn(currentOptions, 'paths')) {", `for (const key of ['experimentalDecorators', 'emitDecoratorMetadata', 'useDefineForClassFields', 'jsxImportSource']) {
      if (Object.hasOwn(currentOptions, key)) mergedOptions[key] = currentOptions[key]
    }
    if (Object.hasOwn(currentOptions, 'paths')) {`)
  }
  if (/[\\/]next[\\/]dist[\\/]build[\\/]swc[\\/]index\.js$/.test(filename)) {
    return source.replace(NEXT14_WASM_FIRST, 'const shouldLoadWasmFallbackFirst = !disableWasmFallback;')
  }
  if (/[\\/]@next[\\/]swc-wasm-nodejs[\\/]wasm\.js$/.test(filename)) return source.replace(SWC_ERROR, SWC_ERROR_WITHOUT_STACK)
  if (/[\\/]@rolldown[\\/]binding-wasm32-wasi[\\/][^\\/]+\.wasi\.cjs$/.test(filename)) {
    return source.replace(ROLLDOWN_MEMORY, `$1${ROLLDOWN_INITIAL_PAGES}$2`)
  }
  if (/[\\/]next[\\/]dist[\\/]compiled[\\/]webpack[\\/]bundle5\.js$/.test(filename)) {
    return source.replace(WEBPACK_RELATIVE_PATH, (_, relative, file, found) =>
      `const ${relative}=${found}.directory==="/"&&${file}!=="/"?"./"+${file}.slice(1).replace(/\\\\/g,"/"):"."+${file}.slice(${found}.directory.length).replace(/\\\\/g,"/");`)
  }
  if (/[\\/]next[\\/]dist[\\/]build[\\/]webpack[\\/]plugins[\\/](flight|next-font)-manifest-plugin\.js$/.test(filename)) {
    return source.replace(NEXT_APP_DIR_BASE, '_path.default.join(_path.default.dirname(this.appDir), _path.default.sep)')
  }
  if (/[\\/]next[\\/]dist[\\/]build[\\/]webpack-config\.js$/.test(filename)) {
    return source.replace(NEXT_RESOLVE, "resolve: dir === '/' ? { ...resolveConfig, roots: [] } : resolveConfig,")
  }
  return source
}

// `globals` are what module code sees as process, Buffer, global and the timer functions, by name; `substitutes`
// (a function is given `require` from the module asking for it)
// are native addons and what loads in their place (natives.js).
// `conditions` adds to the resolution conditions, as `node --conditions` does.
// The engine's Function. installGlobals (runtime.js) puts a Proxy in its place that gives `new Function` bodies Node's
// import(); module wrappers are made with the engine's own, which the Proxy hands out under this key.
export const ENGINE_FUNCTION = Symbol.for('repogo.engineFunction')
const engineFunction = () => globalThis.Function[ENGINE_FUNCTION] ?? globalThis.Function

// Sources at least this long have their import() rewrite kept (`transforms`); smaller ones cost little to redo (at
// 32 KB, a reopen still spent ~40 ms in Sucrase on the ones below it).
const KEPT_TRANSFORM = 8 << 10
// Part of each kept rewrite's key: a change to how the loader rewrites must not read an older run's result.
const TRANSFORM_VERSION = 6
// Where the Sucrase patch lists an ES module's `export * from` requests, on its exports (linkStarExports).
const STAR_EXPORTS = Symbol.for('repogo.starExports')

// A loaded module's own marker (__esModule, STAR_EXPORTS), read from its descriptor as compilers define them: Node
// never reads them, and a get would reach a Proxy's trap. Node's test/common exports a Proxy that throws on any
// name it doesn't have.
function ownValue(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key)
  return descriptor && ('value' in descriptor ? descriptor.value : descriptor.get?.call(object))
}

export function createModules({ fs, builtins, globals, substitutes = {}, conditions: added = [], transforms = null }) {
  // REPOGO_MODULE_TIMING set: where loading modules goes, logged as `module-timing` lines (moduleTiming).
  const timing = globals?.process?.env?.REPOGO_MODULE_TIMING ? moduleTiming() : null
  const timed = (kind, work) => (timing ? timing.time(kind, work) : work())
  const requireConditions = [...added, ...CONDITIONS]
  const importConditions = [...added, ...IMPORT_CONDITIONS]
  const cache = Object.create(null)
  const substituted = Object.create(null) // request → the module a substitute made
  const packages = new Map() // folder → package.json, or null
  const resolutions = new Map() // parent directory, conditions and request → real path
  // node_modules folders → whether they're there: one stat each, as Node checks one before looking inside it.
  const folders = new Map()
  let revision = fs[Symbol.for('repogo.fsRevision')]
  let edits = fs[Symbol.for('repogo.fsEdits')]
  const writesSince = fs[Symbol.for('repogo.fsWrites')]
  let writePosition = writesSince?.(0)?.position ?? 0

  class Module {
    constructor(id, parent) {
      this.id = id
      this.filename = id
      this.path = path.dirname(id)
      this.exports = {}
      this.parent = parent
      this.loaded = false
      this.children = []
      this.paths = nodeModulesPaths(this.path)
      parent?.children.push(this)
    }
    require(request) {
      return load(request, this)
    }
    // Runs source as this module, as code that wraps require.extensions calls it. Code handed in from outside that
    // turns out to have ES module syntax runs converted, as CommonJS, as Node 22's _compile detects it: Next's
    // requireFromString runs next.config.ts as its SWC compiled it for CommonJS, which the WebAssembly SWC leaves as
    // `export default` (the native one converts it). It keeps __dirname: the caller asked for CommonJS. Files the
    // loader reads (compileScript) keep their own fallback, which loads them as ES modules.
    _compile(source, filename) {
      if (this.loading) return run(this, source, filename)
      try {
        run(this, source, filename)
      } catch (error) {
        if (!(error instanceof SyntaxError) || !ESM_SYNTAX.test(error.message) || this.esm) throw error
        run(this, timed('convert', () => asCommonJS(source, filename, false)), filename)
      }
    }
  }

  function isFile(file) {
    return fs.statSync(file, { throwIfNoEntry: false })?.isFile() ?? false
  }

  function readPackage(folder) {
    if (!packages.has(folder)) {
      const file = path.join(folder, 'package.json')
      let parsed = null
      if (isFile(file)) {
        try {
          parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
        } catch (error) {
          error.message = `Error parsing ${file}: ${error.message}`
          throw error
        }
      }
      packages.set(folder, parsed)
    }
    return packages.get(folder)
  }

  // The nearest package.json at or above `folder`, with its folder.
  function packageScope(folder) {
    for (let current = folder; ; current = path.dirname(current)) {
      if (path.basename(current) === 'node_modules') return null
      const found = readPackage(current)
      if (found) return { folder: current, package: found }
      if (current === '/') return null
    }
  }

  function asFile(file) {
    if (isFile(file)) return file
    for (const extension of extensionsTried) if (isFile(file + extension)) return file + extension
    return null
  }

  function asIndex(folder) {
    for (const extension of extensionsTried) if (isFile(path.join(folder, 'index' + extension))) return path.join(folder, 'index' + extension)
    return null
  }

  function asFolder(folder) {
    const main = readPackage(folder)?.main
    if (typeof main === 'string' && main) {
      const target = path.resolve(folder, main)
      const found = asFile(target) ?? asIndex(target)
      if (found) return found
    }
    return asIndex(folder)
  }

  // The conditions of the resolution under way: an ES module's, or require's.
  let conditions = requireConditions
  // What an extensionless path tries: Node's, plus TypeScript's from a TypeScript file (resolveFilename).
  let extensionsTried = EXTENSIONS

  function resolveFilename(request, parent) {
    if (builtinName(request)) return request
    // The project's files changing can move or remove anything resolved, so it's all looked up again. A write
    // by the runtime (Next's output, all the time) only adds or replaces: what was found stays found, as in Node,
    // which never forgets a resolution; only what wasn't there is looked for again.
    const current = fs[Symbol.for('repogo.fsRevision')]
    if (current !== revision) {
      const currentEdits = fs[Symbol.for('repogo.fsEdits')]
      const written = writesSince?.(writePosition)
      if (currentEdits !== edits || !written) {
        resolutions.clear()
        packages.clear()
      } else {
        forgetWritten(written.writes)
      }
      edits = currentEdits
      writePosition = written?.position ?? writesSince?.(0)?.position ?? 0
      folders.clear()
      revision = current
    }
    const fromTypeScript = TYPESCRIPT_EXTENSIONS.includes(path.extname(parent?.filename ?? ''))
    const key = JSON.stringify([parent?.path ?? '/', Boolean(parent?.esm), fromTypeScript, request])
    if (resolutions.has(key)) return resolutions.get(key)
    const outer = conditions
    const outerExtensions = extensionsTried
    conditions = parent?.esm ? importConditions : requireConditions
    extensionsTried = fromTypeScript ? [...EXTENSIONS, ...TYPESCRIPT_EXTENSIONS] : EXTENSIONS
    try {
      const filename = resolveFrom(request, parent)
      // Bound metadata retained by long-lived development servers.
      if (resolutions.size >= 10000) resolutions.clear()
      resolutions.set(key, filename)
      return filename
    } finally {
      conditions = outer
      extensionsTried = outerExtensions
    }
  }

  function resolveFrom(request, parent) {
    const from = parent?.path ?? '/'
    let found = null
    if (request === '.' || request === '..' || /^\.\.?\//.test(request) || request.startsWith('/')) {
      const target = path.resolve(from, request)
      found = (request.endsWith('/') ? null : asFile(target)) ?? asFolder(target)
    } else if (request.startsWith('#')) {
      found = resolveImports(request, from)
    } else {
      found = resolveSelf(request, from) ?? resolvePackage(request, from)
    }
    if (!found) throw notFound(request, parent)
    return fs.realpathSync(found)
  }

  // What the runtime's own writes change: a removal or rename takes away what resolved to that path or inside
  // it, a package.json written changes its folder's manifest and what resolved inside, and anything written may be
  // what wasn't there before. The rest stays known.
  function forgetWritten(writes) {
    const forgetUnder = (folder) => {
      for (const [key, filename] of resolutions) if (filename === folder || filename.startsWith(folder + '/')) resolutions.delete(key)
      for (const known of packages.keys()) if (known === folder || known.startsWith(folder + '/')) packages.delete(known)
    }
    for (const [op, written, to] of writes) {
      if (op === 'rm' || op === 'unlink' || op === 'rename') forgetUnder(written)
      // A rename onto a folder replaces what was in it.
      if (op === 'rename' && to) forgetUnder(to)
      for (const one of [written, to]) {
        if (one && path.basename(one) === 'package.json') forgetUnder(path.dirname(one))
      }
    }
    for (const [folder, found] of packages) if (found === null) packages.delete(folder)
  }

  function isFolder(folder) {
    if (!folders.has(folder)) folders.set(folder, fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() ?? false)
    return folders.get(folder)
  }

  function resolvePackage(request, from) {
    const [name, subpath] = splitPackage(request)
    for (const folder of nodeModulesPaths(from)) {
      // A node_modules folder that isn't there has nothing in it: one stat, not eight.
      if (!isFolder(folder)) continue
      const packageFolder = path.join(folder, name)
      const found = readPackage(packageFolder)
      if (found && found.exports !== undefined && found.exports !== null) {
        return resolveExports(packageFolder, subpath, found.exports, request)
      }
      const target = path.join(folder, request)
      const file = asFile(target) ?? asFolder(target)
      if (file) return file
    }
    return null
  }

  // A package requiring itself by name, through its own `exports`.
  function resolveSelf(request, from) {
    const scope = packageScope(from)
    if (!scope?.package.exports || !scope.package.name) return null
    const [name, subpath] = splitPackage(request)
    if (name !== scope.package.name) return null
    return resolveExports(scope.folder, subpath, scope.package.exports, request)
  }

  function resolveImports(request, from) {
    const scope = packageScope(from)
    const imports = scope?.package.imports
    const found = imports && matchMap(imports, request, scope.folder)
    if (!found) throw packageError('ERR_PACKAGE_IMPORT_NOT_DEFINED', `Package import specifier "${request}" is not defined in package ${path.join(scope?.folder ?? from, 'package.json')}`)
    return found
  }

  function resolveExports(packageFolder, subpath, exports, request) {
    const map = typeof exports === 'string' || Array.isArray(exports) || !Object.keys(exports).some((key) => key.startsWith('.'))
      ? { '.': exports }
      : exports
    const found = matchMap(map, subpath, packageFolder)
    if (found === undefined || found === null) {
      throw packageError('ERR_PACKAGE_PATH_NOT_EXPORTED', subpath === '.'
        ? `No "exports" main defined in ${path.join(packageFolder, 'package.json')}`
        : `Package subpath '${subpath}' is not defined by "exports" in ${path.join(packageFolder, 'package.json')}`)
    }
    if (!isFile(found)) throw notFound(request)
    return found
  }

  // An `exports` or `imports` map's target for `key`: an exact entry, or the most specific `*` pattern.
  function matchMap(map, key, folder) {
    if (Object.hasOwn(map, key) && !key.includes('*')) return target(map[key], folder, null)
    let best = null
    for (const pattern of Object.keys(map)) {
      const star = pattern.indexOf('*')
      if (star < 0) continue
      const prefix = pattern.slice(0, star)
      const suffix = pattern.slice(star + 1)
      if (!key.startsWith(prefix) || key === prefix || !key.endsWith(suffix) || key.length < pattern.length) continue
      if (!best || comparePatterns(pattern, best) < 0) best = pattern
    }
    if (!best) return undefined
    const star = best.indexOf('*')
    return target(map[best], folder, key.slice(star, key.length - (best.length - star - 1)))
  }

  function target(value, folder, match) {
    if (typeof value === 'string') {
      if (!value.startsWith('./')) return value.startsWith('#') || value.startsWith('/') || value.startsWith('../') ? undefined : resolvePackage(match === null ? value : value.replaceAll('*', match), folder)
      return path.resolve(folder, match === null ? value : value.replaceAll('*', match))
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        const found = target(item, folder, match)
        if (found !== undefined) return found
      }
      return undefined
    }
    if (value && typeof value === 'object') {
      for (const [condition, inner] of Object.entries(value)) {
        if (!conditions.includes(condition)) continue
        const found = target(inner, folder, match)
        if (found !== undefined) return found
      }
      return undefined
    }
    return value === null ? null : undefined
  }

  function load(request, parent) {
    // import() of a file: URL arrives here as a require (withDynamicImports). Node takes "file:/x" too, which
    // path.join makes of "file:///x" (Next 13's import of its WebAssembly compiler from next/wasm).
    if (request.startsWith('file:')) request = decodeURIComponent(new URL(request).pathname)
    const name = builtinName(request)
    if (name) return builtins.get(name)
    const substitute = substitutes[request]
    if (typeof substitute === 'function') {
      return (substituted[request] ??= substitute({ require: (one) => load(one, parent), resolve: (one) => resolveFilename(one, parent) }))
    }
    if (typeof substitute === 'string') return load(substitute, parent)
    // A loader that checks the native package's version reads its package.json, which may not be installed:
    // the stand-in package's, or a manifest with the name alone.
    const manifestOf = request.endsWith('/package.json') ? substitutes[request.slice(0, -'/package.json'.length)] : undefined
    if (typeof manifestOf === 'string') return load(`${manifestOf}/package.json`, parent)
    if (typeof manifestOf === 'function') return { name: request.slice(0, -'/package.json'.length) }
    const filename = timed('resolve', () => resolveHooked(request, parent))
    if (cache[filename]) {
      if (!cache[filename].loaded) linkStarExports(cache[filename])
      return cache[filename].exports
    }
    const module = new Module(filename, parent)
    cache[filename] = module
    const frame = timing?.enter(filename)
    try {
      compile(module)
    } catch (error) {
      delete cache[filename]
      throw error
    } finally {
      if (frame) timing.leave(frame)
    }
    module.loaded = true
    markNodeDefault(module)
    return module.exports
  }

  // An ES module's default import of a CommonJS module is its whole module.exports in Node, even one marked __esModule
  // with no `default` (TypeScript's or Babel's output: shiki 0.11, which next14-app's next.config.mjs imports), where
  // the converted import (asCommonJS) takes exports.default. Marked, asCommonJS's interop helpers answer as Node does.
  // A package with an "import" condition gives an import its ES module build, so an import reaches its CommonJS build
  // only by its path, and gets the whole module.exports then too (tslib's modules/index.js imports ../tslib.js).
  function markNodeDefault(module) {
    const exports = module.exports
    if (module.esm || !exports || (typeof exports !== 'object' && typeof exports !== 'function') || !ownValue(exports, '__esModule')) return
    try {
      Object.defineProperty(exports, NODE_DEFAULT, { value: true })
    } catch {}
  }

  // A cycle back to an ES module that is still running: its `export * from` names (listed by the Sucrase patch) are
  // bound before anything runs, so an importer sees them as soon as their module has run, even if this one hasn't
  // reached its `export *` yet. @contentlayer2/core's index.js re-exports getConfig before ArtifactsDir, and getConfig
  // imports ArtifactsDir from that index. A module already loaded, or still loading, gives what it has so far;
  // the module's own exports win, and `export *` itself skips what's here once it runs.
  function linkStarExports(module) {
    const exports = module.exports
    const requests = exports && ownValue(exports, STAR_EXPORTS)
    if (!requests) return
    for (const request of requests) {
      if (builtinName(request) || substitutes[request] !== undefined) continue
      let source
      try {
        source = cache[resolveHooked(request, module)]?.exports
      } catch {
        continue
      }
      if (!source || source === exports) continue
      for (const key of Object.keys(source)) {
        if (key === 'default' || key === '__esModule' || Object.hasOwn(exports, key)) continue
        Object.defineProperty(exports, key, { enumerable: true, configurable: true, get: () => source[key],
          set: (value) => Object.defineProperty(exports, key, { enumerable: true, configurable: true, writable: true, value }) })
      }
    }
  }

  // Node's Module._extensions, also `require.extensions`: a loader per extension, which code may wrap.
  const extensions = Object.create(null)
  extensions['.js'] = (module, filename) => compileScript(module, filename)
  extensions['.json'] = (module, filename) => compileJSON(module, filename)
  extensions['.node'] = (module, filename) => {
    throw packageError('ERR_DLOPEN_FAILED', `${filename}: native addons can't load in the iPhone runtime`)
  }

  // Node picks the loader by the longest registered extension the name ends with, else `.js`.
  function compile(module) {
    const name = path.basename(module.filename)
    let loader = extensions['.js']
    for (let dot = name.indexOf('.', 1); dot >= 0; dot = name.indexOf('.', dot + 1)) {
      if (extensions[name.slice(dot)]) {
        loader = extensions[name.slice(dot)]
        break
      }
    }
    loader(module, module.filename)
  }

  function compileJSON(module, filename) {
    const source = fs.readFileSync(filename, 'utf8')
    try {
      module.exports = JSON.parse(source.charCodeAt(0) === 0xfeff ? source.slice(1) : source)
    } catch (error) {
      error.message = `${filename}: ${error.message}`
      throw error
    }
  }

  // ES modules and TypeScript load as Node 22 loads them (require of ESM, type stripping), turned into
  // CommonJS by Sucrase first; import.meta gets the file's url, filename and dirname.
  function compileScript(module, filename) {
    const extension = path.extname(filename)
    const typescript = ['.ts', '.mts', '.cts'].includes(extension)
    const esm = extension === '.mjs' || extension === '.mts' ||
      (!['.cjs', '.cts'].includes(extension) && packageScope(module.path)?.package.type === 'module')
    const source = timed('read', () => nextAtRoot(filename, fs.readFileSync(filename, 'utf8')))
    readAhead(fs[READ_AHEAD], filename, source)
    module.esm = esm
    // Its own fallback below, not _compile's.
    module.loading = true
    const decorated = typescript && !filename.includes('/node_modules/') && decoratorConfig(module.path)
    if (decorated) return module._compile(timed('convert', () => withTypeScript(source, filename, decorated, module)), filename)
    if (typescript || esm) return module._compile(timed('convert', () => asCommonJS(source, filename, typescript)), filename)
    try {
      module._compile(source, filename)
    } catch (error) {
      // Node 22 detects ES module syntax in a .js file with no "type": one that fails to compile on import
      // or export runs again as an ES module.
      if (!(error instanceof SyntaxError) || !ESM_SYNTAX.test(error.message)) throw error
      module.esm = true
      module._compile(timed('convert', () => asCommonJS(source, filename, false)), filename)
    }
  }

  function asCommonJS(source, filename, typescript) {
    // Sucrase writes an export with a string name (`export { x as "module.exports" }`) as `exports."module.exports" =`,
    // which isn't JavaScript: as a computed property, it is. Only that assignment: the text can be in strings too.
    // Its ES transforms are off: engines run class fields and the like, and its class field rewrite breaks
    // minified constructors (Prettier's).
    const code = sucrase(withOwnExports(source), { disableESTransforms: true, transforms: typescript ? ['typescript', 'imports'] : ['imports'], filePath: filename }).code
      .replace(/(^|[;\s])exports\.("(?:[^"\\\n]|\\.)*")(\s*=)/g, '$1exports[$2]$3')
      // Its interop helpers, for a CommonJS module Node's import gives as a whole (markNodeDefault).
      .replace('return obj && obj.__esModule ? obj : { default: obj };', `return obj && obj.__esModule && !obj.${NODE_DEFAULT} ? obj : { default: obj };`)
      .replace('if (obj && obj.__esModule) { return obj; }', `if (obj && obj.__esModule && !obj.${NODE_DEFAULT}) { return obj; }`)
    return withImportMeta(withImport(code), importMeta(filename))
  }

  // A project whose tsconfig.json turns on `experimentalDecorators` (NestJS, TypeORM, Angular) needs TypeScript's
  // own decorators, and `emitDecoratorMetadata`'s parameter types for injection: Sucrase can't parse a parameter's
  // decorator, and Node's type stripping refuses decorators too, which is why such projects build with tsc. Its own
  // files, outside node_modules, compile as tsc would with the project's `typescript` package, under that
  // tsconfig's options (not one it `extends`). The tsconfig nearest the file, by folder; null when it has none.
  const decoratorConfigs = new Map()
  function decoratorConfig(folder) {
    if (decoratorConfigs.has(folder)) return decoratorConfigs.get(folder)
    let found = null
    const file = path.join(folder, 'tsconfig.json')
    if (isFile(file)) {
      const text = fs.readFileSync(file, 'utf8')
      // tsconfig.json may hold comments, so look for the option before parsing it with TypeScript.
      if (/"experimentalDecorators"\s*:\s*true/.test(text)) found = { file, text }
    } else if (folder !== '/') {
      found = decoratorConfig(path.dirname(folder))
    }
    decoratorConfigs.set(folder, found)
    return found
  }

  function withTypeScript(source, filename, config, module) {
    let ts
    try {
      ts = load('typescript', module)
    } catch (error) {
      if (error.code !== 'MODULE_NOT_FOUND') throw error
      throw packageError('MODULE_NOT_FOUND', `${filename}: ${config.file} turns on experimentalDecorators, which needs the project's typescript package installed`)
    }
    config.options ??= ts.convertCompilerOptionsFromJson(ts.parseConfigFileTextToJson(config.file, config.text).config?.compilerOptions ?? {}, path.dirname(config.file)).options
    // CommonJS, as the loader runs it, and ES2022, which engines run as written. esModuleInterop, as Sucrase's
    // imports have it: a CommonJS package's exports are its default import.
    const { outputText } = ts.transpileModule(source, { fileName: filename, compilerOptions: { ...config.options,
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, sourceMap: false,
      inlineSourceMap: false, declaration: false, noEmit: false } })
    return withImportMeta(outputText, importMeta(filename))
  }

  function importMeta(filename) {
    return `({ url: ${JSON.stringify(`file://${encodeURI(filename)}`)}, filename: ${JSON.stringify(filename)}, dirname: ${JSON.stringify(path.dirname(filename))} })`
  }

  // An ES module may declare its own `exports`, a name with no meaning in an ES module (nuxi's bundle inlines its
  // package.json: `const exports = {…}`). Converted, it would clash with the CommonJS module's `exports`, which the
  // converted code writes its exports to: the module's own is renamed, as Babel renames it, found by parsing.
  function withOwnExports(source) {
    if (!OWN_EXPORTS.test(source)) return source
    const edits = []
    try {
      const tree = parseJS(source, { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: true,
        allowReturnOutsideFunction: true, allowHashBang: true })
      const named = (node) => node?.type === 'Identifier' && node.name === 'exports'
      const visit = (node, parent) => {
        if (named(node)) {
          // `{ exports }`, `import { exports }`, `export { exports }`: the binding gets the new name, the key stays.
          if (parent?.type === 'Property' && parent.shorthand) {
            edits.push([node.start, node.end, 'exports: __ownExports'])
          } else if (parent?.type === 'ImportSpecifier' && parent.imported === node) {
            edits.push([node.start, node.end, 'exports as __ownExports'])
          } else if (parent?.type === 'ExportSpecifier' && parent.exported === node) {
            edits.push([node.start, node.end, '__ownExports as exports'])
          } else if (!(parent?.type === 'MemberExpression' && parent.property === node && !parent.computed)
            && !((parent?.type === 'Property' || parent?.type === 'MethodDefinition' || parent?.type === 'PropertyDefinition') && parent.key === node && !parent.computed)
            && !(parent?.type === 'ImportSpecifier' || parent?.type === 'ExportSpecifier')) {
            edits.push([node.start, node.end, '__ownExports'])
          }
          return
        }
        for (const key in node) {
          const value = node[key]
          if (Array.isArray(value)) { for (const child of value) if (child?.type) visit(child, node) } else if (value?.type) visit(value, node)
        }
      }
      visit(tree, null)
    } catch {
      return source
    }
    // An identifier visited twice (a shorthand's key and value are one node) is edited once.
    const done = new Set()
    for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) {
      if (done.has(start)) continue
      done.add(start)
      source = source.slice(0, start) + text + source.slice(end)
    }
    return source
  }

  // Each import.meta expression as `meta`, found by parsing: code that writes code holds "import.meta" in its
  // strings, which a search would rewrite too. Only when the text is there at all, since parsing costs.
  function withImportMeta(code, meta) {
    if (!/\bimport\.meta\b/.test(code)) return code
    let found = []
    try {
      const tree = parseJS(code, { ecmaVersion: 'latest', sourceType: 'module', allowAwaitOutsideFunction: true,
        allowReturnOutsideFunction: true, allowHashBang: true })
      const visit = (node) => {
        if (node.type === 'MetaProperty' && node.meta.name === 'import') found.push(node)
        for (const key in node) {
          const value = node[key]
          if (Array.isArray(value)) { for (const child of value) if (child?.type) visit(child) } else if (value?.type) visit(value)
        }
      }
      visit(tree)
    } catch {
      return code.replace(/\bimport\.meta\b/g, meta)
    }
    found = found.sort((a, b) => b.start - a.start)
    for (const node of found) code = code.slice(0, node.start) + meta + code.slice(node.end)
    return code
  }

  // Node's wrapper inside one that gives the runtime's globals, so module code gets this runtime's process and
  // Buffer whatever the global scope holds, and may still declare its own. sourceURL names the file in traces.
  // An ES module with top-level await runs as an async function: what comes before its first await runs as the
  // module is required, the rest after, and `module.evaluated` is its promise. An ES module has no __filename or
  // __dirname (it may declare its own), so it isn't given them.
  // An ES module may declare its own `require` (createRequire(import.meta.url)): it gets the module's require under
  // another name, which the calls Sucrase wrote for its imports, and the module's own, then use. Both resolve from
  // this file, as createRequire(import.meta.url) does. An ES module has no `module` either, so one that declares its
  // own (SvelteKit's `const module = process.getBuiltinModule('node:module')`) gets the runtime's under another name.
  function run(module, source, filename) {
    let code = timed('convert', () => withDynamicImports(source.replace(/^#!.*/, ''), filename))
    const ownRequire = module.esm && /(?:^|[^\w$.])(?:(?:const|let|var)\s+require\b|function\s+require\s*\()/.test(code)
    if (ownRequire) code = code.replace(/(?<![\w$.]|function\s)require\(/g, '__moduleRequire(')
    const ownModule = module.esm && /(?:^|[^\w$.])(?:(?:const|let|var|class)\s+module\b|function\s+module\s*\()/.test(code)
    const parameters = !module.esm ? `exports, require, module, __filename, __dirname, ${IMPORT}`
      : `exports, ${ownRequire ? '__moduleRequire' : 'require'}, ${ownModule ? '__module' : 'module'}, ${IMPORT}`
    const wrap = (kind) => timed('compile', () => new (engineFunction())(...Object.keys(globals),
      `return ${kind} (${parameters}) {${code}\n}\n//# sourceURL=${filename}`)(...Object.values(globals)))
    let wrapper
    try {
      try {
        wrapper = wrap('function')
      } catch (error) {
        // Engines word it their own way (V8 "await is only valid…", JavaScriptCore "Unexpected identifier"), so an ES
        // module that awaits and won't parse as a function gets the async wrapper, whose own error stands if it fails.
        if (!(error instanceof SyntaxError) || !module.esm || !/\bawait\b/.test(code)) throw error
        wrapper = wrap('async function')
      }
    } catch (error) {
      // A file that won't compile names itself above the error, as Node prints it: the engine's error has no file.
      if (error instanceof SyntaxError && typeof error.stack === 'string') error.stack = `${filename}\n\n${error.stack}`
      throw error
    }
    const require = makeRequire(module)
    const result = module.esm ? wrapper.call(module.exports, module.exports, require, module, require[IMPORT])
      : wrapper.call(module.exports, module.exports, require, module, filename, path.dirname(filename), require[IMPORT])
    if (result instanceof Promise) {
      module.evaluated = result
      EVALUATING.set(module.exports, result)
      result.catch((error) => setTimeout(() => { throw error }))
    }
  }

  // import() in CommonJS, which Node runs and engines' CommonJS-less eval can't: Sucrase turns each call into a
  // require behind a promise, answered as Node presents CommonJS to import() (`default` is module.exports, the
  // exports by name beside it). It reads tokens, so import( inside a string or comment stays as written (Next
  // generates code that way). Sucrase adds "use strict", which a file that wasn't strict doesn't get.
  //
  // A big file's result is kept in `transforms` when there is one (the runtime's OPFS store), by what identifies its
  // text, so the next run doesn't read it again: in Next's own bundles every import( is in a string or a comment,
  // and webpack's alone took Sucrase most of a second to give back unchanged. null means unchanged.
  function withDynamicImports(source, filename) {
    if (!/\bimport\s*\(/.test(source)) return source
    const key = transforms && source.length >= KEPT_TRANSFORM ? transformKey(filename, source) : null
    if (key) {
      const kept = transforms.get(key)
      if (kept !== undefined) return kept ?? source
    }
    let code
    try {
      // Most big files have import( only in strings and comments (Next's and webpack's bundles), which Sucrase gives
      // back unchanged: its parse alone says so in less than half the time. Any import or export token, not only
      // import(, goes on to the transform, which then changes what it changes now (171 of next-app's files agree).
      if (knownUnchanged(source) || !hasImportTokens(source)) return finish(source)
      code = withImport(sucrase(source, { disableESTransforms: true, transforms: ['imports'], filePath: filename }).code)
      if (!startsStrict(source)) code = code.replace(/^"use strict";/, '')
    } catch {
      code = source
    }
    return finish(code)
    function finish(code) {
      if (key) transforms.set(key, code === source || code === `"use strict";${source}` ? null : code)
      return code
    }
  }

  // The file's path and modification time, its length and characters sampled across it.
  function transformKey(filename, source) {
    const mtimeMs = fs.statSync(filename, { throwIfNoEntry: false })?.mtimeMs
    if (mtimeMs === undefined) return null
    let sample = 0
    const step = Math.max(1, Math.floor(source.length / 64))
    for (let at = 0; at < source.length; at += step) sample = (sample * 31 + source.charCodeAt(at)) | 0
    return `sucrase-imports ${TRANSFORM_VERSION} ${filename} ${mtimeMs} ${source.length} ${sample}`
  }

  // Whether the source opens with "use strict", past whitespace and comments: read once, left to right (a
  // regular expression for this backtracks without end on large files that open with comments).
  function startsStrict(source) {
    let at = 0
    for (;;) {
      while (at < source.length && /\s/.test(source[at])) at++
      if (source.startsWith('//', at)) {
        const end = source.indexOf('\n', at)
        if (end < 0) return false
        at = end + 1
      } else if (source.startsWith('/*', at)) {
        const end = source.indexOf('*/', at + 2)
        if (end < 0) return false
        at = end + 2
      } else {
        return source.startsWith('"use strict"', at) || source.startsWith("'use strict'", at)
      }
    }
  }

  function makeRequire(module) {
    const require = (request) => module.require(request)
    require.resolve = (request, options) => {
      if (!options?.paths) return resolveHooked(request, module)
      for (const base of options.paths) {
        try {
          return resolveFilename(request, new Module(path.join(path.resolve(module.path, base), '__resolve.js'), null))
        } catch (error) {
          if (error.code !== 'MODULE_NOT_FOUND') throw error
        }
      }
      throw notFound(request, module)
    }
    require.resolve.paths = (request) => (builtinName(request) ? null : nodeModulesPaths(module.path))
    // import() in converted code (withImport below): a module it can't find is Node's ES module error,
    // ERR_MODULE_NOT_FOUND "imported from" the importer, which code tells from other failures (astro-expressive-code
    // goes on without an optional ec.config.mjs). A module found that fails to load fails as it does.
    // A module still running its top-level await is given once it has finished, as import() waits for it: astro-compress
    // reads `(await import('./Merge.js')).default`, which Merge.js exports after an await. (A promise marked
    // __esModule passes through Sucrase's interop helper, and the import's promise takes it up.)
    Object.defineProperty(require, IMPORT, { value: (request) => {
      try {
        const exports = String(request).startsWith('data:') ? dataModule(String(request), module) : require(request)
        const evaluating = EVALUATING.get(exports)
        return evaluating ? Object.assign(evaluating.then(() => exports), { __esModule: true }) : exports
      } catch (error) {
        const asked = String(request).startsWith('file:') ? decodeURIComponent(new URL(request).pathname) : request
        if (error?.code !== 'MODULE_NOT_FOUND' || !error.message.startsWith(`Cannot find module '${asked}'`)) throw error
        throw Object.assign(new Error(`Cannot find ${asked.startsWith('.') || asked.startsWith('/') ? 'module' : 'package'} '${asked}' imported from ${module.filename}`),
          { code: 'ERR_MODULE_NOT_FOUND', url: asked.startsWith('/') ? `file://${asked}` : undefined })
      }
    } })
    require.cache = cache
    require.extensions = extensions
    require.main = undefined
    return require
  }

  // A data: URL's module, as import() takes one (jiti loads a converted config so): its text an ES module (or JSON,
  // by its type), compiled each time as Node does, beside the importer for what it requires (built-ins, as in Node).
  function dataModule(url, parent) {
    const [, type, body] = /^data:([^,]*),([\s\S]*)$/.exec(url) ?? []
    if (type === undefined) throw notFound(url, parent)
    const text = type.endsWith(';base64') ? new TextDecoder().decode(Uint8Array.from(atob(body), (char) => char.charCodeAt(0)))
      : decodeURIComponent(body)
    if (/^application\/json\b/.test(type)) return { __esModule: true, default: JSON.parse(text) }
    const module = new Module(path.join(parent.path, '[data-url].mjs'), parent)
    module.esm = true
    module._compile(asCommonJS(text, module.filename, false), module.filename)
    return module.exports
  }

  // `require` as a file at `filename` would have it, as Node's module.createRequire.
  // `filename` may be a path, a file: URL (ES modules pass import.meta.url) or a URL object, as Node takes.
  function createRequire(filename) {
    if (filename instanceof URL || String(filename).startsWith('file:')) filename = decodeURIComponent(new URL(String(filename)).pathname)
    const module = new Module(filename.endsWith('/') ? path.join(filename, '__create_require.js') : filename, null)
    return makeRequire(module)
  }

  // Module._resolveFilename as the runtime has it. Code calls it with a parent of its own making ({ id, filename,
  // paths }, Next's resolveFrom): its folder is the filename's, as Node takes it, so a workspace app's packages are
  // found from the app.
  function ownResolveFilename(request, parent) {
    return resolveFilename(request, parent && parent.path === undefined && typeof parent.filename === 'string'
      ? { ...parent, path: path.dirname(parent.filename) } : parent)
  }
  // A require's file, through Module._resolveFilename when code has replaced it, as Node's require goes: Next 13
  // sends react and react-dom to its own copies that way, and module-alias and tsconfig-paths work the same.
  function resolveHooked(request, parent) {
    const hook = Module._resolveFilename
    return typeof hook === 'function' && hook !== ownResolveFilename ? hook.call(Module, request, parent, false) : resolveFilename(request, parent)
  }

  function moduleBuiltin() {
    Module.wrapper = ['(function (exports, require, module, __filename, __dirname) { ', '\n});']
    Module.wrap = (source) => Module.wrapper[0] + source + Module.wrapper[1]
    Module.createRequire = createRequire
    Module.builtinModules = BUILTIN_NAMES
    Module.isBuiltin = (request) => builtinName(request) !== null
    Module._cache = cache
    Module._extensions = extensions
    Module._nodeModulePaths = nodeModulesPaths
    Module._resolveFilename = ownResolveFilename
    // No file the runtime runs has a source map.
    Module.findSourceMap = () => undefined
    Module.SourceMap = class SourceMap {}
    Module.Module = Module
    return Module
  }

  // import() for code with no file of its own, `new Function` bodies (Preact's Vite preset keeps a native one that
  // way, to load zimmerframe): package names and paths resolve from `cwd` through require, as Node resolves them for
  // such code from its working folder, and come back as import() gives them (CommonJS as `default` beside its
  // names). URLs go to the engine's own import().
  function importFrom(cwd) {
    const native = engineFunction()('specifier', 'return import(specifier)')
    // An ES module's parent resolves with import()'s conditions (zimmerframe exports only `import`).
    const importer = new Module(path.join(cwd, '__function.mjs'), null)
    importer.esm = true
    const require = makeRequire(importer)
    return (specifier) => {
      const request = String(specifier)
      if (/^(https?|blob|data):/.test(request)) return native(request)
      return Promise.resolve().then(() => {
        const exports = require(request.startsWith('file:') ? decodeURIComponent(new URL(request).pathname) : request)
        return exports?.__esModule ? exports : { ...exports, default: exports }
      })
    }
  }

  return { createRequire, resolveFilename, moduleBuiltin, cache, importFrom }
}

// Big package files whose import( is only ever in strings and comments, checked when the list was made
// (scripts/import-verdicts.mjs): known by their length and a hash of their text, as the loader has it, so their parse
// is skipped. TypeScript's 6 MB _tsc.js took Sucrase's parse 1.9 s on an iPhone 14 Pro, its hash ~50 ms.
const VERDICT_MIN = 64 << 10
function knownUnchanged(source) {
  return source.length >= VERDICT_MIN && UNCHANGED_BY_IMPORTS.has(`${source.length}:${sourceHash(source)}`)
}

// Two 32-bit hashes of a string's characters, as hex: with its length, what tells one text from another here.
export function sourceHash(source) {
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < source.length; i++) {
    const code = source.charCodeAt(i)
    a = Math.imul(a ^ code, 0x9e3779b1)
    b = Math.imul(b ^ code, 0x85ebca77) ^ (b >>> 15)
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')
}

// Whether Sucrase's parse of `source` as script finds an import or export keyword token (not in a string or comment).
export function hasImportTokens(source) {
  const { tokens } = sucraseParse(source, false, false, false)
  for (const token of tokens) if (token.type === TokenType._import || token.type === TokenType._export) return true
  return false
}

// What a module's static requests will read, fetched in the background while it runs (cached.js readAhead), when the
// runtime's transport does that (`hook`: `active()`, whether it's worth looking now, and `send(groups)`): the files each
// request may resolve to, likeliest first. Only a guess from the text, comments and strings included: a wrong one costs
// a fetch nobody waits for, never a wrong answer. The requested files already here (a folder's pack brings its
// neighbours) are looked at in turn, READ_AHEAD_DEPTH deep, so what they will ask for is on its way before they run. A
// .wasm file a module names beside it is fetched too (SWC's 30 MB binary).
const READ_AHEAD = Symbol.for('repogo.readAhead')
const READ_AHEAD_DEPTH = 3
const REQUESTS = /(?:\brequire(?:\.resolve)?\s*\(\s*|\bimport\s*\(\s*|\bfrom\s*|\bimport\s+)(['"])([^'"\n\\]{1,200})\1|(['"])([\w./@-]{1,200}\.wasm)\3/g
const RESOLVE_EXTENSIONS = ['.js', '.json', '.mjs', '.cjs']
const SCRIPT = /\.[cm]?js$/
const readAheadDone = new Set() // folder and request, once each
const readAheadScanned = new Set() // files looked at
const readAheadDecoder = new TextDecoder()
// Once this many modules in a row found nothing to fetch (a reopen, whose store has it all), only every
// READ_AHEAD_SAMPLE-th is looked at, until one finds something again.
const READ_AHEAD_IDLE = 64
const READ_AHEAD_SAMPLE = 16
let readAheadIdle = 0
function readAhead(hook, filename, source) {
  if (!hook || readAheadScanned.has(filename) || !hook.active()) return
  if (readAheadIdle >= READ_AHEAD_IDLE && readAheadIdle++ % READ_AHEAD_SAMPLE) return
  readAheadScanned.add(filename)
  let level = [[filename, source]]
  for (let depth = 0; level.length; depth++) {
    const groups = []
    for (const [file, text] of level) requestGroups(file, text, groups)
    if (!groups.length) return
    const { here, needs } = hook.send(groups)
    if (depth === 0) readAheadIdle = needs ? 0 : readAheadIdle + 1
    if (depth >= READ_AHEAD_DEPTH) return
    level = []
    for (const [file, bytes] of here) {
      if (readAheadScanned.has(file) || !SCRIPT.test(file)) continue
      readAheadScanned.add(file)
      level.push([file, readAheadDecoder.decode(bytes)])
    }
  }
}

function requestGroups(filename, source, groups) {
  const folder = path.dirname(filename)
  for (const match of source.matchAll(REQUESTS)) {
    if (match[4]) {
      if (!match[4].startsWith('/') && !match[4].includes('..')) groups.push([path.resolve(folder, match[4])])
      continue
    }
    const request = match[2]
    if (request.startsWith('#') || request.includes(':') || builtinName(request)) continue
    const relative = request.startsWith('./') || request.startsWith('../') || request === '.' || request === '..'
    if (!relative && request.startsWith('/')) continue
    const once = `${relative ? folder : nodeModulesPaths(folder)[0]}\0${request}`
    if (readAheadDone.has(once)) continue
    readAheadDone.add(once)
    const bases = relative ? [path.resolve(folder, request)] : nodeModulesPaths(folder).map((modules) => `${modules}/${request}`)
    const candidates = []
    const bare = !relative && !request.replace(/^@[^/]+\//, '').includes('/')
    for (const base of bases) {
      if (bare) candidates.push(`${base}/package.json`)
      else candidates.push(...RESOLVE_EXTENSIONS.map((extension) => base + extension), `${base}/index.js`, `${base}/package.json`, base)
    }
    groups.push(candidates)
  }
}

// The node_modules folders a lookup from `folder` tries, nearest first, never inside another node_modules.
function nodeModulesPaths(folder) {
  const paths = []
  const parts = folder.split('/').filter(Boolean)
  for (let end = parts.length; end >= 0; end--) {
    if (parts[end - 1] === 'node_modules') continue
    paths.push('/' + [...parts.slice(0, end), 'node_modules'].join('/'))
  }
  return paths
}

// Where loading modules goes, for REPOGO_MODULE_TIMING: each new module's read, conversion (Sucrase), compile (the
// engine's Function) and run, its own time without the modules it loads, and resolving the requests made while it
// runs. A second after the outermost load ends, one `module-timing` line gives the totals so far and the packages and
// files that took longest, in milliseconds. The page's own setTimeout, so the report doesn't keep a process alive.
function moduleTiming() {
  const now = () => performance.now()
  const kinds = ['read', 'convert', 'compile', 'resolve']
  const totals = { modules: 0, read: 0, convert: 0, compile: 0, resolve: 0, run: 0 }
  const packages = new Map()
  const files = []
  const stack = []
  let entry = null
  let first = null
  let last = null
  let report = null
  const name = (filename) => {
    const at = filename.lastIndexOf('/node_modules/')
    if (at < 0) return '(project)'
    const parts = filename.slice(at + 14).split('/')
    return parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0]
  }
  const round = (ms) => Math.round(ms)
  return {
    time(kind, work) {
      const start = now()
      try {
        return work()
      } finally {
        const spent = now() - start
        totals[kind] += spent
        if (stack.length) stack[stack.length - 1][kind] += spent
      }
    },
    enter(filename) {
      entry ??= filename
      first ??= now()
      const frame = { filename, start: now(), child: 0, read: 0, convert: 0, compile: 0, resolve: 0 }
      stack.push(frame)
      return frame
    },
    leave(frame) {
      last = now()
      const inclusive = last - frame.start
      stack.pop()
      if (stack.length) stack[stack.length - 1].child += inclusive
      const run = inclusive - frame.child - kinds.reduce((sum, kind) => sum + frame[kind], 0)
      totals.modules++
      totals.run += run
      const own = { read: frame.read, convert: frame.convert, compile: frame.compile, run, resolve: frame.resolve }
      const row = packages.get(name(frame.filename)) ?? { modules: 0, read: 0, convert: 0, compile: 0, run: 0, resolve: 0 }
      row.modules++
      for (const key in own) row[key] += own[key]
      packages.set(name(frame.filename), row)
      files.push([frame.filename, own.read + own.convert + own.compile + own.run + own.resolve, own])
      if (stack.length) return
      globalThis.clearTimeout(report)
      report = globalThis.setTimeout(() => {
        const total = (row) => row.read + row.convert + row.compile + row.run + row.resolve
        const top = [...packages].sort((a, b) => total(b[1]) - total(a[1])).slice(0, 15)
          .map(([key, row]) => [key, row.modules, round(row.read), round(row.convert), round(row.compile), round(row.run), round(row.resolve)])
        const slowest = [...files].sort((a, b) => b[1] - a[1]).slice(0, 10)
          .map(([filename, , own]) => [filename.replace(/^.*\/node_modules\//, ''), round(own.read), round(own.convert), round(own.compile), round(own.run), round(own.resolve)])
        console.log(`module-timing ${JSON.stringify({ entry, spanMS: round(last - first), modules: totals.modules,
          readMS: round(totals.read), convertMS: round(totals.convert), compileMS: round(totals.compile), runMS: round(totals.run),
          resolveMS: round(totals.resolve), columns: 'name, [modules,] read, convert, compile, run, resolve', packages: top, files: slowest })}`)
      }, 1000)
    },
  }
}

// `@scope/name/sub/path` → [`@scope/name`, `./sub/path`]; `name` → [`name`, `.`].
function splitPackage(request) {
  const parts = request.split('/')
  const length = request.startsWith('@') ? 2 : 1
  const rest = parts.slice(length).join('/')
  return [parts.slice(0, length).join('/'), rest ? `./${rest}` : '.']
}

// Node's PATTERN_KEY_COMPARE: the longer prefix before `*` wins, then the longer pattern.
function comparePatterns(a, b) {
  const aStar = a.indexOf('*')
  const bStar = b.indexOf('*')
  if (aStar !== bStar) return bStar - aStar
  return b.length - a.length
}

function notFound(request, parent) {
  const error = new Error(`Cannot find module '${request}'${parent ? `\nRequire stack:\n- ${parent.filename}` : ''}`)
  error.code = 'MODULE_NOT_FOUND'
  return error
}

function packageError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}
