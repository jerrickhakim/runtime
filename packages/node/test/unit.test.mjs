// fs.js under Node with an in-memory transport: argument handling, paths and errors, no server.
import assert from 'node:assert/strict'
import { createSubstitutes, goFS } from '../src/natives.js'
import { installIterableBodies, installStreamIteration } from '../src/runtime.js'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import nodeFS from 'node:fs'
import os from 'node:os'
import { createRequire } from 'node:module'
import nodePath from 'node:path'
import nodeURL from 'node:url'
import { runInNewContext } from 'node:vm'
import * as nodeWebStreams from 'node:stream/web'
import { cached, packageOf } from '../src/cached.js'
import { createFS, resolve, Stats, Dirent } from '../src/fs.js'
import { attachNextWS, createRuntime, functionWithImports } from '../src/runtime.js'
import { createHTTP } from '../src/http.js'
import { Buffer as RuntimeBuffer } from '../src/buffer.js'
import { nextAtRoot, ROLLDOWN_INITIAL_PAGES } from '../src/module.js'
import { v8Stack } from '../src/stack.js'
import { macOpenFlags } from '../src/wasi.js'
import { memory } from '../src/memory.js'
import { files as suppliedFiles } from '../src/files.js'
import { mountAt } from '../src/mount.js'
import { addToPackageJSON, install, parseLoose } from '../src/install.js'
import { isOtherSite, outbound } from '../src/outbound.js'

test('HTTP preserves bytes when a producer reuses its buffer after write completes', async () => {
  const http = createHTTP()
  const server = http.module.createServer((request, response) => {
    const chunk = RuntimeBuffer.from('first')
    response.write(chunk, () => {
      chunk.write('other')
      response.end(chunk)
    })
  })
  const response = await http.dispatch(server, { url: '/' })
  assert.equal(response.body.toString(), 'firstother')
})

test('HTTP answers an empty statusMessage with the status\'s own text, as Node does (Next sets it to "")', async () => {
  const http = createHTTP()
  const server = http.module.createServer((request, response) => {
    response.statusCode = 201
    response.statusMessage = ''
    response.end()
  })
  assert.equal((await http.dispatch(server, { url: '/' })).statusText, 'Created')
})

test('HTTP gives a request with a body the Content-Length a browser leaves out', async () => {
  const http = createHTTP()
  const server = http.module.createServer((request, response) => response.end(String(request.headers['content-length'])))
  const body = new TextEncoder().encode('{"text":"hi"}')
  const answer = async (headers) => (await http.dispatch(server, { method: 'POST', url: '/', headers, body })).body.toString()
  assert.equal(await answer({ 'content-type': 'application/json' }), '13')
  assert.equal(await answer({ 'Content-Length': '13' }), '13')
  assert.equal(await answer({ 'transfer-encoding': 'chunked' }), 'undefined')
})

test('work a request leaves running in an async run keeps its stores while the next request runs', async () => {
  // Next 16.4's dev validation: in its console storage's run, it waits for the response's finish and a
  // setImmediate (a timer here: the runtime's immediates don't keep Node alive), then reads its WorkStore while
  // the browser fetches the page's chunks.
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/' })
  const { AsyncLocalStorage } = runtime.require('async_hooks')
  const work = new AsyncLocalStorage()
  const console = new AsyncLocalStorage()
  let nextRequest
  const nextStarted = new Promise((resolve) => (nextRequest = resolve))
  const seen = []
  let validated
  const server = runtime.require('http').createServer((request, response) => {
    nextRequest()
    seen.push(work.getStore())
    work.run({ url: request.url }, () => {
      response.end('ok')
      if (request.url !== '/page') return seen.push(work.getStore())
      validated = console.run({ dim: true }, async () => {
        await new Promise((resolve) => response.on('finish', resolve))
        await new Promise((resolve) => setTimeout(resolve))
        const before = work.getStore()
        await runtime.http.dispatch(server, { url: '/chunk.js' })
        return [before, work.getStore()]
      })
    })
  })
  await runtime.http.dispatch(server, { url: '/page' })
  assert.deepEqual(await validated, [{ url: '/page' }, { url: '/chunk.js' }])
  await nextStarted
  // The chunk's request sees the page's pinned store until it runs its own, which lingers after it, newer than the pin.
  assert.deepEqual(seen.slice(1), [{ url: '/page' }, { url: '/chunk.js' }])
})

const files = {
  '/src/index.js': 'export default 1\n',
  // An ES module's default import of CommonJS marked __esModule: shiki 0.11 (no `default`, no "import" condition), whose
  // import is its whole exports in Node, and a dual package, whose import loads its ES build, as in Node.
  '/interop/config.mjs': "import shiki from 'cjs-only'; import dual from 'dual'; import * as all from 'cjs-only'; export default { shiki, dual, all }\n",
  '/interop/node_modules/cjs-only/package.json': '{"name":"cjs-only","main":"index.js"}',
  '/interop/node_modules/cjs-only/index.js': 'Object.defineProperty(exports, "__esModule", { value: true }); exports.getHighlighter = () => "hl"\n',
  '/interop/node_modules/dual/package.json': '{"name":"dual","exports":{"import":"./index.mjs","require":"./index.js"}}',
  '/interop/node_modules/dual/index.js': 'Object.defineProperty(exports, "__esModule", { value: true }); exports.default = "dual default"\n',
  '/interop/node_modules/dual/index.mjs': 'export default "dual default"\n',
  '/bytes.bin': '\x00\xff',
  // An ES module package importing one that only exports for `import` (@emulators/adapter-next and core).
  '/app/main.cjs': "module.exports = require('adapter').answer\n",
  // TypeScript requiring TypeScript by an extensionless path (@example/docs/src/next/index.ts → ../module-path).
  '/app/ts/entry.ts': "const helper: number = require('./helper'); module.exports = helper\n",
  '/app/ts/helper.ts': "module.exports = 7 as number\n",
  '/app/ts/plain.js': "module.exports = require('./helper')\n",
  '/app/plain.cjs': "require('core')\n",
  '/app/next-url.cjs': `const value = require('url'); const imported = value && value.__esModule ? value : { default: value }; module.exports = path => imported.default.parse(path, true);`,
  '/app/og-generator.mjs': `
    export function* layout() {
      let [left, top] = yield, label = "yield, untouched";
      yield, yield;
      return { left, top, label };
    }
    export function* delegated() { return yield* [42]; }
  `,
  '/app/node_modules/adapter/package.json': '{"type":"module","exports":{".":{"import":"./index.js","default":"./index.js"}}}',
  '/app/node_modules/adapter/index.js': "import { value } from 'core'\nexport const answer = value + 1\n",
  '/app/node_modules/core/package.json': '{"type":"module","exports":{".":{"import":"./index.js"}}}',
  '/app/node_modules/core/index.js': 'export const value = 41\n',
  // A NestJS-like project: its tsconfig turns on decorators, so its TypeScript compiles with its own `typescript`
  // (here a stand-in that reports what it was asked), and its packages' TypeScript still goes through Sucrase.
  '/app/nest/tsconfig.json': '{\n  // Nest\'s\n  "compilerOptions": { "experimentalDecorators": true, "emitDecoratorMetadata": true, "module": "NodeNext" }\n}\n',
  '/app/nest/src/main.ts': "@Module() class App {}\n",
  '/app/nest/node_modules/typescript/package.json': '{"main":"index.js"}',
  '/app/nest/node_modules/typescript/index.js': `
    exports.ModuleKind = { CommonJS: 1 }
    exports.ScriptTarget = { ES2022: 9 }
    exports.parseConfigFileTextToJson = (file, text) => ({ config: JSON.parse(text.replace(/\\/\\/.*/g, '')) })
    exports.convertCompilerOptionsFromJson = (options) => ({ options })
    exports.transpileModule = (source, { fileName, compilerOptions }) =>
      ({ outputText: 'module.exports = ' + JSON.stringify({ fileName, compilerOptions, source }) })
  `,
  '/app/nest/node_modules/plain/package.json': '{"main":"index.ts"}',
  '/app/nest/node_modules/plain/index.ts': 'module.exports = 3 as number\n',
}
const folders = new Set(['/', '/src', '/app', '/app/node_modules', '/app/node_modules/adapter', '/app/node_modules/core',
  '/app/nest', '/app/nest/src', '/app/nest/node_modules', '/app/nest/node_modules/typescript', '/app/nest/node_modules/plain',
  '/interop', '/interop/node_modules', '/interop/node_modules/cjs-only', '/interop/node_modules/dual'])

// Answers as NodeFS.swift does, from `files` and `folders`.
function answer(op, path) {
  const ok = (value) => ({ status: 200, body: new TextEncoder().encode(JSON.stringify(value)) })
  const fail = (code) => ({ status: 404, body: new TextEncoder().encode(JSON.stringify({ code })) })
  const isFile = path in files
  if (!isFile && !folders.has(path)) return fail('ENOENT')
  if (op === 'stat' || op === 'lstat') return ok({ mode: isFile ? 0o100644 : 0o040755, size: isFile ? files[path].length : 64, mtimeMs: 1000 })
  if (op === 'realpath') return ok({ path })
  if (op === 'readdir') {
    if (isFile) return fail('ENOTDIR')
    const names = [...Object.keys(files), ...folders].filter((p) => p !== path && p.slice(0, p.lastIndexOf('/') || 1) === path)
    return ok(names.map((p) => ({ name: p.slice(p.lastIndexOf('/') + 1), type: p in files ? 'file' : 'directory' })))
  }
  if (op === 'read') return isFile ? { status: 200, body: Uint8Array.from(files[path], (c) => c.charCodeAt(0)) } : fail('EISDIR')
  throw new Error(`unknown op ${op}`)
}

const calls = []
const fs = createFS({
  send: (op, path) => (calls.push([op, path]), answer(op, path)),
  sendAsync: async (op, path) => answer(op, path),
  cwd: () => '/src',
})

test('paths resolve from cwd and stop at the root', () => {
  assert.equal(resolve('/src', 'a/../b.js'), '/src/b.js')
  assert.equal(resolve('/src', '../../..'), '/')
  assert.equal(resolve('/', '/a//b/./c/'), '/a/b/c')
  calls.length = 0
  fs.statSync('index.js')
  assert.deepEqual(calls, [['stat', '/src/index.js']])
})

test('paths may be URLs and bytes', () => {
  assert.equal(fs.readFileSync(new URL('file:///src/index.js'), 'utf8'), 'export default 1\n')
  assert.equal(fs.readFileSync(new TextEncoder().encode('/src/index.js'), 'utf8'), 'export default 1\n')
  assert.throws(() => fs.readFileSync(42), { code: 'ERR_INVALID_ARG_TYPE' })
})

test('readFileSync answers bytes, utf8 or latin1', () => {
  assert.deepEqual(Array.from(fs.readFileSync('/bytes.bin')), [0, 255])
  assert.equal(fs.readFileSync('/bytes.bin', { encoding: 'latin1' }), '\x00\xff')
  assert.throws(() => fs.readFileSync('/bytes.bin', 'nope'), { code: 'ERR_INVALID_ARG_VALUE' })
})

test('errors carry Node\'s code, errno, syscall and the path as given', () => {
  assert.throws(() => fs.readFileSync('missing.js'), {
    code: 'ENOENT', errno: -2, syscall: 'open', path: 'missing.js',
    message: "ENOENT: no such file or directory, open 'missing.js'",
  })
  assert.throws(() => fs.readFileSync('/src'), { code: 'EISDIR', syscall: 'read', message: 'EISDIR: illegal operation on a directory, read' })
  assert.equal(fs.statSync('/nope', { throwIfNoEntry: false }), undefined)
  assert.equal(fs.existsSync('/nope'), false)
  assert.equal(fs.existsSync('/src'), true)
})

test('readdir answers names or dirents', () => {
  assert.deepEqual(fs.readdirSync('/src'), ['index.js'])
  const [entry] = fs.readdirSync('/src', { withFileTypes: true })
  assert.deepEqual([entry.name, entry.parentPath, entry.isFile(), entry.isDirectory()], ['index.js', '/src', true, false])
})

test('callbacks and promises take the async transport', async () => {
  assert.equal(await fs.promises.readFile('/src/index.js', 'utf8'), 'export default 1\n')
  await assert.rejects(fs.promises.stat('/nope'), { code: 'ENOENT', syscall: 'stat' })
  const stats = await new Promise((resolve, reject) => fs.stat('/src', (error, value) => (error ? reject(error) : resolve(value))))
  assert.equal(stats.isDirectory(), true)
  assert.equal(stats.mtime.getTime(), 1000)
})

test('a file\'s package is its innermost node_modules folder', () => {
  assert.equal(packageOf('/node_modules/react/index.js'), '/node_modules/react')
  assert.equal(packageOf('/node_modules/@next/env/dist/index.js'), '/node_modules/@next/env')
  assert.equal(packageOf('/node_modules/a/node_modules/b/lib/x.js'), '/node_modules/a/node_modules/b')
  assert.equal(packageOf('/node_modules/.package-lock.json'), null)
  assert.equal(packageOf('/src/index.js'), null)
})

test('Module._resolveFilename resolves from a made-up parent\'s filename, as Next\'s resolveFrom calls it', () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/' })
  const Module = runtime.require('module')
  assert.equal(Module._resolveFilename('./main.cjs', { id: '/app/noop.js', filename: '/app/noop.js', paths: Module._nodeModulePaths('/app') }), '/app/main.cjs')
})

test("code handed to Module#_compile with ES module syntax runs as CommonJS, __dirname kept, as Next's requireFromString needs it", () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/' })
  const Module = runtime.require('module')
  // What the WebAssembly SWC gives back for a next.config.ts asked for as CommonJS: `export default` left in place.
  const module = new Module('/app/next.config.compiled.js')
  module._compile('const nextConfig = { turbopack: { root: __dirname } };\nexport default nextConfig;\n', '/app/next.config.compiled.js')
  assert.equal(module.exports.__esModule, true)
  assert.deepEqual(module.exports.default, { turbopack: { root: '/app' } })
  // Code without ES module syntax runs as it is, and other errors stand.
  const plain = new Module('/app/plain.js')
  plain._compile('module.exports = __filename', '/app/plain.js')
  assert.equal(plain.exports, '/app/plain.js')
  assert.throws(() => new Module('/app/bad.js')._compile('let x = ;', '/app/bad.js'), SyntaxError)
})

test("an ES module's default import of CommonJS marked __esModule is its whole exports, as in Node, unless the package has an ES build", () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/interop' })
  const { shiki, dual, all } = runtime.require('/interop/config.mjs').default
  assert.equal(shiki.getHighlighter(), 'hl')
  assert.equal(dual, 'dual default')
  assert.equal(all.default.getHighlighter(), 'hl')
  assert.equal(all.getHighlighter(), 'hl')
})

test("an ES module that names its own Symbol (d3-shape's) still imports CommonJS: the interop reads no global", () => {
  const runtime = createRuntime({ ...suppliedFiles({
    'node_modules/lib/package.json': '{"name":"lib","main":"index.js"}',
    'node_modules/lib/index.js': 'exports.size = 7',
    'shape.mjs': "import lib from 'lib'\nexport default function Symbol() { return lib.size }",
  }), cwd: '/' })
  assert.equal(runtime.require('/shape.mjs').default(), 7)
})

test("an ES module without semicolons exports by destructuring after another export (colorette's)", () => {
  const runtime = createRuntime({ ...suppliedFiles({
    'colors.mjs': 'export const make = () => ({ bold: (s) => `*${s}*` })\nexport const {\n  bold,\n} = make()\n',
  }), cwd: '/' })
  assert.equal(runtime.require('/colors.mjs').bold('x'), '*x*')
})

test("process.report answers as Darwin's does, with no C library named (detect-libc asks it)", () => {
  const { process } = createRuntime({ ...suppliedFiles({}), cwd: '/' })
  const report = process.report.getReport()
  assert.equal(report.header.osName, 'Darwin')
  assert.equal(report.header.glibcVersionRuntime, undefined)
  assert.deepEqual(report.sharedObjects, [])
})

test("worker_threads' BroadcastChannel can be unref'd, as Node's can", () => {
  const { BroadcastChannel } = createRuntime({ ...suppliedFiles({}), cwd: '/' }).require('worker_threads')
  const channel = new BroadcastChannel('test')
  assert.equal(channel.unref(), channel)
  assert.equal(channel.ref(), channel)
  channel.close()
})

test('Next 14.2 tries its WebAssembly SWC first, where Next 15+ keeps its own order', () => {
  const next14 = 'const shouldLoadWasmFallbackFirst = !disableWasmFallback && unsupportedPlatform && useWasmBinary || isWebContainer;'
  const next16 = 'const shouldLoadWasmFallbackFirst = !disableWasmFallback && useWasmBinary || unsupportedPlatform || isWebContainer;'
  const file = '/node_modules/next/dist/build/swc/index.js'
  assert.equal(nextAtRoot(file, next14), 'const shouldLoadWasmFallbackFirst = !disableWasmFallback;')
  assert.equal(nextAtRoot(file, next16), next16)
  assert.equal(nextAtRoot('/node_modules/other/dist/build/swc/index.js', next14), next14)
})

test("require('stream') is Node's legacy Stream, which readable-stream 2 and 3 subclass and call as their Stream", () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/' })
  const stream = runtime.require('stream')
  assert.equal(stream, stream.Stream)
  assert.equal(typeof stream.Readable, 'function')
  assert.ok(new stream.Readable({ read() {} }) instanceof stream)
  // readable-stream 3's Readable, in short: its own state, then `Stream.call(this)`, which must not replace it.
  function Old() { this._readableState = { pipesCount: 0 }; stream.call(this) }
  Object.setPrototypeOf(Old.prototype, stream.prototype)
  const old = new Old()
  old._readableState.pipesCount += 1
  assert.equal(old._readableState.pipesCount, 1)
})

test('a TypeScript file finds TypeScript by an extensionless path, and JavaScript keeps Node\'s rules', () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/app' })
  assert.equal(runtime.require('/app/ts/entry.ts'), 7)
  assert.throws(() => runtime.require('/app/ts/plain.js'), { code: 'MODULE_NOT_FOUND' })
})

test('a project whose tsconfig turns on experimentalDecorators compiles its own TypeScript with its typescript', () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/app/nest' })
  const { fileName, compilerOptions, source } = runtime.require('/app/nest/src/main.ts')
  assert.equal(fileName, '/app/nest/src/main.ts')
  assert.equal(source, '@Module() class App {}\n')
  assert.deepEqual(compilerOptions, { experimentalDecorators: true, emitDecoratorMetadata: true, module: 1, target: 9,
    esModuleInterop: true, sourceMap: false, inlineSourceMap: false, declaration: false, noEmit: false })
  assert.equal(runtime.require('/app/nest/node_modules/plain/index.ts'), 3)
})

test('an ES module\'s imports resolve with the import condition', () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/app' })
  assert.equal(runtime.require('/app/main.cjs'), 42)
  // CommonJS still can't require it, as in Node.
  assert.throws(() => runtime.require('/app/plain.cjs'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
})

// Satori in Next's bundled @vercel/og uses bare yield before a declarator comma.
test('OG generator syntax loads as ESM without changing yield behavior', () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/app' })
  const { layout, delegated } = runtime.require('/app/og-generator.mjs')
  const generator = layout()
  assert.deepEqual(generator.next(), { value: undefined, done: false })
  assert.deepEqual(generator.next([12, 34]), { value: undefined, done: false })
  assert.deepEqual(generator.next(), { value: undefined, done: false })
  assert.deepEqual(generator.next(), { value: { left: 12, top: 34, label: 'yield, untouched' }, done: true })
  const other = delegated()
  assert.deepEqual(other.next(), { value: 42, done: false })
  assert.deepEqual(other.next(), { value: undefined, done: true })
})

// @effect-ts/core exports ahead of its declarations (`export { branch as choose }; const branch = …`), which
// Sucrase's in-place `exports.choose = branch` read before the const was initialized. The same modules run under
// Node's own ESM loader and the runtime, and must agree.
test('a local export clause is a live binding, as Node binds it, wherever its declaration is', async () => {
  const modules = {
    'state.mjs': [
      'export { count, bump, swap, iterate, increment, label as "string name", count as default }',
      'function bump() { count = count + 1 }',
      'function swap(next) { [count] = [next] }',
      'function iterate(values) { for (count of values); }',
      'function increment() { count++ }',
      'let count = 0',
      'const label = "named by a string"',
    ].join('\n'),
    'main.mjs': [
      'import value, { count, bump, swap, iterate, increment } from "./state.mjs"',
      'import * as state from "./state.mjs"',
      'const seen = [count, value]',
      'bump(); seen.push(count); swap(10); seen.push(count); iterate([20, 30]); seen.push(count)',
      'increment(); seen.push(count, value)',
      'export const result = { seen, string: state["string name"], names: Object.keys(state).sort() }',
    ].join('\n'),
    // A cycle reads `cycle.mjs`'s exports while it is still evaluating: its function is there, its const is not.
    'cycle.mjs': 'export { hoisted, early }\nimport { seen } from "./reader.mjs"\nfunction hoisted() { return "hoisted" }\nconst early = 1\nexport const result = seen',
    'reader.mjs': 'import { hoisted, early } from "./cycle.mjs"\nlet error = null\ntry { early } catch (caught) { error = caught.constructor.name }\nexport const seen = { called: hoisted(), error }',
    // @effect-ts/core/_mjs/Async: `export *` from a module imported earlier, and an export of its own by a name the
    // star also has. The module's own wins.
    'base.mjs': 'export const either = "base"\nexport const other = "other"',
    // vfile's `export {default as proc} from 'process'`: a builtin's or CommonJS module's default is its exports.
    'common.cjs': 'module.exports = { value: 1 }',
    'esm-default.mjs': 'export default "esm default"',
    'defaults.mjs': 'export { default as proc } from "node:process"\nexport { default as common } from "./common.cjs"\nexport { default as esm } from "./esm-default.mjs"',
    'uses-defaults.mjs': 'import { proc, common, esm } from "./defaults.mjs"\nexport const result = { cwd: typeof proc.cwd, common, esm }',
    // @contentlayer2/core: its index re-exports getConfig before ArtifactsDir; getConfig imports ArtifactsDir back from
    // the index, still running, and uses it at once. ArtifactsDir has run already (dotpkg imported it).
    'cl-index.mjs': 'export * from "./cl-dotpkg.mjs"\nexport * from "./cl-get-config.mjs"\nexport * from "./cl-artifacts.mjs"',
    'cl-dotpkg.mjs': 'import { ArtifactsDir } from "./cl-artifacts.mjs"\nexport const dotpkg = typeof ArtifactsDir',
    'cl-artifacts.mjs': 'export * as ArtifactsDir from "./cl-artifacts-inner.mjs"',
    'cl-artifacts-inner.mjs': 'export const mkdirCache = "cache"',
    'cl-get-config.mjs': 'import { ArtifactsDir } from "./cl-index.mjs"\nexport const made = ArtifactsDir.mkdirCache',
    'cl-entry.mjs': 'import { made, dotpkg, ArtifactsDir } from "./cl-index.mjs"\nexport const result = { made, dotpkg, inner: ArtifactsDir.mkdirCache }',
    // unified 11: `unified` is a function made into its Processor, without Function.prototype's call.
    'callable.mjs': 'const apply = function () { return "called" }\nObject.setPrototypeOf(apply, { hello: () => "hi" })\nexport const make = apply',
    'calls-callable.mjs': 'import { make } from "./callable.mjs"\nexport const result = { called: make(), hello: make.hello(), call: typeof make.call }',
    'star.mjs': 'import * as base from "./base.mjs"\nexport const either = "own"\nexport * from "./base.mjs"\nimport * as self from "./star.mjs"\nexport const result = { either: self.either, other: self.other, base: base.either }',
  }
  const folder = nodeFS.mkdtempSync(nodePath.join(os.tmpdir(), 'esm-live-'))
  try {
    for (const [name, source] of Object.entries(modules)) nodeFS.writeFileSync(nodePath.join(folder, name), source)
    const runtime = createRuntime({ ...suppliedFiles(modules), cwd: '/' })
    for (const entry of ['main.mjs', 'cycle.mjs', 'star.mjs', 'uses-defaults.mjs', 'cl-entry.mjs', 'calls-callable.mjs']) {
      const native = (await import(nodeURL.pathToFileURL(nodePath.join(folder, entry)).href)).result
      const ours = (await runtime.modules.importFrom('/')(`/${entry}`)).result
      assert.deepEqual(ours, native, entry)
    }
    assert.deepEqual((await import(nodeURL.pathToFileURL(nodePath.join(folder, 'main.mjs')).href)).result.seen, [0, 0, 1, 10, 30, 31, 31])
    assert.deepEqual((await import(nodeURL.pathToFileURL(nodePath.join(folder, 'cycle.mjs')).href)).result, { called: 'hoisted', error: 'ReferenceError' })
  } finally {
    nodeFS.rmSync(folder, { recursive: true, force: true })
  }
})

test('a re-exported import is live and wins over `export *`; an alias of `export let` follows it', () => {
  const runtime = createRuntime({ ...suppliedFiles({
    'source.mjs': 'export let value = 1\nexport { value as alias }\nexport function set(next) { value = next }',
    'again.mjs': 'import { value, set } from "./source.mjs"\nexport { value, set }\nexport * from "./source.mjs"',
  }), cwd: '/' })
  const again = runtime.createRequire('/probe.cjs')('./again.mjs')
  const source = runtime.createRequire('/probe.cjs')('./source.mjs')
  assert.equal(again.value, 1)
  again.set(2)
  assert.deepEqual([source.value, source.alias, again.alias], [2, 2, 2])
})

// Next 15 imports url through its CommonJS default wrapper before routing a request.
test('Next URL imports parse request paths with Node query semantics', () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/app' })
  const parse = runtime.require('/app/next-url.cjs')
  const url = runtime.require('node:url')
  assert.equal(url, runtime.require('url'))
  for (const path of ['/', '/api/items?tag=a&tag=b&q=hello+world', '/p?filter[x]=1&__proto__=safe',
    '/a%2Fb?bad=%FF#part', 'https://user:pass@example.com:8080/a?x=1', '//example.com/path?x=1']) {
    assert.deepEqual({ ...parse(path) }, { ...nodeURL.parse(path, true) })
    assert.deepEqual({ ...new url.Url().parse(path, true) }, { ...nodeURL.parse(path, true) })
  }
  const parts = { pathname: '/search', query: { tag: ['a', 'b'], q: 'hello world', nested: { x: 1 } } }
  assert.equal(url.format(parts), nodeURL.format(parts))
  assert.equal(url.resolve('https://example.com/a/b', '../c?x=1'), nodeURL.resolve('https://example.com/a/b', '../c?x=1'))
  assert.equal(url.URL, URL)
})

test('stream/web exposes the constructors Next imports and supports BYOB reads', async () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/app' })
  const web = runtime.require('stream/web')
  for (const name of Object.keys(nodeWebStreams).filter(name => name !== 'default')) {
    assert.equal(web[name], globalThis[name], name)
    assert.equal(typeof web[name], 'function', name)
  }
  const stream = new web.ReadableStream({ type: 'bytes', start(controller) {
    assert.ok(controller instanceof web.ReadableByteStreamController)
    controller.enqueue(new Uint8Array([1, 2, 3]))
    controller.close()
  } })
  const reader = stream.getReader({ mode: 'byob' })
  assert.ok(reader instanceof web.ReadableStreamBYOBReader)
  const result = await reader.read(new Uint8Array(8))
  assert.deepEqual(Array.from(result.value), [1, 2, 3])
  reader.releaseLock()
})

test('Next worker only stops background errors reaching the host when process listeners handle them', () => {
  // Register the worker's own handlers in a separate global, without starting a server.
  const worker = nodeFS.readFileSync(new URL('../app/worker.js', import.meta.url), 'utf8')
    .replace(/^import \{[^}]+\} from .+$/gm, '').replaceAll('import.meta.url', '""')
  const events = new EventTarget()
  const app = createRuntime(suppliedFiles({}))
  runInNewContext(worker + '\nruntime = app', {
    app, addEventListener: events.addEventListener.bind(events), lifecycle: () => ({}), opfsStore: () => ({}),
  })
  const error = new Error('background validation')
  const dispatch = () => events.dispatchEvent(Object.assign(new Event('error', { cancelable: true }), { error }))
  const seen = []
  app.process.once('uncaughtException', value => seen.push(value))
  assert.equal(dispatch(), false)
  assert.deepEqual(seen, [error])
  assert.equal(dispatch(), true)
  app.process.once('unhandledRejection', value => seen.push(value))
  assert.equal(events.dispatchEvent(Object.assign(new Event('unhandledrejection', { cancelable: true }), { reason: error })), false)
  assert.deepEqual(seen, [error, error])
})

test('vm.compileFunction evaluates Next manifests with the supplied globalThis and process', () => {
  const vm = createRuntime(suppliedFiles({})).require('node:vm')
  const manifest = {}
  const register = vm.compileFunction('globalThis.__RSC_MANIFEST = { page: process.env.NEXT_DEPLOYMENT_ID }',
    ['globalThis', 'process'], { filename: '/page_client-reference-manifest.js' })
  const before = globalThis.__RSC_MANIFEST
  register(manifest, { env: { NEXT_DEPLOYMENT_ID: 'example' } })
  assert.deepEqual(manifest.__RSC_MANIFEST, { page: 'example' })
  assert.equal(globalThis.__RSC_MANIFEST, before)
  assert.equal(vm.compileFunction('return 42')(), 42)
  assert.throws(() => vm.compileFunction('return 1', [], { parsingContext: {} }), /custom context/)
})

test('VM script functions persist for middleware without escaping their context', () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/app' })
  const vm = runtime.require('vm')
  const context = vm.createContext({ calls: [] })
  vm.runInContext(`
    addEventListener('early', 1);
    function addEventListener(type, value) { calls.push([type, value]); }
    function removeEventListener(type) { self.calls = calls.filter(call => call[0] !== type); }
  `, context)
  assert.equal(typeof context.addEventListener, 'function')
  context.addEventListener('error', 2)
  assert.deepEqual(context.calls, [['early', 1], ['error', 2]])
  vm.runInContext("removeEventListener('early')", context)
  assert.deepEqual(context.calls, [['error', 2]])
  assert.equal(vm.runInContext('calls.length', context), 1)
  assert.equal(vm.createContext({}).addEventListener, undefined)
  assert.equal(vm.runInContext(`'use strict'; function strictFunction() { return this; } (0, strictFunction)()`, context), undefined)
})

test('assert is callable for Edge Runtime response validation', () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/app' })
  const check = runtime.require('assert')
  check(true)
  assert.throws(() => check(false), { code: 'ERR_ASSERTION' })
  check.equal(1, '1')
  assert.throws(() => runtime.require('assert/strict').equal(1, '1'), { code: 'ERR_ASSERTION' })
})

test('runtime initializes in a worker without a preexisting process global', () => {
  const runtimeURL = new URL('../src/runtime.js', import.meta.url).href
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    const saved = globalThis.process;
    delete globalThis.process;
    const runtime = await import(${JSON.stringify(runtimeURL)});
    if (!globalThis.process?.nextTick || typeof runtime.createRuntime !== 'function') throw Error('Missing bootstrap');
    globalThis.process = saved;
  `])
})

test('VM chunks share the middleware registry and global var bindings', () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/app' })
  const vm = runtime.require('vm')
  const context = vm.createContext({})
  vm.runInContext(`var _ENTRIES = {}; var unused; if (true) { var count = 1; }
    for (var i = 0; i < 2; i++) count++;
    var { value: extracted } = { value: 42 };
    (() => { var hidden = 'local'; _ENTRIES.middleware_instrumentation = { register: () => extracted }; })();`, context)
  vm.runInContext(`var _ENTRIES; _ENTRIES.middleware = { value: _ENTRIES.middleware_instrumentation.register() };`, context)
  assert.equal(context._ENTRIES.middleware.value, 42)
  assert.equal(context.count, 3)
  assert.equal(context.i, 2)
  assert.equal(Object.hasOwn(context, 'unused'), true)
  assert.equal(Object.hasOwn(context, 'hidden'), false)
  assert.equal(vm.runInContext('_ENTRIES.middleware.value', context), 42)
  assert.equal(vm.createContext({})._ENTRIES, undefined)
})

test('VM global membership does not invent Next instrumentation entries', () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/app' })
  const vm = runtime.require('vm')
  const context = vm.createContext({})
  assert.equal(vm.runInContext("'_ENTRIES' in globalThis && _ENTRIES.middleware_instrumentation", context), false)
  assert.equal(vm.runInContext("'Object' in globalThis", context), true)
  vm.runInContext('globalThis._ENTRIES = { middleware_instrumentation: 42 }', context)
  assert.equal(vm.runInContext("'_ENTRIES' in globalThis && _ENTRIES.middleware_instrumentation", context), 42)
})

test('Module.wrap supports Tailwind config evaluation with CommonJS arguments', () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/app' })
  const Module = runtime.require('module')
  const vm = runtime.require('vm')
  const module = { exports: {} }
  const code = Module.wrap('exports.path = require("path").join(__dirname, "theme"); module.exports.file = __filename;')
  const compiled = new vm.Script(code).runInThisContext()
  compiled(module.exports, runtime.require, module, '/app/tailwind.config.ts', '/app')
  assert.deepEqual(module.exports, { path: '/app/theme', file: '/app/tailwind.config.ts' })
  assert.equal(Module.Module.wrap, Module.wrap)
})

test('filesystem entries expose every type predicate required by static Tailwind globs', () => {
  const kinds = [ ['isFile', 0o100000, 'file'], ['isDirectory', 0o040000, 'directory'],
    ['isSymbolicLink', 0o120000, 'symlink'], ['isBlockDevice', 0o060000, 'block'],
    ['isCharacterDevice', 0o020000, 'character'], ['isFIFO', 0o010000, 'fifo'], ['isSocket', 0o140000, 'socket'] ]
  for (const [expected, mode, type] of kinds) {
    const stats = new Stats({ mode: mode | 0o644, size: 0, mtimeMs: 0 })
    const dirent = new Dirent('entry', type, '/')
    // @nodelib/fs.scandir binds all seven methods even for an ordinary file.
    const copied = Object.fromEntries(kinds.map(([method]) => [method, stats[method].bind(stats)]))
    for (const [method] of kinds) {
      assert.equal(copied[method](), method === expected)
      assert.equal(dirent[method](), method === expected)
    }
  }
})

test('Buffer reads and writes base64url as Node does', () => {
  const bytes = Uint8Array.from({ length: 64 }, (_, index) => (index * 37 + 250) % 256)
  const encoded = Buffer.from(bytes).toString('base64url')
  assert.equal(RuntimeBuffer.from(bytes).toString('base64url'), encoded)
  assert.deepEqual([...RuntimeBuffer.from(encoded, 'base64url')], [...bytes])
  assert.equal(RuntimeBuffer.byteLength(encoded, 'base64url'), Buffer.byteLength(encoded, 'base64url'))
  assert.equal(RuntimeBuffer.from(bytes).toString('base64url', 3, 20), Buffer.from(bytes).toString('base64url', 3, 20))
  const written = RuntimeBuffer.alloc(64)
  assert.equal(written.write(encoded, 'base64url'), 64)
  assert.deepEqual([...written], [...bytes])
  assert.ok(RuntimeBuffer.isEncoding('base64url') && RuntimeBuffer.isEncoding('utf8') && !RuntimeBuffer.isEncoding('nope'))
})

test('Next compilers wait for the first Contentlayer result and keep watching for edits', async () => {
  const file = '/node_modules/next-contentlayer2/dist/plugin.js'
  const runtime = createRuntime(suppliedFiles({ [file]: `
    const S = { tap: fn => fn }, E = { fold: (left, right) => right }
    const core = { logGenerateInfo: result => exports.results.push(result) }
    exports.starts = 0
    exports.results = []
    const runContentlayerDev = async ({ configPath, esbuildOptions }) => {
      exports.starts++
      exports.generate = S.tap(E.fold((error) => T.log(errorToString(error)), core.logGenerateInfo))
      await new Promise(() => {})
    }
    const devServerStartedRef = { current: false }
    exports.compile = async (isNextDev, configPath, esbuildOptions) => {
      if (!isNextDev) return
      else if (isNextDev && !devServerStartedRef.current) {
        devServerStartedRef.current = true;
        runContentlayerDev({ configPath, esbuildOptions });
      }
    }` }))
  const plugin = runtime.require(file)
  let finished = 0
  const compile = () => plugin.compile(true).then(() => finished++)
  const pending = [compile(), compile()]
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(finished, 0)
  plugin.generate('first')
  await Promise.all(pending)
  plugin.generate('edit')
  await compile()
  assert.equal(finished, 3)
  assert.equal(plugin.starts, 1)
  assert.deepEqual(plugin.results, ['first', 'edit'])
})

test('Next dev reads TypeScript 7 config without a native tsc and still calls the JS CLI for older versions', async (t) => {
  // Use the demo's actual Next reader where installed. Stand in only for the process
  // that would launch tsc and for helpers unrelated to tsconfig resolution.
  const dist = new URL('../../../apps/demo/node_modules/next/dist/', import.meta.url)
  const load = 'build/load-jsconfig.js'
  if (!nodeFS.existsSync(new URL(load, dist))) return t.skip('Run bun run setup for the demo Next fixture')
  const base = '/node_modules/next/dist/'
  const tree = {
    '/config/base.json': `{ // inherited SWC options and paths
      "compilerOptions": { "experimentalDecorators": true, "emitDecoratorMetadata": true,
        "jsxImportSource": "preact", "paths": { "@/*": ["./src/*"] } }
    }`,
    '/tsconfig.json': '{"extends":"./config/base", "compilerOptions":{"emitDecoratorMetadata":false}}',
    [base + 'lib/typescript/runTypeScriptCli.js']: `
      exports.getTypeScriptPackageInfo = () => ({ version: require('/version.json').version, tscPath: '/tsc' })
      exports.getTypeScriptConfigurationCli = () => ({ compilerOptions: { fromCLI: true } })`,
  }
  for (const path of [load, 'lib/typescript/loadTsConfig.js', 'compiled/comment-json/index.js']) {
    tree[base + path] = nodeFS.readFileSync(new URL(path, dist), 'utf8')
  }
  for (const path of ['build/output/log.js', 'lib/typescript/getTypeScriptConfiguration.js', 'lib/is-error.js', 'shared/lib/errors/code-frame.js']) {
    tree[base + path] = 'module.exports = {}'
  }
  const read = async version => {
    const runtime = createRuntime(suppliedFiles({ ...tree, '/version.json': JSON.stringify({ version }) }))
    const loadConfig = runtime.require(base + load).default
    return loadConfig('/', { experimental: { useTypeScriptCli: true }, typescript: {} })
  }
  const config = await read('7.1.2')
  assert.equal(config.resolvedBaseUrl.baseUrl, '/config')
  assert.deepEqual(config.jsConfig.compilerOptions.paths, { '@/*': ['./src/*'] })
  assert.equal(config.jsConfig.compilerOptions.experimentalDecorators, true)
  assert.equal(config.jsConfig.compilerOptions.emitDecoratorMetadata, false)
  assert.equal(config.jsConfig.compilerOptions.jsxImportSource, 'preact')
  assert.equal((await read('6.0.3')).jsConfig.compilerOptions.fromCLI, true)
})

test('Next keys an app/ folder at the root by /app, not //app', () => {
  const plugins = '/node_modules/next/dist/build/webpack/plugins/'
  const line = 'this.appDirBase = _path.default.dirname(this.appDir) + _path.default.sep;'
  for (const file of ['flight-manifest-plugin.js', 'next-font-manifest-plugin.js']) {
    const rewritten = nextAtRoot(plugins + file, line)
    assert.equal(rewritten, 'this.appDirBase = _path.default.join(_path.default.dirname(this.appDir), _path.default.sep);')
    const _path = { default: nodePath.posix }
    for (const [appDir, base] of [['/app', '/'], ['/src/app', '/src/'], ['/a/b/app', '/a/b/']]) {
      const plugin = { appDir }
      new Function('_path', rewritten).call(plugin, _path)
      assert.equal(plugin.appDirBase, base)
    }
  }
  assert.equal(nextAtRoot('/node_modules/other/flight-manifest-plugin.js', line), line)
  // The Next the runtime was built against still has the expression, so the rewrite isn't silently a no-op.
  const sample = nodeURL.fileURLToPath(new URL('../../../app-samples/nextjs-app/node_modules/next/dist/build/webpack/plugins/', import.meta.url))
  for (const file of ['flight-manifest-plugin.js', 'next-font-manifest-plugin.js']) {
    if (!nodeFS.existsSync(sample + file)) continue
    const source = nodeFS.readFileSync(sample + file, 'utf8')
    assert.notEqual(nextAtRoot(plugins + file, source), source, file)
  }
})

test("Rolldown's WebAssembly memory starts at 128 MiB, not napi-rs's 1 GiB, still above what its module asks for", () => {
  const file = '/project/node_modules/@rolldown/binding-wasm32-wasi/rolldown-binding.wasi.cjs'
  const block = 'const __sharedMemory = new WebAssembly.Memory({\n  initial: 16384,\n  maximum: 65536,\n  shared: true,\n})'
  const rewritten = nextAtRoot(file, block)
  assert.match(rewritten, /initial: 2048,\n  maximum: 65536,/)
  // 1.2.12's module imports at least 1001 pages; the start must stay above it, or the module fails to instantiate.
  assert.ok(ROLLDOWN_INITIAL_PAGES >= 1001 * 2)
  assert.equal(nextAtRoot('/project/node_modules/@oxc-parser/binding-wasm32-wasi/parser.wasi.cjs', block), block)
})

test('Next at / resolves absolute imports without webpack\'s roots, so its aliases by file match', () => {
  const file = '/node_modules/next/dist/build/webpack-config.js'
  const line = '        resolve: resolveConfig,'
  const rewritten = nextAtRoot(file, line)
  const resolveFor = (dir) => new Function('dir', 'resolveConfig', `return {${rewritten}}`)(dir, { alias: {} }).resolve
  assert.deepEqual(resolveFor('/'), { alias: {}, roots: [] })
  assert.deepEqual(resolveFor('/apps/web'), { alias: {} })
  assert.equal(nextAtRoot('/node_modules/other/webpack-config.js', line), line)
  // Every Next here still has the line, so the rewrite isn't silently a no-op.
  const sample = nodeURL.fileURLToPath(new URL('../../../app-samples/nextjs-app/node_modules/next/dist/build/webpack-config.js', import.meta.url))
  if (nodeFS.existsSync(sample)) {
    const source = nodeFS.readFileSync(sample, 'utf8')
    assert.notEqual(nextAtRoot(file, source), source)
  }
})

// Nextra (vercel/nextjs-portfolio-starter) opened `/.pages/index.mdx`: at `/`, webpack's resolver lost the separator.
test('Next at / gives webpack\'s relativePath its separator, so descriptionFileRoot joined to it is the file', () => {
  const file = '/node_modules/next/dist/compiled/webpack/bundle5.js'
  // As Next 13.5 and 15.5 minify DescriptionFilePlugin's line.
  for (const [relative, request, found] of [['le', 'N', 'ae'], ['ge', 'q', 'ae']]) {
    const line = `const ${relative}="."+${request}.slice(${found}.directory.length).replace(/\\\\/g,"/");`
    const rewritten = nextAtRoot(file, line)
    const relativePath = (path, directory) =>
      new Function(request, found, `${rewritten}return ${relative}`)(path, { directory })
    assert.equal(relativePath('/pages/index.mdx', '/'), './pages/index.mdx')
    assert.equal(nodePath.join('/', relativePath('/pages/index.mdx', '/')), '/pages/index.mdx')
    assert.equal(relativePath('/', '/'), '.')
    assert.equal(relativePath('/project/pages/index.mdx', '/project'), './pages/index.mdx')
    assert.equal(relativePath('/project', '/project'), '.')
    assert.equal(nextAtRoot('/node_modules/other/bundle5.js', line), line)
  }
})

test('a package the tree shows is past the pack limit is read by folder, never asked for whole', () => {
  const file = (path, size) => ({ path, mode: 0o100644, size, mtimeMs: 0 })
  const folder = (path) => ({ path, mode: 0o040755, size: 0, mtimeMs: 0 })
  const tree = [folder('/'), folder('/node_modules'), folder('/node_modules/big'), folder('/node_modules/big/dist'),
    file('/node_modules/big/index.js', 10), folder('/node_modules/small'), file('/node_modules/small/index.js', 10)]
  // Ten 4 MB files: each fits a pack, together they pass its 32 MB.
  for (let index = 0; index < 10; index++) tree.push(file(`/node_modules/big/dist/${index}.js`, 4 << 20))
  const pack = (files) => {
    const header = new TextEncoder().encode(JSON.stringify(files.map(([path, text]) => ({ path, size: text.length }))))
    const body = new Uint8Array(4 + header.length + files.reduce((sum, [, text]) => sum + text.length, 0))
    new DataView(body.buffer).setUint32(0, header.length)
    body.set(header, 4)
    let offset = 4 + header.length
    for (const [, text] of files) body.set(new TextEncoder().encode(text), offset), offset += text.length
    return { status: 200, body }
  }
  const asked = []
  const fs = cached({ send(op, path) {
    asked.push(`${op} ${path}`)
    // A server without the light tree, as before it existed: the whole tree is asked for instead.
    if (op === 'tree-light') return { status: 404, body: new TextEncoder().encode('{"code":"ENOENT"}') }
    if (op === 'tree') return { status: 200, body: new TextEncoder().encode(JSON.stringify(tree)) }
    if (op === 'pack') return pack([['/node_modules/small/index.js', 'small.....']])
    if (op === 'pack-folder') return pack([['/node_modules/big/index.js', 'big.......']])
    throw new Error(`unexpected ${op} ${path}`)
  } })
  assert.equal(new TextDecoder().decode(fs.send('read', '/node_modules/big/index.js').body), 'big.......')
  assert.equal(new TextDecoder().decode(fs.send('read', '/node_modules/small/index.js').body), 'small.....')
  assert.deepEqual(asked, ['tree-light /', 'tree /', 'pack-folder /node_modules/big', 'pack /node_modules/small'])
})

test('a path under .next that the snapshot lacks, outside the folders copied to disk, fails without asking', () => {
  const tree = [
    { path: '/', mode: 0o040755, size: 0, mtimeMs: 0 },
    { path: '/.next', mode: 0o040755, size: 0, mtimeMs: 0 },
    { path: '/.next/BUILD_ID', mode: 0o100644, size: 5, mtimeMs: 0 },
  ]
  const asked = []
  const fs = cached({ send(op, path) {
    asked.push(`${op} ${path}`)
    if (op === 'tree-light') return { status: 200, body: new TextEncoder().encode(JSON.stringify(tree)) }
    return { status: 404, body: new TextEncoder().encode('{"code":"ENOENT"}') }
  } })
  const code = (response) => JSON.parse(new TextDecoder().decode(response.body)).code
  for (const [op, path] of [['stat', '/.next/dev/server/app/page.js'], ['lstat', '/.next/dev'], ['readdir', '/.next/dev/server'],
    ['read', '/.next/dev/build-manifest.json'], ['realpath', '/.next/node_modules/next/dist/server/app-render/x.js']]) {
    assert.equal(code(fs.send(op, path)), 'ENOENT', `${op} ${path}`)
  }
  assert.deepEqual(asked, ['tree-light /'])
  // Next's cache and static folders are on disk, written by this run's threads too; what the snapshot has may
  // have changed since.
  fs.send('stat', '/.next/dev/cache/webpack/client-development/0.pack')
  fs.send('stat', '/.next/dev/static/chunks/main-app.js')
  fs.send('stat', '/.next/BUILD_ID/')
  fs.send('read', '/.next/BUILD_ID')
  assert.deepEqual(asked.slice(1), ['stat /.next/dev/cache/webpack/client-development/0.pack', 'stat /.next/dev/static/chunks/main-app.js',
    'stat /.next/BUILD_ID/', 'read /.next/BUILD_ID'])
})

test('writes in Next\'s cache folders are copied to disk, in chunks, and nothing else is', () => {
  const folder = { status: 200, body: new TextEncoder().encode(JSON.stringify({ mode: 0o040755, size: 0, mtimeMs: 0 })) }
  // Below, every folder exists and no file does.
  const isFile = (path) => /\.(pack_?|js)$/.test(path)
  const below = { send: (op, path) => ((op === 'stat' || op === 'lstat') && !isFile(path) ? folder
    : { status: 404, body: new TextEncoder().encode('{"code":"ENOENT"}') }) }
  const copied = []
  const fs = memory(below, { persist: (op, path, query = {}, bytes) => copied.push([op, path, query, bytes?.length ?? null]) })
  const cache = '/.next/dev/cache/webpack/client-development'
  const big = new Uint8Array((4 << 20) + 10)
  fs.send('mkdir', cache, { recursive: true })
  fs.send('write', `${cache}/0.pack_`, { bytes: big })
  fs.send('write', `${cache}/0.pack_`, { bytes: new Uint8Array(3), append: true })
  fs.send('rename', `${cache}/0.pack_`, { to: `${cache}/0.pack` })
  fs.send('write', '/.next/dev/server/page.js', { bytes: new Uint8Array(1) })
  fs.send('unlink', `${cache}/0.pack`)
  assert.deepEqual(copied, [
    ['mkdir', cache, {}, null],
    ['write', `${cache}/0.pack_`, {}, 4 << 20],
    ['write', `${cache}/0.pack_`, { append: '1' }, 10],
    ['write', `${cache}/0.pack_`, { append: '1' }, 3],
    ['rename', `${cache}/0.pack_`, { to: `${cache}/0.pack` }, null],
    ['rm', `${cache}/0.pack`, {}, null],
  ])
  // The run still reads what it wrote from memory.
  assert.equal(fs.send('read', '/.next/dev/server/page.js').body.length, 1)
})

test('Next\'s static chunks are copied to disk whole: written beside their place, then renamed into it', () => {
  const folder = { status: 200, body: new TextEncoder().encode(JSON.stringify({ mode: 0o040755, size: 0, mtimeMs: 0 })) }
  const below = { send: (op, path) => ((op === 'stat' || op === 'lstat') && !path.endsWith('.js') ? folder
    : { status: 404, body: new TextEncoder().encode('{"code":"ENOENT"}') }) }
  const copied = []
  const fs = memory(below, { persist: (op, path, query = {}, bytes) => copied.push([op, path, query, bytes?.length ?? null]) })
  const chunk = '/apps/web/.next/dev/static/chunks/main-app.js'
  fs.send('write', chunk, { bytes: new Uint8Array((4 << 20) + 5) })
  assert.deepEqual(copied, [
    ['write', `${chunk}.repogo-partial`, {}, 4 << 20],
    ['write', `${chunk}.repogo-partial`, { append: '1' }, 5],
    ['rename', `${chunk}.repogo-partial`, { to: chunk }, null],
  ])
})

test('a static chunk saved to disk whole is read back from disk, not kept in memory', () => {
  const folder = { status: 200, body: new TextEncoder().encode(JSON.stringify({ mode: 0o040755, size: 0, mtimeMs: 0 })) }
  const disk = new Map()
  const below = { send: (op, path) => {
    if (op === 'read' && disk.has(path)) return { status: 200, body: disk.get(path) }
    return (op === 'stat' || op === 'lstat') && !path.endsWith('.js') ? folder : { status: 404, body: new TextEncoder().encode('{"code":"ENOENT"}') }
  } }
  const persist = (op, path, query = {}, bytes) => {
    if (op === 'write') disk.set(path, bytes.slice())
    if (op === 'rename') { disk.set(query.to, disk.get(path)); disk.delete(path) }
    return 200
  }
  const fs = memory(below, { persist })
  const chunk = '/.next/dev/static/chunks/main-app.js'
  fs.send('write', chunk, { bytes: new TextEncoder().encode('chunk') })
  disk.set(chunk, new TextEncoder().encode('CHUNK'))
  assert.equal(new TextDecoder().decode(fs.send('read', chunk).body), 'CHUNK')
  assert.equal(JSON.parse(new TextDecoder().decode(fs.send('stat', chunk).body)).size, 5)
})

test('requests to other sites go through the app with their headers, and come back as the site answered', async () => {
  globalThis.location = new URL('http://localhost:5173/__repogo/node/runtime/worker.js')
  try {
    assert.equal(isOtherSite('https://fonts.googleapis.com/css2?family=Geist'), true)
    assert.equal(isOtherSite('/__repogo/node/fs/stat?path=/'), false)
    assert.equal(isOtherSite('http://localhost:5173/api'), false)
    const sent = []
    const app = async (url, init) => {
      sent.push({ url, init, described: JSON.parse(Buffer.from(init.headers['x-repogo-fetch'], 'base64').toString()) })
      const site = { status: 404, statusText: 'Not Found', url: 'https://api.example.com/final', redirected: true,
        headers: [['content-type', 'application/json'], ['x-site', '1']] }
      return new Response('{"missing":true}', { headers: { 'x-repogo-fetch': Buffer.from(JSON.stringify(site)).toString('base64') } })
    }
    const fetch = outbound(app, 'token-1')
    const response = await fetch('https://api.example.com/items', { method: 'post', body: 'hello',
      headers: { 'user-agent': 'Mozilla/5.0 Next' } })
    assert.equal(sent[0].url, '/__repogo/node/fetch')
    assert.equal(sent[0].init.headers['x-repogo-fetch-token'], 'token-1')
    assert.deepEqual(new TextDecoder().decode(sent[0].init.body), 'hello')
    assert.equal(sent[0].described.method, 'POST')
    assert.equal(sent[0].described.url, 'https://api.example.com/items')
    assert.deepEqual(Object.fromEntries(sent[0].described.headers), { 'content-type': 'text/plain;charset=UTF-8', 'user-agent': 'Mozilla/5.0 Next' })
    assert.equal(response.status, 404)
    assert.equal(response.headers.get('x-site'), '1')
    assert.equal(response.url, 'https://api.example.com/final')
    assert.equal(response.redirected, true)
    assert.deepEqual(await response.json(), { missing: true })

    const failing = outbound(async () => new Response('The Internet connection appears to be offline.', { status: 502 }), 't')
    await assert.rejects(failing('https://api.example.com/'), { name: 'TypeError', message: /offline/ })
  } finally {
    delete globalThis.location
  }
})

test('statfs answers for a path that exists, and fails as stat does for one that doesn\'t', async () => {
  const fs = createFS({ send: (op, path) => (path === '/' ? { status: 200, body: new TextEncoder().encode('{"mode":16877,"size":0,"mtimeMs":0}') }
    : { status: 404, body: new TextEncoder().encode('{"code":"ENOENT"}') }), sendAsync: async () => ({ status: 404, body: new Uint8Array() }) })
  const free = fs.statfsSync('/')
  assert.ok(free.bavail * free.bsize > 1e9)
  assert.equal(typeof fs.statfsSync('/', { bigint: true }).bfree, 'bigint')
  assert.ok((await fs.promises.statfs('/')).bfree > 0)
  assert.throws(() => fs.statfsSync('/missing'), { code: 'ENOENT' })
})

test('concurrent cached reads share tree and pack requests but own their buffers', async () => {
  const encode = (value) => new TextEncoder().encode(JSON.stringify(value))
  const path = '/index.js'
  const tree = encode([
    { path: '/', mode: 0o040755, size: 0, mtimeMs: 0 },
    { path, mode: 0o100644, size: 1, mtimeMs: 0 },
  ])
  const header = encode([{ path, size: 1 }])
  const pack = new Uint8Array(5 + header.length)
  new DataView(pack.buffer).setUint32(0, header.length)
  pack.set(header, 4)
  pack[pack.length - 1] = 42
  const calls = []
  const transport = cached({ async sendAsync(op) {
    calls.push(op)
    return { status: 200, body: op === 'tree-light' ? tree : pack }
  } })
  const [first, second] = await Promise.all([transport.sendAsync('read', path), transport.sendAsync('read', path)])
  assert.deepEqual(calls, ['tree-light', 'pack-folder'])
  first.body[0] = 99
  assert.equal(second.body[0], 42)
  assert.equal((await transport.sendAsync('read', path)).body[0], 42)
})

test('a refreshed cache ignores an older pending tree response', async () => {
  const replies = []
  const transport = cached({ sendAsync: () => new Promise((resolve) => replies.push(resolve)) })
  const read = transport.sendAsync('stat', '/')
  await Promise.resolve()
  transport.refresh()
  const next = transport.sendAsync('stat', '/')
  await Promise.resolve()
  const reply = (size) => ({ status: 200, body: new TextEncoder().encode(JSON.stringify([
    { path: '/', mode: 0o040755, size, mtimeMs: 0 },
  ])) })
  replies[1](reply(2))
  await next
  replies[0](reply(1))
  assert.equal(JSON.parse(new TextDecoder().decode((await read).body)).size, 2)
})

test('failed shared fetches can be retried', async () => {
  let calls = 0
  const transport = cached({ async sendAsync() {
    calls++
    throw new Error('offline')
  } })
  const results = await Promise.allSettled([transport.sendAsync('stat', '/'), transport.sendAsync('stat', '/')])
  assert.deepEqual(results.map((one) => one.status), ['rejected', 'rejected'])
  assert.equal(calls, 1)
  await assert.rejects(transport.sendAsync('stat', '/'), /offline/)
  assert.equal(calls, 2)
})

test('resolution hits avoid filesystem calls and writes invalidate paths and manifests', () => {
  let calls = 0
  const transport = memory({ send: (op, path) => { calls++; return answer(op, path) } })
  const runtime = createRuntime(transport)
  const require = runtime.createRequire('/app/probe.cjs')
  assert.equal(require.resolve('./main.cjs'), '/app/main.cjs')
  const before = calls
  assert.equal(require.resolve('./main.cjs'), '/app/main.cjs')
  assert.equal(calls, before)
  runtime.fs.unlinkSync('/app/main.cjs')
  assert.throws(() => require.resolve('./main.cjs'), { code: 'MODULE_NOT_FOUND' })
  runtime.fs.writeFileSync('/app/main.cjs', 'module.exports = 7')
  assert.equal(require('./main.cjs'), 7)
  assert.equal(require.resolve('adapter'), '/app/node_modules/adapter/index.js')
  runtime.fs.writeFileSync('/app/node_modules/adapter/other.js', 'module.exports = 8')
  runtime.fs.writeFileSync('/app/node_modules/adapter/package.json', '{"main":"other.js"}')
  assert.equal(require.resolve('adapter'), '/app/node_modules/adapter/other.js')
})

test('a write elsewhere keeps what resolved; a node_modules folder that isn\'t there is checked once', () => {
  const asked = []
  const transport = memory({ send: (op, path) => { asked.push(`${op} ${path}`); return answer(op, path) } })
  const runtime = createRuntime(transport)
  const require = runtime.createRequire('/app/deep/er/probe.cjs')
  assert.equal(require.resolve('adapter'), '/app/node_modules/adapter/index.js')
  // /app/deep/er/node_modules and /app/deep/node_modules aren't there: one stat each, nothing looked for inside.
  assert.equal(asked.filter((one) => one.includes('/app/deep/er/node_modules/')).length, 0)
  runtime.fs.mkdirSync('/.next/server', { recursive: true })
  runtime.fs.writeFileSync('/.next/server/page.js', 'built')
  asked.length = 0
  assert.equal(require.resolve('adapter'), '/app/node_modules/adapter/index.js')
  assert.deepEqual(asked, [])
})

test('resolution cache separates import conditions and parent directories', () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path) })
  const parent = { path: '/app', esm: true }
  assert.equal(runtime.modules.resolveFilename('core', parent), '/app/node_modules/core/index.js')
  assert.throws(() => runtime.modules.resolveFilename('core', { ...parent, esm: false }), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' })
  assert.equal(runtime.createRequire('/app/probe.cjs').resolve('./main.cjs'), '/app/main.cjs')
  assert.throws(() => runtime.createRequire('/src/probe.cjs').resolve('./main.cjs'), { code: 'MODULE_NOT_FOUND' })
})

test('detected source changes invalidate successful resolutions', async () => {
  let missing = false
  const runtime = createRuntime({
    send: (op, path) => answer(op, missing && path === '/app/main.cjs' ? '/missing' : path),
    changes: async () => [{ path: '/app/main.cjs', kind: 'removed' }],
  })
  assert.equal(runtime.require.resolve('/app/main.cjs'), '/app/main.cjs')
  missing = true
  await runtime.fs[Symbol.for('repogo.checkChanges')]()
  assert.throws(() => runtime.require.resolve('/app/main.cjs'), { code: 'MODULE_NOT_FOUND' })
})

test('a ReadableStream WebKit can\'t iterate is read with for await, and leaving the loop cancels it', async () => {
  // A stream class without iteration, as WebKit's is.
  class Stream extends ReadableStream {}
  const prototype = Object.create(ReadableStream.prototype, { [Symbol.asyncIterator]: { value: undefined, configurable: true }, values: { value: undefined, configurable: true } })
  Object.setPrototypeOf(Stream.prototype, prototype)
  installStreamIteration(prototype)
  const chunks = []
  for await (const chunk of new Stream({ start(controller) { controller.enqueue('a'); controller.enqueue('b'); controller.close() } })) chunks.push(chunk)
  assert.deepEqual(chunks, ['a', 'b'])
  let cancelled = false
  const endless = new Stream({ pull(controller) { controller.enqueue('x') }, cancel() { cancelled = true } })
  for await (const chunk of endless) break
  assert.equal(cancelled, true)
  assert.equal(endless.locked, false)
})

test('a Request or Response made with an async iterable body, as Next makes its route handlers\', reads that body', async () => {
  const { Readable } = await import('node:stream')
  // Classes that take only the standard's bodies, as a browser's do: anything else becomes text.
  const standard = (body) => body !== null && typeof body === 'object' && typeof body[Symbol.asyncIterator] === 'function'
    && !(body instanceof ReadableStream) ? String(body) : body
  const scope = {
    Request: class extends Request { constructor(input, init) { super(input, init && { ...init, body: standard(init.body) }) } },
    Response: class extends Response { constructor(body, init) { super(standard(body), init) } },
  }
  const Native = scope.Response
  installIterableBodies(scope)
  const request = new scope.Request('http://n/api', { method: 'POST', body: Readable.from([Buffer.from('{"text":'), '"hi"}']) })
  assert.deepEqual(await request.json(), { text: 'hi' })
  assert.equal(await new scope.Request('http://n/api', { method: 'POST', body: 'plain' }).text(), 'plain')
  assert.equal(await new scope.Response(Readable.from([new Uint8Array([111, 107])])).text(), 'ok')
  // What the engine makes is still an instance, and a subclass (NextRequest) still takes an iterable.
  assert.ok(new Native('made elsewhere') instanceof scope.Response)
  class Subclass extends scope.Request {}
  const sub = new Subclass('http://n/api', { method: 'POST', body: Readable.from(['sub']) })
  assert.ok(sub instanceof Subclass && sub instanceof scope.Request)
  assert.equal(await sub.text(), 'sub')
  const wrapped = scope.Request
  installIterableBodies(scope)
  assert.equal(scope.Request, wrapped)
})

test('Next dev\'s static-paths worker runs in this runtime; any other jest-worker job is jest-worker\'s', async () => {
  class Worker {
    constructor(path) {
      this.path = path
    }
  }
  const modules = {
    'next/dist/compiled/jest-worker/index.js': { Worker, other: 1 },
    '/node_modules/next/dist/server/dev/static-paths-worker.js': { loadStaticPaths: (input) => ({ paths: [input.page] }) },
    stream: { PassThrough: class {} },
  }
  const jestWorker = createSubstitutes({ fs: {} })['next/dist/compiled/jest-worker']({ require: (request) => modules[request] })
  assert.equal(jestWorker.other, 1)
  const staticPaths = new jestWorker.Worker('/node_modules/next/dist/server/dev/static-paths-worker.js', {})
  assert.deepEqual(await staticPaths.loadStaticPaths({ page: '/[slug]' }), { paths: ['/[slug]'] })
  assert.equal(typeof staticPaths.getStdout(), 'object')
  await staticPaths.end()
  assert.ok(new jestWorker.Worker('/node_modules/next/dist/lib/other-worker.js', {}) instanceof Worker)
})

test('installed packages load as lookups reach them: a node_modules folder listed, a package whole', () => {
  const folder = (path) => ({ path, mode: 0o040755, size: 0, mtimeMs: 0 })
  const file = (path) => ({ path, mode: 0o100644, size: 2, mtimeMs: 0 })
  const answers = {
    'tree-light /': [folder('/'), folder('/app'), file('/app/page.js'), folder('/node_modules')],
    'list /node_modules': [folder('/node_modules'), folder('/node_modules/react'), folder('/node_modules/@scope'), folder('/node_modules/.bun'),
      { path: '/node_modules/linked', mode: 0o120777, size: 0, mtimeMs: 0, link: '.bun/linked@1/node_modules/linked' }],
    'tree /node_modules/react': [folder('/node_modules/react'), file('/node_modules/react/index.js')],
    'list /node_modules/.bun': [folder('/node_modules/.bun'), folder('/node_modules/.bun/linked@1')],
    'list /node_modules/.bun/linked@1': [folder('/node_modules/.bun/linked@1'), folder('/node_modules/.bun/linked@1/node_modules')],
    'list /node_modules/.bun/linked@1/node_modules': [folder('/node_modules/.bun/linked@1/node_modules'), folder('/node_modules/.bun/linked@1/node_modules/linked')],
    'tree /node_modules/.bun/linked@1/node_modules/linked': [folder('/node_modules/.bun/linked@1/node_modules/linked'), file('/node_modules/.bun/linked@1/node_modules/linked/index.js')],
  }
  const asked = []
  const fs = cached({ send(op, path) {
    asked.push(`${op} ${path}`)
    const listing = answers[`${op} ${path}`]
    return listing ? { status: 200, body: new TextEncoder().encode(JSON.stringify(listing)) } : { status: 404, body: new TextEncoder().encode('{"code":"ENOENT"}') }
  } })
  const stat = (path) => fs.send('stat', path).status
  assert.equal(stat('/app/page.js'), 200)
  assert.deepEqual(asked, ['tree-light /'])
  assert.equal(stat('/node_modules/react/index.js'), 200)
  assert.deepEqual(asked.slice(1), ['list /node_modules', 'tree /node_modules/react'])
  assert.equal(stat('/node_modules/react/missing.js'), 404)
  assert.equal(asked.length, 3)
  // Through a link into bun's store, each level loads as it's reached.
  assert.equal(JSON.parse(new TextDecoder().decode(fs.send('realpath', '/node_modules/linked/index.js').body)).path, '/node_modules/.bun/linked@1/node_modules/linked/index.js')
  assert.deepEqual(JSON.parse(new TextDecoder().decode(fs.send('readdir', '/node_modules/@scope').body)), [])
})

test('an http request gets its socket just after it is made, as a proxy that pipes on socket waits for', async () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path) })
  const http = runtime.require('http')
  const request = http.request('http://127.0.0.1:9/never', { method: 'GET' })
  request.on('error', () => {})
  const socket = await new Promise((resolve) => request.on('socket', resolve))
  assert.equal(socket.pending, false)
  request.destroy()
})

test('import() in a new Function body resolves packages from the working folder, as Node\'s does', async () => {
  const runtime = createRuntime({ ...suppliedFiles({
    'node_modules/zimmerframe/package.json': '{"name":"zimmerframe","type":"module","exports":{".":{"import":"./walk.js"}}}',
    'node_modules/zimmerframe/walk.js': 'export function walk() { return "walked" }',
    'node_modules/plain/index.js': 'module.exports = { value: 7 }',
  }), cwd: '/' })
  const importEsm = functionWithImports(['specifier', 'return import(specifier)'], () => runtime.modules.importFrom('/'))
  const { walk } = await importEsm('zimmerframe')
  assert.equal(walk(), 'walked')
  const plain = await importEsm('plain')
  assert.equal(plain.default.value, 7)
  assert.equal(plain.value, 7)
  assert.equal(functionWithImports(['a', 'return a + 1'], () => assert.fail('no import()')), null)
})

test('Vite\'s cache folder is shared through the disk, so one runtime reads what another wrote', () => {
  // The disk below every runtime: the routes' answers for reads, and `persist` for the writes they copy down.
  const disk = new Map()
  const transport = {
    send(op, path) {
      if (op === 'read') return disk.has(path) ? { status: 200, body: disk.get(path) } : { status: 404, body: new TextEncoder().encode('{"code":"ENOENT"}') }
      if ((op === 'stat' || op === 'lstat') && (path === '/' || path === '/src')) {
        return { status: 200, body: new TextEncoder().encode(JSON.stringify({ mode: 0o040755, size: 64, mtimeMs: 0 })) }
      }
      return { status: 404, body: new TextEncoder().encode('{"code":"ENOENT"}') }
    },
  }
  const persisted = []
  const persist = (op, path, query, bytes) => {
    persisted.push(`${op} ${path}`)
    if (op === 'write') disk.set(path, bytes.slice())
    if (op === 'rename') {
      for (const [file, bytes] of [...disk]) if (file.startsWith(`${path}/`)) disk.set(query.to + file.slice(path.length), bytes)
    }
    return 200
  }
  const thread = memory(transport, { persist })
  const main = memory(transport, { persist })
  const bytes = new TextEncoder().encode('export default 1')
  assert.equal(thread.send('write', '/node_modules/.vite/deps_temp/vue.js', { bytes }).status, 200)
  assert.equal(main.send('rename', '/node_modules/.vite/deps_temp', { to: '/node_modules/.vite/deps' }).status, 200)
  assert.deepEqual(main.send('read', '/node_modules/.vite/deps/vue.js').body, bytes)
  // Anywhere else, a write stays in the runtime that made it.
  assert.equal(thread.send('write', '/src/out.js', { bytes }).status, 200)
  assert.equal(main.send('read', '/src/out.js').status, 404)
  assert.deepEqual(persisted, ['write /node_modules/.vite/deps_temp/vue.js', 'rename /node_modules/.vite/deps_temp'])
})

test('esbuild\'s file system answers after Go\'s call returns, as Node\'s fs callbacks do', async () => {
  const runtime = createRuntime(suppliedFiles({ 'src/main.ts': 'export {}' }))
  const files = goFS(runtime.fs)
  const answered = []
  files.stat('/src/main.ts', (error, stat) => answered.push(['stat', error, stat?.isFile()]))
  files.open('/missing.ts', files.constants.O_RDONLY, 0, (error) => answered.push(['open', error?.code]))
  files.fsync(0, (error) => answered.push(['fsync', error]))
  // Nothing inside the calls: Go's syscall/js would re-enter Go there.
  assert.deepEqual(answered, [])
  await new Promise((resolve) => queueMicrotask(resolve))
  assert.deepEqual(answered, [['stat', null, true], ['open', 'ENOENT'], ['fsync', null]])
})

// Contentlayer runs its documents with forEachParN(os.cpus().length): with no CPUs it ran none and never finished.
test('os.cpus() lists one CPU, as availableParallelism() counts, never none', () => {
  const os = createRuntime(suppliedFiles({})).require('node:os')
  assert.equal(os.cpus().length, os.availableParallelism())
  assert.ok(os.cpus().length >= 1)
  assert.deepEqual(Object.keys(os.cpus()[0]).sort(), ['model', 'speed', 'times'])
})

// Nextra (vercel/nextjs-portfolio-starter) imports @napi-rs/simple-git before it tries git, and goes on without
// pages' edit times when Repository.discover fails.
test('simple-git\'s native binding loads as a Repository that says it can\'t read git repositories', () => {
  const runtime = createRuntime(suppliedFiles({
    'node_modules/@napi-rs/simple-git/index.js': "const { Repository } = require('@napi-rs/simple-git-darwin-arm64')\nmodule.exports = { Repository }",
  }))
  const { Repository } = runtime.require('@napi-rs/simple-git')
  assert.throws(() => Repository.discover('/'), /can't read git repositories/)
  assert.throws(() => new Repository('/'), /can't read git repositories/)
})

// Contentlayer (timlrx/tailwind-nextjs-starter-blog) compiles its config with context().watch() and waits on onEnd;
// esbuild-wasm's browser build has no watch mode. The substitute builds, then rebuilds when a file it read changes.
const bundlerESBuild = nodeURL.fileURLToPath(new URL('../../bundler/node_modules/esbuild-wasm/lib/browser.js', import.meta.url))
test('esbuild\'s watch mode builds at once and again when a file the build read changes', { skip: !nodeFS.existsSync(bundlerESBuild) }, async () => {
  const project = suppliedFiles({ 'config.ts': 'export const value: number = 1',
    'node_modules/esbuild-wasm/esbuild.wasm': nodeFS.readFileSync(new URL('../esbuild.wasm', nodeURL.pathToFileURL(bundlerESBuild))) })
  const runtime = createRuntime(project)
  // The browser build runs where `self` is the worker's global, as in the runtime; Node has none.
  const hadSelf = Object.hasOwn(globalThis, 'self')
  globalThis.self ??= globalThis
  const esbuild = createSubstitutes({ fs: runtime.fs }).esbuild({ require: createRequire(bundlerESBuild),
    resolve: (name) => `/node_modules/${name}` })
  const ends = []
  const context = await esbuild.context({ entryPoints: ['/config.ts'], bundle: true, format: 'esm', write: false,
    plugins: [{ name: 'ends', setup: (build) => build.onEnd((result) => { ends.push(result) }) }] })
  const until = async (count) => {
    for (let waited = 0; ends.length < count && waited < 10_000; waited += 50) await new Promise((resolve) => setTimeout(resolve, 50))
    return ends[count - 1]
  }
  try {
    await context.watch()
    assert.match(new TextDecoder().decode((await until(1)).outputFiles[0].contents), /value = 1/)
    project.write('/config.ts', 'export const value: number = 2')
    assert.match(new TextDecoder().decode((await until(2)).outputFiles[0].contents), /value = 2/)
    // rebuild() still gives no metafile when none was asked for.
    assert.equal((await context.rebuild()).metafile, undefined)
  } finally {
    await context.dispose()
    if (!hadSelf) delete globalThis.self
  }
})

test('a WebSocket upgrade hands the server a socket whose bytes go both ways, as Node\'s net.Socket', async () => {
  const runtime = createRuntime(suppliedFiles({}))
  const server = runtime.http.module.createServer()
  let upgraded = null
  server.on('upgrade', (request, socket) => {
    upgraded = request
    socket.write('HTTP/1.1 101 Switching Protocols\r\n\r\n')
    socket.on('data', (bytes) => socket.write(bytes))
  })
  const sent = []
  let closed = 0
  const connection = runtime.http.upgrade(server, { method: 'GET', url: '/?token=x', headers: { Upgrade: 'websocket' } },
    { send: (bytes) => sent.push(new TextDecoder().decode(bytes)), closed: () => closed++ })
  assert.equal(upgraded.url, '/?token=x')
  assert.equal(upgraded.headers.upgrade, 'websocket')
  connection.receive(new TextEncoder().encode('ping'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(sent, ['HTTP/1.1 101 Switching Protocols\r\n\r\n', 'ping'])
  connection.close()
  connection.close()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(closed, 1)
  assert.equal(runtime.http.upgrade(runtime.http.module.createServer(), { url: '/' }, { send() {}, closed() {} }), null)
})

test('next-ws gets the runtime\'s server and Next\'s, as its patch would give them, so a route answers upgrades', async () => {
  // A stand-in for next-ws/server: its globals, and a setup that answers upgrades the way it does.
  const nextWS = `
    const http = Symbol.for('next-ws.http-server')
    exports.setHttpServer = (server) => { globalThis[http] = server }
    exports.getAdapter = () => undefined
    exports.setupWebSocketServer = (nextServer) => {
      globalThis.setUpWith = nextServer
      globalThis[http].on('upgrade', (request, socket) => {
        if (request.url.includes('/_next')) return
        socket.write('HTTP/1.1 101 Switching Protocols\\r\\n\\r\\n')
        socket.on('data', (bytes) => socket.write(bytes))
      })
    }`
  const runtime = createRuntime({ ...suppliedFiles({
    'app/node_modules/next-ws/package.json': JSON.stringify({ name: 'next-ws', exports: { './server': './dist/server/index.cjs' } }),
    'app/node_modules/next-ws/dist/server/index.cjs': nextWS,
  }), cwd: '/app' })
  const server = runtime.http.module.createServer()
  const devServer = { name: 'NextNodeServer' }
  const app = { server: { getServer: async () => devServer } }
  const logged = []
  assert.equal(await attachNextWS(runtime, app, server, { directory: '/app', log: (line) => logged.push(line) }), true)
  assert.equal(globalThis.setUpWith, devServer)
  assert.match(logged[0], /next-ws/)

  const sent = []
  const connection = runtime.http.upgrade(server, { method: 'GET', url: '/api/ws', headers: { Upgrade: 'websocket' } },
    { send: (bytes) => sent.push(new TextDecoder().decode(bytes)), closed() {} })
  connection.receive(new TextEncoder().encode('hello'))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(sent, ['HTTP/1.1 101 Switching Protocols\r\n\r\n', 'hello'])
  delete globalThis.setUpWith

  // A project without next-ws is left as it is.
  const plain = createRuntime({ ...suppliedFiles({ 'app/package.json': '{}' }), cwd: '/app' })
  const untouched = plain.http.module.createServer()
  assert.equal(await attachNextWS(plain, app, untouched, { directory: '/app' }), false)
  assert.equal(untouched.listenerCount('upgrade'), 0)
})

test('a worker_threads Worker is a thread the runtime starts, talking over its MessagePort', async () => {
  const started = []
  const threads = {
    start(options) {
      const channel = new MessageChannel()
      const thread = new EventTarget()
      thread.terminate = () => {}
      started.push({ options, port: channel.port2, thread })
      return { thread, port: channel.port1, threadId: 7 }
    },
  }
  const runtime = createRuntime({ ...suppliedFiles({ 'worker.mjs': '' }), cwd: '/app', env: { MODE: 'test' }, threads })
  const { Worker, isMainThread } = runtime.require('node:worker_threads')
  assert.equal(isMainThread, true)
  const worker = new Worker('worker.mjs', { workerData: { shared: 1 } })
  assert.equal(worker.threadId, 7)
  assert.equal(started[0].options.filename, '/app/worker.mjs')
  assert.deepEqual(started[0].options.workerData, { shared: 1 })
  assert.equal(started[0].options.env.MODE, 'test')

  // The thread's side answers through the port; the parent gets the value itself, as Node gives it.
  const message = new Promise((resolve) => worker.once('message', resolve))
  started[0].port.onmessage = ({ data }) => started[0].port.postMessage({ echo: data })
  worker.postMessage('ping')
  assert.deepEqual(await message, { echo: 'ping' })

  const exited = new Promise((resolve) => worker.once('exit', resolve))
  started[0].thread.dispatchEvent(new MessageEvent('message', { data: { type: 'exit', code: 3 } }))
  assert.equal(await exited, 3)
  started[0].port.close()
})

// Nitro's dev server runs its app in a Worker and reaches the server it starts there.
test('without threads, a Worker runs on this thread, on the same files and servers', async () => {
  const runtime = createRuntime(suppliedFiles({ 'worker.cjs': `
    const { parentPort, workerData, isMainThread } = require('node:worker_threads')
    const server = require('node:http').createServer((request, response) => response.end('from the worker'))
    server.listen(0, () => parentPort.postMessage({ port: server.address().port, workerData, isMainThread }))
    parentPort.on('message', () => process.exit(4))` }))
  const { Worker } = runtime.require('node:worker_threads')
  const worker = new Worker('/worker.cjs', { workerData: 'given' })
  const { port, workerData, isMainThread } = await new Promise((resolve) => worker.once('message', resolve))
  assert.equal(workerData, 'given')
  assert.equal(isMainThread, false)
  const body = await new Promise((resolve, reject) => runtime.require('node:http').get(`http://localhost:${port}/`, (response) => {
    let text = ''
    response.on('data', (chunk) => (text += chunk))
    response.on('end', () => resolve(text))
  }).on('error', reject))
  assert.equal(body, 'from the worker')
  const exited = new Promise((resolve) => worker.once('exit', resolve))
  worker.postMessage('stop')
  assert.equal(await exited, 4)
})

test('in a thread, worker_threads gives its parentPort, workerData and threadId', async () => {
  const channel = new MessageChannel()
  const runtime = createRuntime({ ...suppliedFiles({}), thread: { port: channel.port2, workerData: [1, 2], threadId: 4 } })
  const { isMainThread, parentPort, workerData, threadId } = runtime.require('node:worker_threads')
  assert.equal(isMainThread, false)
  assert.deepEqual(workerData, [1, 2])
  assert.equal(threadId, 4)
  const received = new Promise((resolve) => parentPort.once('message', resolve))
  channel.port1.postMessage('from the parent')
  assert.equal(await received, 'from the parent')
  parentPort.close()
  channel.port1.close()
})

test('a WebKit stack reads as V8 writes it, the error\'s name and message first', () => {
  const error = new TypeError('Could not resolve "./x"')
  assert.equal(v8Stack(error, 'build@http://localhost:5186/runtime.js:12:3\n@\nrun@[native code]'),
    'TypeError: Could not resolve "./x"\n    at build (http://localhost:5186/runtime.js:12:3)\n    at <anonymous>\n    at run ([native code])')
  assert.equal(v8Stack(new Error(), ''), 'Error')
})

test('stat gives Node\'s fields, BigInts when asked, and an inode that tells files apart', () => {
  const runtime = createRuntime(suppliedFiles({ 'a.txt': 'aa', 'b.txt': 'bbb' }))
  const a = runtime.fs.statSync('/a.txt')
  assert.equal(a.nlink, 1)
  assert.equal(a.atimeMs, a.mtimeMs)
  assert.notEqual(a.ino, runtime.fs.statSync('/b.txt').ino)
  assert.equal(a.ino, runtime.fs.statSync('a.txt').ino)
  const big = runtime.fs.statSync('/b.txt', { bigint: true })
  assert.equal(big.size, 3n)
  assert.equal(typeof big.ino, 'bigint')
  assert.equal(big.mtimeNs, big.mtimeMs * 1000000n)
  assert.ok(big.isFile())
  const fd = runtime.fs.openSync('/b.txt', 'r')
  assert.equal(runtime.fs.fstatSync(fd, { bigint: true }).size, 3n)
  runtime.fs.closeSync(fd)
})

test('open with O_ numbers reads, creates and empties files as Node does, and leaves a read-only open alone', () => {
  const runtime = createRuntime(suppliedFiles({ 'package.json': '{"name":"app"}' }))
  const { constants } = runtime.fs
  const read = runtime.fs.openSync('/package.json', constants.O_RDONLY)
  const bytes = new Uint8Array(32)
  assert.equal(runtime.fs.readSync(read, bytes, 0, 32, 0), 14)
  runtime.fs.closeSync(read)
  assert.equal(runtime.fs.readFileSync('/package.json', 'utf8'), '{"name":"app"}')
  runtime.fs.closeSync(runtime.fs.openSync('/package.json', constants.O_RDWR))
  assert.equal(runtime.fs.readFileSync('/package.json', 'utf8'), '{"name":"app"}')
  runtime.fs.closeSync(runtime.fs.openSync('/new.txt', constants.O_WRONLY | constants.O_CREAT))
  assert.equal(runtime.fs.readFileSync('/new.txt', 'utf8'), '')
  runtime.fs.closeSync(runtime.fs.openSync('/package.json', constants.O_WRONLY | constants.O_TRUNC))
  assert.equal(runtime.fs.readFileSync('/package.json', 'utf8'), '')
  assert.throws(() => runtime.fs.openSync('/missing', constants.O_RDONLY), { code: 'ENOENT' })
  // WASI's Linux bits: O_CREAT 0x40, O_TRUNC 0x200, O_APPEND 0x400 are macOS's 0x200, 0x400 and 0x8.
  assert.equal(macOpenFlags(0), constants.O_RDONLY)
  assert.equal(macOpenFlags(0x2 | 0x40 | 0x200), constants.O_RDWR | constants.O_CREAT | constants.O_TRUNC)
  assert.equal(macOpenFlags(0x1 | 0x400), constants.O_WRONLY | constants.O_APPEND)
})

test('node:wasi preopens the project through the runtime\'s fs', () => {
  const runtime = createRuntime(suppliedFiles({ 'src/main.js': 'x' }))
  const { WASI } = runtime.require('node:wasi')
  const wasi = new WASI({ version: 'preview1', env: {}, preopens: { '/': '/' } })
  assert.equal(typeof wasi.wasiImport.fd_read, 'function')
  assert.equal(wasi.getImportObject().wasi_snapshot_preview1, wasi.wasiImport)
})

test('an ES module with top-level await runs, however the engine words the syntax error', async () => {
  const runtime = createRuntime(suppliedFiles({
    'package.json': '{"type":"module"}',
    'main.js': 'const value = await Promise.resolve(42)\nglobalThis.awaitedAtTopLevel = value',
  }))
  // JavaScriptCore's wording (Safari, the iPhone) for an await in a function that isn't async; V8 says
  // "await is only valid…". Vite 8's bin/vite.js awaits at its top level.
  const engine = globalThis.Function
  globalThis.Function = new Proxy(engine, {
    construct(target, args) {
      const body = String(args.at(-1))
      if (body.startsWith('return function (') && /\bawait\b/.test(body)) {
        throw new SyntaxError("Unexpected identifier 'Promise'. Expected ';' after variable declaration.")
      }
      return Reflect.construct(target, args)
    },
  })
  try {
    runtime.require('/main.js')
  } finally {
    globalThis.Function = engine
  }
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(globalThis.awaitedAtTopLevel, 42)
  delete globalThis.awaitedAtTopLevel
})

test('a project handed over as files runs, and the runtime writes beside them', () => {
  const runtime = createRuntime(suppliedFiles({
    'package.json': '{"main":"src/main.js"}',
    'src/main.js': 'module.exports = require("./value.json").value + require("fs").readFileSync("/logo.bin")[1]',
    '/src/value.json': '{"value":40}',
    'logo.bin': new Uint8Array([0, 2, 255]),
  }))
  assert.equal(runtime.createRequire('/probe.cjs')('./'), 42)
  assert.deepEqual(runtime.fs.readdirSync('/'), ['logo.bin', 'package.json', 'src'])
  assert.ok(runtime.fs.statSync('/src').isDirectory())
  assert.deepEqual([...runtime.fs.readFileSync('/logo.bin')], [0, 2, 255])
  runtime.fs.mkdirSync('/.next/server', { recursive: true })
  runtime.fs.writeFileSync('/.next/server/page.js', 'built')
  assert.equal(runtime.fs.readFileSync('/.next/server/page.js', 'utf8'), 'built')
  assert.throws(() => runtime.fs.readFileSync('/missing.js'), { code: 'ENOENT' })
})

test('the editor\'s writes and removals reach the watcher; the runtime\'s own writes don\'t', async () => {
  const project = suppliedFiles({ 'app/page.tsx': 'one' })
  const runtime = createRuntime(project)
  runtime.fs.writeFileSync('/app/cache.json', '{}')
  project.write('app/page.tsx', 'two')
  project.write('app/new/route.ts', 'three')
  project.remove('/app/cache.json')
  project.remove('/app/never-there.ts')
  assert.deepEqual(await project.changes(), [
    { path: '/app/page.tsx', kind: 'changed' },
    { path: '/app/new/route.ts', kind: 'added' },
    { path: '/app/cache.json', kind: 'removed' },
  ])
  assert.deepEqual(await project.changes(), [])
  assert.equal(runtime.fs.readFileSync('/app/page.tsx', 'utf8'), 'two')
  assert.equal(runtime.fs.readFileSync('/app/new/route.ts', 'utf8'), 'three')
  assert.equal(runtime.fs.existsSync('/app/cache.json'), false)
})

// Node's fs.watch reports a process's own writes: Contentlayer writes .contentlayer/generated in the runtime, and
// webpack, which found it missing at the first compile, recompiles only when its watcher hears of it.
test('fs.watch hears the runtime\'s own writes, as Node\'s does', async () => {
  const runtime = createRuntime(suppliedFiles({ 'app/page.tsx': 'one' }))
  const events = []
  const watcher = runtime.fs.watch('/', { recursive: true }, (type, name) => events.push([type, name]))
  try {
    runtime.fs.mkdirSync('/.contentlayer/generated', { recursive: true })
    runtime.fs.writeFileSync('/.contentlayer/generated/index.mjs', 'export {}')
    runtime.fs.writeFileSync('/.contentlayer/generated/index.mjs', 'export const allBlogs = []')
    runtime.fs.mkdirSync('/.contentlayer', { recursive: true })
    runtime.fs.renameSync('/app/page.tsx', '/app/home.tsx')
    runtime.fs.rmSync('/app/home.tsx')
    // Build output and packages aren't reported: Next rewrote its manifests at every compile and rebuilt in a loop.
    runtime.fs.mkdirSync('/.next/server', { recursive: true })
    runtime.fs.writeFileSync('/.next/server/next-font-manifest.json', '{}')
    runtime.fs.mkdirSync('/node_modules/.cache', { recursive: true })
    await runtime.fs[Symbol.for('repogo.checkChanges')]()
    assert.deepEqual(events, [
      ['rename', '.contentlayer'],
      ['rename', '.contentlayer/generated/index.mjs'],
      ['change', '.contentlayer/generated/index.mjs'],
      ['rename', 'app/page.tsx'],
      ['rename', 'app/home.tsx'],
      ['rename', 'app/home.tsx'],
    ])
  } finally {
    watcher.close()
  }
  // Nothing watches now, so nothing is kept for later.
  runtime.fs.writeFileSync('/app/later.tsx', 'x')
  const later = []
  const again = runtime.fs.watch('/', { recursive: true }, (type, name) => later.push(name))
  await runtime.fs[Symbol.for('repogo.checkChanges')]()
  again.close()
  assert.deepEqual(later, [])
})

// Next 15's server compiles in a child process; Contentlayer writes from the parent, which loaded next.config.
test('a write in one runtime reaches the watchers of another over the same files, as processes share a disk', async () => {
  const project = suppliedFiles({ 'app/page.tsx': 'one' })
  const parent = createRuntime(project)
  const child = createRuntime(project)
  const other = createRuntime(suppliedFiles({ 'app/page.tsx': 'one' }))
  const heard = { child: [], other: [] }
  const watchers = [child.fs.watch('/', { recursive: true }, (type, name) => heard.child.push(name)),
    other.fs.watch('/', { recursive: true }, (type, name) => heard.other.push(name))]
  parent.fs.mkdirSync('/.contentlayer/generated', { recursive: true })
  await child.fs[Symbol.for('repogo.checkChanges')]()
  await other.fs[Symbol.for('repogo.checkChanges')]()
  for (const watcher of watchers) watcher.close()
  assert.deepEqual(heard, { child: ['.contentlayer'], other: [] })
})

test('files outside the project are refused', () => {
  for (const path of ['../secret', 'app/../../secret', '', '/']) assert.throws(() => suppliedFiles({ [path]: 'x' }), /not a file inside the project/)
  assert.throws(() => suppliedFiles().write('../x', 'y'), /not a file inside the project/)
})

// A NodeFS server over `disk` (path → contents; folders follow from the paths), answering the routes cached.js
// asks for, and recording each request.
function fakeNodeFS(disk) {
  const encoder = new TextEncoder()
  const all = new Map([['/', null]])
  for (const [path, text] of Object.entries(disk)) {
    const parts = path.split('/').filter(Boolean)
    for (let depth = 1; depth < parts.length; depth++) all.set('/' + parts.slice(0, depth).join('/'), null)
    all.set(path, encoder.encode(text))
  }
  const entry = (path) => ({ path, mode: all.get(path) ? 0o100644 : 0o040755, size: all.get(path)?.length ?? 64, mtimeMs: 0 })
  const below = (folder, deep) => [...all.keys()].filter((path) => path !== folder && path.startsWith(folder === '/' ? '/' : folder + '/')
    && (deep || !path.slice(folder.length + 1).includes('/')))
  const json = (value) => ({ status: 200, body: encoder.encode(JSON.stringify(value)) })
  const asked = []
  return {
    asked,
    send(op, path) {
      asked.push(`${op} ${path}`)
      if (!all.has(path)) return { status: 404, body: encoder.encode('{"code":"ENOENT"}') }
      if (op === 'list' || op === 'tree') return json([entry(path), ...below(path, op === 'tree').map(entry)])
      if (op === 'read') return { status: 200, body: all.get(path) }
      if (op === 'pack' || op === 'pack-folder') {
        const files = below(path, op === 'pack').filter((one) => all.get(one))
        const header = encoder.encode(JSON.stringify(files.map((one) => ({ path: one, size: all.get(one).length }))))
        const body = new Uint8Array(4 + header.length + files.reduce((sum, one) => sum + all.get(one).length, 0))
        new DataView(body.buffer).setUint32(0, header.length)
        body.set(header, 4)
        let offset = 4 + header.length
        for (const one of files) body.set(all.get(one), offset), offset += all.get(one).length
        return { status: 200, body }
      }
      throw new Error(`unexpected ${op} ${path}`)
    },
  }
}

test('a run remembers the packages it fetched, and the next asks for them in one batch after the tree', () => {
  const decoder = new TextDecoder()
  const kept = new Map() // what persist wrote, on "disk" between runs
  const WARM = '/node_modules/.cache/repogo/fetched.json'
  const site = (disk) => {
    const base = fakeNodeFS(disk)
    const trips = []
    const batches = []
    return { trips, batches,
      send(op, path) {
        trips.push(`${op} ${path}`)
        if (op === 'read' && path === WARM) return kept.has(path) ? { status: 200, body: kept.get(path) } : { status: 404, body: new Uint8Array() }
        // The light tree: everything but what's inside a node_modules folder.
        if (op === 'tree-light') {
          const all = JSON.parse(decoder.decode(base.send('tree', '/').body))
          return { status: 200, body: new TextEncoder().encode(JSON.stringify(all.filter((one) => !/\/node_modules\/./.test(one.path)))) }
        }
        return base.send(op, path)
      },
      batch(requests) {
        batches.push(requests.map(([op, path]) => `${op} ${path}`))
        return requests.map(([op, path]) => base.send(op, path))
      },
      persist(op, path, query, bytes) {
        kept.set(path, bytes)
        return 200
      },
    }
  }
  const disk = { '/node_modules/dep/index.js': 'dep', '/node_modules/other/index.js': 'other', '/src/a.js': 'a' }
  const read = (fs, path) => decoder.decode(fs.send('read', path).body)

  const first = site(disk)
  const one = cached(first, { warm: WARM })
  assert.equal(read(one, '/node_modules/dep/index.js'), 'dep')
  assert.equal(read(one, '/node_modules/other/index.js'), 'other')
  assert.equal(first.batches.length, 0)
  assert.equal(one.saveWarm(), true)
  assert.equal(one.saveWarm(), false, 'nothing new to write')

  // The next run: the tree, the list, then one batch; the packages it reads then cost no round trip. A package
  // added since is fetched as before.
  const second = site({ ...disk, '/node_modules/added/index.js': 'added' })
  const two = cached(second, { warm: WARM })
  assert.equal(read(two, '/node_modules/dep/index.js'), 'dep')
  assert.equal(read(two, '/node_modules/other/index.js'), 'other')
  assert.deepEqual(second.trips, ['tree-light /', `read ${WARM}`])
  assert.deepEqual(second.batches, [['list /node_modules', 'tree /node_modules/dep', 'pack /node_modules/dep',
    'tree /node_modules/other', 'pack /node_modules/other']])
  assert.equal(read(two, '/node_modules/added/index.js'), 'added')
  assert.deepEqual(second.trips.slice(2), ['tree /node_modules/added', 'pack /node_modules/added'])

  // Without batches (another server), a run fetches one by one as before.
  const plain = site(disk)
  delete plain.batch
  const three = cached(plain, { warm: WARM })
  assert.equal(read(three, '/node_modules/dep/index.js'), 'dep')
  assert.deepEqual(plain.trips, ['tree-light /', 'list /node_modules', 'tree /node_modules/dep', 'pack /node_modules/dep'])
})

test('supplied files run on packages from NodeFS, and NodeFS is asked about nothing but node_modules', () => {
  const server = fakeNodeFS({
    '/node_modules/dep/package.json': '{"main":"lib.js"}',
    '/node_modules/dep/lib.js': 'module.exports = "from dep"',
    '/node_modules/@scope/tool/index.js': 'module.exports = 1',
    '/app/page.tsx': 'on disk, never read',
  })
  const project = suppliedFiles({ 'main.js': 'module.exports = require("dep") + " and " + require("./local.json").name', 'local.json': '{"name":"local"}' },
    { dependencies: cached(server, { root: '/node_modules' }) })
  const runtime = createRuntime(project)
  assert.equal(runtime.createRequire('/probe.cjs')('./main.js'), 'from dep and local')
  assert.deepEqual(runtime.fs.readdirSync('/'), ['local.json', 'main.js', 'node_modules'])
  assert.deepEqual(runtime.fs.readdirSync('/node_modules').sort(), ['@scope', 'dep'])
  assert.equal(runtime.fs.existsSync('/app/page.tsx'), false)
  assert.ok(server.asked.length > 0)
  for (const request of server.asked) assert.match(request, /^\w[\w-]* \/node_modules(\/|$)/)
})

test('without node_modules on the server, supplied files still stand alone', () => {
  const server = fakeNodeFS({ '/src/index.js': 'x' })
  const runtime = createRuntime(suppliedFiles({ 'a.js': 'module.exports = 1' }, { dependencies: cached(server, { root: '/node_modules' }) }))
  assert.deepEqual(runtime.fs.readdirSync('/'), ['a.js'])
  assert.throws(() => runtime.createRequire('/probe.cjs')('missing'), { code: 'MODULE_NOT_FOUND' })
  assert.deepEqual(server.asked, ['list /node_modules'])
})

// A package tarball as the registry serves it: ustar entries under package/, gzipped. `long` names one path past
// ustar's 100 bytes, written through a pax header.
async function packageTarball(files) {
  const blocks = []
  const header = (name, size, type = '0') => {
    const block = new Uint8Array(512)
    block.set(new TextEncoder().encode(name.slice(0, 100)), 0)
    block.set(new TextEncoder().encode(size.toString(8).padStart(11, '0')), 124)
    block[156] = type.charCodeAt(0)
    block.set(new TextEncoder().encode('ustar'), 257)
    return block
  }
  const pad = (bytes) => { const out = new Uint8Array(Math.ceil(bytes.length / 512) * 512); out.set(bytes); return out }
  for (const [name, text] of Object.entries(files)) {
    const body = new TextEncoder().encode(text)
    const path = `package/${name}`
    if (path.length > 100) {
      const record = `path=${path}\n`
      const pax = new TextEncoder().encode(`${record.length + String(record.length + 3).length + 1} ${record}`)
      blocks.push(header('PaxHeader', pax.length, 'x'), pad(pax))
    }
    blocks.push(header(path, body.length), pad(body))
  }
  blocks.push(new Uint8Array(1024))
  const tar = new Uint8Array(blocks.reduce((sum, one) => sum + one.length, 0))
  let offset = 0
  for (const block of blocks) tar.set(block, offset), offset += block.length
  const gzipped = new Uint8Array(await new Response(new Blob([tar]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-512', gzipped))
  return { bytes: gzipped, integrity: `sha512-${Buffer.from(digest).toString('base64')}` }
}

function fakeRegistry(tarballs) {
  const fetched = []
  const fetch = async (url) => {
    fetched.push(url)
    const found = tarballs[url]
    return found ? new Response(found) : new Response('not found', { status: 404 })
  }
  const stored = new Map()
  const cache = { match: async (url) => stored.has(url) ? new Response(stored.get(url)) : undefined,
    put: async (url, response) => { stored.set(url, new Uint8Array(await response.arrayBuffer())) }, delete: async (url) => stored.delete(url) }
  return { fetch, cache, fetched }
}

const quiet = { log: () => {}, warn: () => {} }

async function nextWithSWC(integrity) {
  const next = await packageTarball({ 'package.json': '{"version":"1.0.0"}' })
  const swc = await packageTarball({ 'package.json': '{"version":"1.0.0"}', 'bin/compiler.wasm': 'original' })
  const name = '@next/swc-wasm-nodejs'
  const tarball = `https://registry.npmjs.org/${name}/-/swc-wasm-nodejs-1.0.0.tgz`
  const metadata = `https://registry.npmjs.org/${name}/1.0.0`
  const lock = JSON.stringify({ packages: {
    next: ['next@1.0.0', '', {}, next.integrity],
    [name]: [`${name}@1.0.0`, '', {}, swc.integrity],
  } })
  const registry = fakeRegistry({
    'https://registry.npmjs.org/next/-/next-1.0.0.tgz': next.bytes,
    [tarball]: swc.bytes,
    [metadata]: JSON.stringify({ dist: { tarball, integrity: integrity ?? swc.integrity } }),
  })
  const project = suppliedFiles({ 'package.json': '{}', 'bun.lock': lock })
  return { name, tarball, project, registry }
}

test('install reuses the verified SWC archive and gives Next an independent copy', async () => {
  const { name, tarball, project, registry } = await nextWithSWC()
  assert.equal(await install({ project, ...registry, cache: null, ...quiet }), 0)
  assert.equal(registry.fetched.filter((url) => url === tarball).length, 1)
  const path = `/node_modules/next/wasm/${name}/bin/compiler.wasm`
  project.write(`/node_modules/${name}/bin/compiler.wasm`, 'edited')
  assert.equal(new TextDecoder().decode(project.send('read', path).body), 'original')
})

test('install checks registry integrity even when the SWC URL matches', async () => {
  const { name, project, registry } = await nextWithSWC('sha512-wrong')
  const warnings = []
  assert.equal(await install({ project, ...registry, ...quiet, warn: (line) => warnings.push(line) }), 1)
  assert.match(warnings.join('\n'), /integrity/)
  assert.equal(project.send('stat', `/node_modules/next/wasm/${name}/package.json`).status, 404)
})

test('install places what bun.lock lists, nested where it says, and the runtime runs on it; again, from the cache', async () => {
  const dep = await packageTarball({ 'package.json': '{"name":"dep","main":"index.js"}', 'index.js': 'module.exports = require("inner") + 1' })
  const inner = await packageTarball({ 'package.json': '{"name":"inner"}', 'index.js': 'module.exports = 41', [`${'deep/'.repeat(25)}file.js`]: 'long' })
  const registry = fakeRegistry({ 'https://registry.npmjs.org/dep/-/dep-1.0.0.tgz': dep.bytes, 'https://registry.npmjs.org/inner/-/inner-2.0.0.tgz': inner.bytes })
  const lock = `{
    "lockfileVersion": 1,
    "packages": {
      "dep": ["dep@1.0.0", "", { "dependencies": { "inner": "^2" } }, "${dep.integrity}"],
      "dep/inner": ["inner@2.0.0", "", {}, "${inner.integrity}"],
      "native-darwin": ["native-darwin@1.0.0", "", { "os": "darwin", "cpu": "arm64" }, "sha512-x"],
    },
  }`
  const project = suppliedFiles({ 'package.json': '{"dependencies":{"dep":"^1"}}', 'bun.lock': lock, 'main.js': 'module.exports = require("dep")' })
  assert.equal(await install({ project, ...registry, ...quiet }), 0)
  assert.equal(createRuntime(project).createRequire('/probe.cjs')('./main.js'), 42)
  assert.equal(project.send('stat', `/node_modules/dep/node_modules/inner/${'deep/'.repeat(25)}file.js`).status, 200)
  assert.equal(registry.fetched.length, 2)
  assert.equal(await install({ project: suppliedFiles({ 'package.json': '{}', 'bun.lock': lock }), ...registry, ...quiet }), 0)
  assert.equal(registry.fetched.length, 2)
})

test('install adds from the registry what package.json asks for and the lockfile doesn\'t list', async () => {
  const dep = await packageTarball({ 'package.json': '{"name":"dep"}', 'index.js': 'module.exports = 1' })
  const added = await packageTarball({ 'package.json': '{"name":"added"}', 'index.js': 'module.exports = 2' })
  const tarball = 'https://registry.npmjs.org/added/-/added-3.1.0.tgz'
  const registry = fakeRegistry({ 'https://example.test/dep-1.0.0.tgz': dep.bytes, [tarball]: added.bytes,
    'https://registry.npmjs.org/added': JSON.stringify({ name: 'added', 'dist-tags': { latest: '3.1.0' },
      versions: { '3.1.0': { name: 'added', version: '3.1.0', dist: { tarball, integrity: added.integrity } } } }) })
  const lock = JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' },
    'node_modules/dep': { version: '1.0.0', resolved: 'https://example.test/dep-1.0.0.tgz', integrity: dep.integrity } } })
  const project = suppliedFiles({ 'package.json': '{"dependencies":{"dep":"^1"},"devDependencies":{"added":"^3"}}', 'package-lock.json': lock })
  assert.equal(await install({ project, ...registry, ...quiet }), 0)
  assert.equal(new TextDecoder().decode(project.send('read', '/node_modules/added/index.js').body), 'module.exports = 2')
  assert.equal(new TextDecoder().decode(project.send('read', '/node_modules/dep/index.js').body), 'module.exports = 1')
})

test('addToPackageJSON puts packages where npm install -D would, at the latest version, keeping the file\'s layout', async () => {
  const fetch = async (url) => new Response(JSON.stringify({ 'dist-tags': { latest: url.endsWith('%2freact') ? '19.2.0' : '5.9.3' } }))
  const text = '{\n    "name": "app",\n    "dependencies": {\n        "typescript": "^5", "next": "15.0.0"\n    }\n}\n'
  const changed = await addToPackageJSON(text, { packages: [{ name: 'typescript' }, { name: '@types/react' }, { name: 'zod', range: '^3' }], dev: true }, { fetch })
  assert.equal(changed, `${JSON.stringify({ name: 'app', dependencies: { next: '15.0.0' },
    devDependencies: { '@types/react': '^19.2.0', typescript: '^5.9.3', zod: '^3' } }, null, '    ')}\n`)
})

test('install reads package-lock.json, and refuses a tarball that doesn\'t match its integrity', async () => {
  const dep = await packageTarball({ 'package.json': '{"name":"dep"}', 'index.js': 'module.exports = 1' })
  const registry = fakeRegistry({ 'https://example.test/dep-1.0.0.tgz': dep.bytes })
  const lock = (integrity) => JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' },
    'node_modules/dep': { version: '1.0.0', resolved: 'https://example.test/dep-1.0.0.tgz', integrity },
    'node_modules/dep/node_modules/bundled': { version: '1.0.0', inBundle: true } } })
  const good = suppliedFiles({ 'package.json': '{}', 'package-lock.json': lock(dep.integrity) })
  assert.equal(await install({ project: good, ...registry, ...quiet }), 0)
  assert.equal(new TextDecoder().decode(good.send('read', '/node_modules/dep/index.js').body), 'module.exports = 1')
  const said = []
  const bad = suppliedFiles({ 'package.json': '{}', 'package-lock.json': lock('sha512-AAAA') })
  assert.equal(await install({ project: bad, ...registry, log: () => {}, warn: (text) => said.push(text) }), 1)
  assert.match(said.join(), /doesn't match the lockfile's integrity/)
})

test('install takes a file: archive from the project, from each lockfile, and its dependencies from the registry', async () => {
  const ui = await packageTarball({ 'package.json': '{"name":"@example/ui","version":"0.1.52","dependencies":{"ms":"^2"}}', 'index.js': 'module.exports = require("ms") + 1' })
  const ms = await packageTarball({ 'package.json': '{"name":"ms"}', 'index.js': 'module.exports = 41' })
  const registry = fakeRegistry({ 'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz': ms.bytes })
  const tgz = 'vendor/example-ui-0.1.52.tgz'
  const locks = {
    'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': { name: 'app' },
      'node_modules/@example/ui': { version: '0.1.52', resolved: `file:${tgz}`, integrity: ui.integrity },
      'node_modules/ms': { version: '2.1.3', resolved: 'https://registry.npmjs.org/ms/-/ms-2.1.3.tgz', integrity: ms.integrity } } }),
    'bun.lock': `{ "lockfileVersion": 1, "packages": {
      "@example/ui": ["@example/ui@${tgz}", { "dependencies": { "ms": "^2" } }, "${ui.integrity}"],
      "ms": ["ms@2.1.3", "", {}, "${ms.integrity}"], } }`,
    'pnpm-lock.yaml': `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      '@example/ui':
        specifier: file:${tgz}
        version: file:${tgz}
packages:
  '@example/ui@file:${tgz}':
    resolution: {integrity: ${ui.integrity}, tarball: file:${tgz}}
    version: 0.1.52
  ms@2.1.3:
    resolution: {integrity: ${ms.integrity}}
snapshots:
  '@example/ui@file:${tgz}':
    dependencies:
      ms: 2.1.3
  ms@2.1.3: {}
`,
  }
  const manifest = JSON.stringify({ dependencies: { '@example/ui': `file:${tgz}` } })
  for (const [lockfile, lock] of Object.entries(locks)) {
    const said = []
    const project = suppliedFiles({ 'package.json': manifest, [lockfile]: lock, [tgz]: ui.bytes, 'main.js': 'module.exports = require("@example/ui")' })
    assert.equal(await install({ project, ...registry, log: () => {}, warn: (text) => said.push(text) }), 0, `${lockfile}: ${said}`)
    assert.equal(createRuntime(project).createRequire('/probe.cjs')('./main.js'), 42, lockfile)
  }
  assert.ok(registry.fetched.every((url) => url.startsWith('https://')))

  const said = []
  const warn = (text) => said.push(text)
  const missing = suppliedFiles({ 'package.json': manifest, 'package-lock.json': locks['package-lock.json'] })
  assert.equal(await install({ project: missing, ...registry, log: () => {}, warn }), 1)
  assert.match(said.at(-1), /vendor\/example-ui-0\.1\.52\.tgz, which the lockfile installs it from, isn't in the project/)
  const tampered = suppliedFiles({ 'package.json': manifest, 'package-lock.json': locks['package-lock.json'], [tgz]: ms.bytes })
  assert.equal(await install({ project: tampered, ...registry, log: () => {}, warn }), 1)
  assert.match(said.at(-1), /doesn't match the lockfile's integrity/)
  const outside = suppliedFiles({ 'package.json': manifest, 'package-lock.json': locks['package-lock.json'].replace(`file:${tgz}`, 'file:../x.tgz') })
  assert.equal(await install({ project: outside, ...registry, log: () => {}, warn }), 1)
  assert.match(said.at(-1), /file:\.\.\/x\.tgz is outside the project/)
})

test('install warns about skipped dependency scripts', async () => {
  const scripted = await packageTarball({ 'package.json': '{"name":"scripted","scripts":{"postinstall":"node build.js"}}' })
  const registry = fakeRegistry({ 'https://registry.npmjs.org/scripted/-/scripted-1.0.0.tgz': scripted.bytes })
  const said = []
  const warn = (text) => said.push(text)
  const project = suppliedFiles({ 'package.json': '{}', 'bun.lock': `{"packages":{"scripted":["scripted@1.0.0","",{},"${scripted.integrity}"]}}` })
  assert.equal(await install({ project, ...registry, log: () => {}, warn }), 0)
  assert.match(said.join(), /install scripts.*: scripted/)
})

test('install adds Rolldown\'s WebAssembly build a lockfile leaves out, with its dependencies nested inside it', async () => {
  const pkg = (name, version, main) => packageTarball({ 'package.json': JSON.stringify({ name, version }), 'index.js': main })
  const tarballs = {
    'rolldown@1.2.12': await pkg('rolldown', '1.2.12', 'module.exports = "rolldown"'),
    'runtime@1.0.0': await pkg('runtime', '1.0.0', 'module.exports = "runtime 1"'),
    '@rolldown/binding-wasm32-wasi@1.2.12': await pkg('@rolldown/binding-wasm32-wasi', '1.2.12', 'module.exports = require("runtime")'),
    'runtime@2.0.0': await pkg('runtime', '2.0.0', 'module.exports = "runtime 2"'),
  }
  const url = (id) => {
    const at = id.lastIndexOf('@')
    const name = id.slice(0, at)
    return `https://registry.npmjs.org/${name}/-/${name.slice(name.lastIndexOf('/') + 1)}-${id.slice(at + 1)}.tgz`
  }
  const binding = { 'dist-tags': { latest: '1.2.12' }, versions: { '1.2.12': { cpu: ['wasm32'], dependencies: { runtime: '^2' },
    dist: { tarball: url('@rolldown/binding-wasm32-wasi@1.2.12'), integrity: tarballs['@rolldown/binding-wasm32-wasi@1.2.12'].integrity } } } }
  const runtime = { 'dist-tags': { latest: '2.0.0' }, versions: { '2.0.0': { dist: { tarball: url('runtime@2.0.0'), integrity: tarballs['runtime@2.0.0'].integrity } } } }
  const registry = fakeRegistry({
    ...Object.fromEntries(Object.entries(tarballs).map(([id, { bytes }]) => [url(id), bytes])),
    'https://registry.npmjs.org/@rolldown%2fbinding-wasm32-wasi': JSON.stringify(binding),
    'https://registry.npmjs.org/runtime': JSON.stringify(runtime),
  })
  const lock = `{
    "lockfileVersion": 1,
    "packages": {
      "rolldown": ["rolldown@1.2.12", "", { "optionalDependencies": { "@rolldown/binding-darwin-arm64": "1.2.12" } }, "${tarballs['rolldown@1.2.12'].integrity}"],
      "@rolldown/binding-darwin-arm64": ["@rolldown/binding-darwin-arm64@1.2.12", "", { "os": "darwin", "cpu": "arm64" }, "sha512-x"],
      "runtime": ["runtime@1.0.0", "", {}, "${tarballs['runtime@1.0.0'].integrity}"],
    },
  }`
  const said = []
  const project = suppliedFiles({ 'package.json': '{"dependencies":{"rolldown":"^1","runtime":"^1"}}', 'bun.lock': lock,
    'main.js': 'module.exports = require("@rolldown/binding-wasm32-wasi") + ", " + require("runtime")' })
  assert.equal(await install({ project, ...registry, log: (text) => said.push(text), warn: (text) => said.push(text) }), 0, said.join('\n'))
  // The lockfile's runtime@1 stays where it was; the build's runtime@2 is its own.
  assert.equal(createRuntime(project).createRequire('/probe.cjs')('./main.js'), 'runtime 2, runtime 1')
  assert.equal(project.send('stat', '/node_modules/@rolldown/binding-wasm32-wasi/node_modules/runtime/index.js').status, 200)
  assert.match(said.join('\n'), /Added @rolldown\/binding-wasm32-wasi@1\.2\.12, which the runtime loads in place of rolldown's native code/)
  assert.match(said.join('\n'), /Added 4 packages/)
})

test('install goes on without a stand-in the registry has no version of: sharp 0.31 predates @img/sharp-wasm32', async () => {
  const sharp = await packageTarball({ 'package.json': '{"name":"sharp","version":"0.31.3"}', 'index.js': 'module.exports = "sharp"' })
  const wasm = { 'dist-tags': { latest: '0.34.5' }, versions: { '0.34.5': { dist: { tarball: 'https://registry.npmjs.org/x.tgz', integrity: 'sha512-x' } } } }
  const registry = fakeRegistry({ 'https://registry.npmjs.org/sharp/-/sharp-0.31.3.tgz': sharp.bytes,
    'https://registry.npmjs.org/@img%2fsharp-wasm32': JSON.stringify(wasm) })
  const lock = `{ "lockfileVersion": 1, "packages": { "sharp": ["sharp@0.31.3", "", {}, "${sharp.integrity}"] } }`
  const said = []
  const project = suppliedFiles({ 'package.json': '{"dependencies":{"sharp":"0.31.3"}}', 'bun.lock': lock })
  assert.equal(await install({ project, ...registry, log: () => {}, warn: (text) => said.push(text) }), 0, said.join('\n'))
  assert.match(said.join('\n'), /@img\/sharp-wasm32@0\.31\.3 couldn't be added, so sharp's native code won't load: No version of @img\/sharp-wasm32 matches 0\.31\.3/)
  assert.equal(project.send('stat', '/node_modules/sharp/index.js').status, 200)
})

test('without a lockfile, install resolves package.json\'s ranges from the registry, nesting a version that conflicts', async () => {
  const pkg = (name, version, main, extra = {}) => packageTarball({ 'package.json': JSON.stringify({ name, version, ...extra }), 'index.js': main })
  const tarballs = {
    'a@1.0.0': await pkg('a', '1.0.0', 'module.exports = "a+" + require("c") + "+" + require("react")'),
    'b@1.0.0': await pkg('b', '1.0.0', 'module.exports = "b+" + require("c")'),
    'c@1.1.0': await pkg('c', '1.1.0', 'module.exports = "c1"'),
    'c@2.0.0': await pkg('c', '2.0.0', 'module.exports = "c2"'),
    'react@19.0.0': await pkg('react', '19.0.0', 'module.exports = "react"'),
  }
  const url = (id) => `https://registry.npmjs.org/${id.split('@')[0]}/-/${id.replace('@', '-')}.tgz`
  const version = (id, extra = {}) => ({ [id.split('@')[1]]: { dist: { tarball: url(id), integrity: tarballs[id]?.integrity }, ...extra } })
  const documents = {
    a: { 'dist-tags': { latest: '1.0.0' }, versions: version('a@1.0.0', { dependencies: { c: '^1' }, peerDependencies: { react: '>=18' },
      optionalDependencies: { 'a-darwin': '1.0.0' } }) },
    'a-darwin': { 'dist-tags': { latest: '1.0.0' }, versions: version('a-darwin@1.0.0', { os: ['darwin'] }) },
    b: { 'dist-tags': { latest: '1.0.0' }, versions: version('b@1.0.0', { dependencies: { c: '^2' } }) },
    c: { 'dist-tags': { latest: '2.0.0' }, versions: { ...version('c@1.0.0'), ...version('c@1.1.0'), ...version('c@2.0.0') } },
    react: { 'dist-tags': { latest: '19.0.0' }, versions: version('react@19.0.0') },
  }
  const registry = fakeRegistry({
    ...Object.fromEntries(Object.entries(tarballs).map(([id, { bytes }]) => [url(id), bytes])),
    ...Object.fromEntries(Object.entries(documents).map(([name, doc]) => [`https://registry.npmjs.org/${name}`, JSON.stringify(doc)])),
  })
  const said = []
  const project = suppliedFiles({
    'package.json': '{"dependencies":{"a":"^1","b":"^1","from-git":"github:x/y"}}',
    'main.js': 'module.exports = require("a") + " " + require("b")',
  })
  assert.equal(await install({ project, ...registry, log: () => {}, warn: (text) => said.push(text) }), 0, said.join('\n'))
  assert.equal(createRuntime(project).createRequire('/probe.cjs')('./main.js'), 'a+c1+react b+c2')
  assert.equal(project.send('stat', '/node_modules/b/node_modules/c/index.js').status, 200)
  assert.equal(project.send('stat', '/node_modules/a-darwin').status, 404)
  assert.match(said.join(), /from-git@github:x\/y isn't a registry package/)
})

test('bun.lock\'s trailing commas parse, inside strings left alone', () => {
  assert.deepEqual(parseLoose('{ "a": [1, 2,], "b": "x,}", }'), { a: [1, 2], b: 'x,}' })
})

test('an ES module may await at its top level, declare its own __dirname, and hold "import.meta" in its strings', async () => {
  const modules = {
    '/app/package.json': '{"type":"module"}',
    '/app/main.js': [
      'import { value } from "./other.js"',
      'const __dirname = "mine"',
      'const template = "new URL(\'./x\', import.meta.url)"',
      'export const before = value',
      'export const where = __dirname',
      'export const file = import.meta.url',
      'export { template }',
      'if (globalThis.neverSet) await null',
      'await Promise.resolve()',
      'export const after = "awaited"',
    ].join('\n'),
    '/app/other.js': 'export const value = 1',
  }
  const encoder = new TextEncoder()
  const ok = (value) => ({ status: 200, body: encoder.encode(JSON.stringify(value)) })
  const send = (op, path) => {
    const folders = new Set(['/', '/app'])
    if (op === 'stat' || op === 'lstat') return folders.has(path) ? ok({ mode: 0o040755, size: 0, mtimeMs: 0 })
      : path in modules ? ok({ mode: 0o100644, size: modules[path].length, mtimeMs: 0 }) : { status: 404, body: encoder.encode('{"code":"ENOENT"}') }
    if (op === 'read') return path in modules ? { status: 200, body: encoder.encode(modules[path]) } : { status: 404, body: encoder.encode('{"code":"ENOENT"}') }
    if (op === 'realpath') return ok({ path })
    if (op === 'readdir') return ok([])
    return { status: 404, body: encoder.encode('{"code":"ENOENT"}') }
  }
  const runtime = createRuntime({ send, sendAsync: async (op, path) => send(op, path) })
  const exported = runtime.createRequire('/app/probe.cjs')('./main.js')
  assert.equal(exported.before, 1)
  assert.equal(exported.where, 'mine')
  assert.equal(exported.file, 'file:///app/main.js')
  assert.equal(exported.template, "new URL('./x', import.meta.url)")
  assert.equal(exported.after, undefined)
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(exported.after, 'awaited')
})

test('a project mounted at /project: / holds it alone, paths answer with the mount, and changes name it', async () => {
  const project = suppliedFiles({ 'package.json': '{"main":"index.js"}', 'index.js': 'module.exports = __filename' })
  const runtime = createRuntime(mountAt(project))
  assert.deepEqual(runtime.fs.readdirSync('/'), ['project'])
  assert.equal(runtime.fs.realpathSync('/project/index.js'), '/project/index.js')
  assert.equal(runtime.createRequire('/project/probe.cjs')('./'), '/project/index.js')
  assert.equal(runtime.fs.existsSync('/index.js'), false)
  runtime.fs.mkdirSync('/project/cache/temp', { recursive: true })
  runtime.fs.writeFileSync('/project/cache/temp/a.js', 'a')
  runtime.fs.renameSync('/project/cache/temp', '/project/cache/done')
  assert.equal(runtime.fs.readFileSync('/project/cache/done/a.js', 'utf8'), 'a')
  project.write('index.js', 'changed')
  assert.deepEqual(await mountAt(project).changes(), [{ path: '/project/index.js', kind: 'changed' }])
})

test('pnpm installs nested version conflicts, aliases, and cyclic dependencies from v9 snapshots', async () => {
  const make = (name, value) => packageTarball({ 'package.json': JSON.stringify({ name, main: 'index.js' }), 'index.js': value })
  const first = await make('dep', 'module.exports = 1')
  const second = await make('dep', 'module.exports = 2')
  const parent = await make('parent', 'module.exports = require("dep")')
  const registry = fakeRegistry({
    'https://registry.npmjs.org/dep/-/dep-1.0.0.tgz': first.bytes,
    'https://registry.npmjs.org/dep/-/dep-2.0.0.tgz': second.bytes,
    'https://registry.npmjs.org/parent/-/parent-1.0.0.tgz': parent.bytes,
  })
  const lock = JSON.stringify({ lockfileVersion: '9.0', importers: { '.': { dependencies: {
    dep: { version: '1.0.0' }, parent: { version: '1.0.0' }, alias: { version: 'dep@2.0.0' },
  } } }, packages: {
    'dep@1.0.0': { resolution: { integrity: first.integrity } },
    'dep@2.0.0': { resolution: { integrity: second.integrity } },
    'parent@1.0.0': { resolution: { integrity: parent.integrity } },
  }, snapshots: {
    'dep@1.0.0': {}, 'dep@2.0.0': { dependencies: { parent: '1.0.0' } },
    'parent@1.0.0': { dependencies: { dep: '2.0.0' } },
  } })
  const project = suppliedFiles({ 'package.json': '{}', 'pnpm-lock.yaml': lock })
  assert.equal(await install({ project, ...registry, ...quiet }), 0)
  const require = createRuntime(project).createRequire('/probe.cjs')
  assert.equal(require('dep'), 1)
  assert.equal(require('parent'), 2)
  assert.equal(require('alias'), 2)
})

test('a pnpm lockfile with a key written twice still installs', async () => {
  const dep = await packageTarball({ 'package.json': JSON.stringify({ name: 'dep', main: 'index.js' }), 'index.js': 'module.exports = 1' })
  const registry = fakeRegistry({ 'https://registry.npmjs.org/dep/-/dep-1.0.0.tgz': dep.bytes })
  const lock = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      dep: { specifier: ^1.0.0, version: 1.0.0 }
packages:
  dep@1.0.0:
    resolution: { integrity: ${dep.integrity} }
snapshots:
  dep@1.0.0: {}
  dep@1.0.0: {}
`
  const project = suppliedFiles({ 'package.json': '{}', 'pnpm-lock.yaml': lock })
  assert.equal(await install({ project, ...registry, ...quiet }), 0)
  assert.equal(createRuntime(project).createRequire('/probe.cjs')('dep'), 1)
})

test('require goes through Module._resolveFilename when code replaces it, as Next 13 sends react to its own copy', () => {
  const project = suppliedFiles({
    'package.json': '{}',
    'node_modules/react/index.js': 'module.exports = "installed"',
    'node_modules/next/compiled/react/index.js': 'module.exports = "next\'s"',
    'hook.js': `const mod = require('module')
      const original = mod._resolveFilename
      mod._resolveFilename = function (request, parent, isMain, options) {
        return original.call(mod, request === 'react' ? require.resolve('next/compiled/react') : request, parent, isMain, options)
      }`,
  })
  const require = createRuntime(project).createRequire('/probe.cjs')
  assert.equal(require('react'), 'installed')
  delete require.cache['/node_modules/react/index.js']
  require('./hook.js')
  assert.equal(require.resolve('react'), '/node_modules/next/compiled/react/index.js')
  assert.equal(require('react'), "next's")
  assert.equal(require('./hook.js') !== undefined, true)
})

test("a forked child has its own global: it reads the page's and its own, not what its parent set", async () => {
  const project = suppliedFiles({
    'package.json': '{}',
    // As Next 13's render worker: it calls global._nextDeleteCache only if it set one itself.
    'child.js': `process.on('message', () => {
      const seen = { inherited: typeof global._nextDeleteCache, sameAsThis: global === globalThis, url: typeof global.URL,
        timer: typeof global.setTimeout(() => {}, 0), atob: global.atob('b2s='), process: global.process === process }
      global._childSet = 1
      seen.own = [global._childSet, globalThis._childSet, _childSet]
      process.send(seen)
    })`,
  })
  const runtime = createRuntime(project)
  globalThis._nextDeleteCache = () => {}
  try {
    const child = runtime.builtins.get('child_process').fork('/child.js')
    const seen = await new Promise((resolve) => { child.once('message', resolve); child.send('go') })
    assert.deepEqual(seen, { inherited: 'undefined', sameAsThis: true, url: 'function', timer: 'object', atob: 'ok', process: true, own: [1, 1, 1] })
    child.kill()
  } finally {
    delete globalThis._nextDeleteCache
    delete globalThis._childSet
  }
})

test('pnpm 7 and 8 lockfiles (versions 5 and 6) install the same graph as version 9', async () => {
  const make = (name, value) => packageTarball({ 'package.json': JSON.stringify({ name, main: 'index.js' }), 'index.js': value })
  const first = await make('dep', 'module.exports = 1')
  const second = await make('dep', 'module.exports = 2')
  const parent = await make('parent', 'module.exports = require("dep")')
  const tarballs = {
    'https://registry.npmjs.org/dep/-/dep-1.0.0.tgz': first.bytes,
    'https://registry.npmjs.org/dep/-/dep-2.0.0.tgz': second.bytes,
    'https://registry.npmjs.org/parent/-/parent-1.0.0.tgz': parent.bytes,
  }
  const version6 = JSON.stringify({ lockfileVersion: '6.1', dependencies: {
    dep: { specifier: '^1', version: '1.0.0' }, parent: { specifier: '^1', version: '1.0.0(dep@2.0.0)' }, alias: { specifier: 'npm:dep@2', version: '/dep@2.0.0' },
  }, packages: {
    '/dep@1.0.0': { resolution: { integrity: first.integrity } },
    '/dep@2.0.0': { resolution: { integrity: second.integrity }, dependencies: { parent: '1.0.0(dep@2.0.0)' } },
    '/parent@1.0.0(dep@2.0.0)': { resolution: { integrity: parent.integrity }, dependencies: { dep: '2.0.0' } },
  } })
  const version5 = JSON.stringify({ lockfileVersion: 5.4, specifiers: { dep: '^1', parent: '^1', alias: 'npm:dep@2' }, dependencies: {
    dep: '1.0.0', parent: '1.0.0_dep@2.0.0', alias: '/dep/2.0.0',
  }, packages: {
    '/dep/1.0.0': { resolution: { integrity: first.integrity } },
    '/dep/2.0.0': { resolution: { integrity: second.integrity }, dependencies: { parent: '1.0.0_dep@2.0.0' } },
    '/parent/1.0.0_dep@2.0.0': { resolution: { integrity: parent.integrity }, dependencies: { dep: '2.0.0' } },
  } })
  for (const lock of [version6, version5]) {
    const project = suppliedFiles({ 'package.json': '{}', 'pnpm-lock.yaml': lock })
    assert.equal(await install({ project, ...fakeRegistry(tarballs), ...quiet }), 0)
    const require = createRuntime(project).createRequire('/probe.cjs')
    assert.equal(require('dep'), 1)
    assert.equal(require('parent'), 2)
    assert.equal(require('alias'), 2)
  }
})

test('a thread reads and edits files another worker holds, synchronously, a large body and a second port included', async () => {
  const { Worker, MessageChannel } = await import('node:worker_threads')
  const { files } = await import('../src/files.js')
  const { serveFiles } = await import('../src/port-files.js')
  const big = 'x'.repeat((1 << 20) + 5)
  const held = files({ '/a.txt': 'hello', '/big.txt': big })
  const channel = new MessageChannel()
  serveFiles(channel.port1, held)
  const thread = new Worker(`
    const { workerData, parentPort } = require('node:worker_threads')
    import(workerData.module).then(({ heldFiles, portFiles }) => {
      const remote = heldFiles(workerData.port)
      const text = (response) => new TextDecoder().decode(response.body)
      const results = { read: text(remote.send('read', '/a.txt')), big: remote.send('read', '/big.txt').body.length }
      remote.write('/b.txt', 'written')
      results.written = text(remote.send('read', '/b.txt'))
      try { remote.rename('/missing.txt', '/moved.txt'); results.renamed = 'no error' } catch (error) { results.renamed = error.code ?? 'no code' }
      results.missing = remote.send('read', '/nope').status
      const second = portFiles(remote.connect())
      results.second = text(second.send('read', '/a.txt'))
      parentPort.postMessage(results)
    })`, { eval: true, workerData: { port: channel.port2, module: new URL('../src/port-files.js', import.meta.url).href }, transferList: [channel.port2] })
  const results = await new Promise((resolve, reject) => { thread.once('message', resolve); thread.once('error', reject) })
  await thread.terminate()
  channel.port1.close()
  assert.deepEqual(results, { read: 'hello', big: big.length, written: 'written', renamed: 'ENOENT', missing: 404, second: 'hello' })
  assert.equal(new TextDecoder().decode(held.send('read', '/b.txt').body), 'written')
})

// A worker holding a client of the holder this thread serves (heldFiles on a port of `serve`'s): `run(code)` runs
// `code` there, with `remote`, `text` and `shared` (a SharedArrayBuffer of its own, given at the start) in scope, and
// answers with its value. This thread only answers the holder, so it never blocks.
async function heldClient(serve, shared = new SharedArrayBuffer(4)) {
  const { Worker, MessageChannel } = await import('node:worker_threads')
  const channel = new MessageChannel()
  serve(channel.port1)
  const thread = new Worker(`
    const { workerData, parentPort } = require('node:worker_threads')
    const AsyncFunction = (async () => {}).constructor
    import(workerData.module).then(({ heldFiles }) => {
      const remote = heldFiles(workerData.port)
      const text = (response) => new TextDecoder().decode(response.body)
      parentPort.on('message', async ({ id, code }) => {
        try {
          parentPort.postMessage({ id, value: await new AsyncFunction('remote', 'text', 'shared', code)(remote, text, workerData.shared) })
        } catch (error) {
          parentPort.postMessage({ id, error: error.stack })
        }
      })
      parentPort.postMessage({ ready: true })
    })`,
  { eval: true, workerData: { shared, port: channel.port2, module: new URL('../src/port-files.js', import.meta.url).href }, transferList: [channel.port2] })
  await new Promise((resolve, reject) => { thread.once('message', resolve); thread.once('error', reject) })
  let next = 0
  return {
    run(code) {
      const id = next++
      return new Promise((resolve, reject) => {
        const answered = (message) => {
          if (message.id !== id) return
          thread.off('message', answered)
          message.error ? reject(new Error(message.error)) : resolve(message.value)
        }
        thread.on('message', answered)
        thread.postMessage({ id, code })
      })
    },
    end: () => thread.terminate(),
  }
}

test("every client of a holder hears the others' writes, not its own; edits made through the holder reach them all", async () => {
  const { files } = await import('../src/files.js')
  const { serveFiles, changeHub } = await import('../src/port-files.js')
  const held = files({ '/a.txt': 'a' })
  const hub = changeHub(held)
  const serve = (port) => serveFiles(port, held, { hub })
  const [watcher, writer, idle] = await Promise.all([heldClient(serve), heldClient(serve), heldClient(serve)])
  try {
    // A client is told of changes once it watches (asks for them): `idle` never does.
    await watcher.run('return remote.changes()')
    await writer.run('return remote.changes()')
    await writer.run(`
      const bytes = (value) => ({ bytes: new TextEncoder().encode(value) })
      remote.send('write', '/b.txt', bytes('b'))
      remote.send('write', '/a.txt', bytes('A'))
      remote.send('rename', '/b.txt', { to: '/c.txt' })
      remote.send('mkdir', '/node_modules/x', { recursive: true })
      remote.send('write', '/node_modules/x/index.js', bytes('1'))
      remote.send('rm', '/c.txt', {})`)
    // The editor's save goes through the holder's own method.
    held.write('/d.txt', 'd')
    assert.deepEqual(await watcher.run('return remote.changes()'), [
      { path: '/b.txt', kind: 'added' }, { path: '/a.txt', kind: 'changed' },
      { path: '/b.txt', kind: 'removed' }, { path: '/c.txt', kind: 'added' }, { path: '/c.txt', kind: 'removed' },
      { path: '/d.txt', kind: 'added' },
    ])
    assert.deepEqual(await writer.run('return remote.changes()'), [{ path: '/d.txt', kind: 'added' }])
    assert.deepEqual(await watcher.run('return remote.changes()'), [])
    assert.equal(await idle.run("return text(remote.send('read', '/a.txt'))"), 'A')
  } finally {
    await Promise.all([watcher.end(), writer.end(), idle.end()])
  }
})

test('a client blocked waiting on another is no obstacle: the other reads and writes through the holder, then wakes it', async () => {
  const { files } = await import('../src/files.js')
  const { serveFiles, changeHub } = await import('../src/port-files.js')
  const held = files({ '/input.txt': 'question' })
  const hub = changeHub(held)
  const serve = (port) => serveFiles(port, held, { hub })
  const flag = new SharedArrayBuffer(4)
  const [parent, child] = await Promise.all([heldClient(serve, flag), heldClient(serve, flag)])
  try {
    // The parent blocks its thread outright, as a process does waiting synchronously for its child (napi-rs, Emscripten).
    const parentDone = parent.run(`
      const woken = Atomics.wait(new Int32Array(shared), 0, 0, 5000)
      return { woken, answer: text(remote.send('read', '/answer.txt')) }`)
    const childDone = child.run(`
      const question = text(remote.send('read', '/input.txt'))
      remote.send('write', '/answer.txt', { bytes: new TextEncoder().encode(question + ' answered') })
      const flag = new Int32Array(shared)
      Atomics.store(flag, 0, 1)
      Atomics.notify(flag, 0)
      return question`)
    assert.equal(await childDone, 'question')
    assert.deepEqual(await parentDone, { woken: 'ok', answer: 'question answered' })
  } finally {
    await Promise.all([parent.end(), child.end()])
  }
})

test('an ES module that declares its own require, or its own module, keeps it, and its imports still load', () => {
  const modules = {
    '/app/package.json': '{"type":"module"}',
    '/app/main.js': 'import { value } from "./other.js"\nimport { createRequire } from "node:module"\nimport { own } from "./own-module.js"\nconst require = createRequire(import.meta.url)\nexport const both = value + require("./data.cjs") + own',
    '/app/own-module.js': 'import { value } from "./other.js"\nconst module = { value }\nexport const own = module.value - 1',
    '/app/other.js': 'export const value = 1',
    '/app/data.cjs': 'module.exports = 41',
  }
  const encoder = new TextEncoder()
  const ok = (value) => ({ status: 200, body: encoder.encode(JSON.stringify(value)) })
  const missing = { status: 404, body: encoder.encode('{"code":"ENOENT"}') }
  const send = (op, path) => {
    if (op === 'stat' || op === 'lstat') return ['/', '/app'].includes(path) ? ok({ mode: 0o040755, size: 0, mtimeMs: 0 })
      : path in modules ? ok({ mode: 0o100644, size: modules[path].length, mtimeMs: 0 }) : missing
    if (op === 'read') return path in modules ? { status: 200, body: encoder.encode(modules[path]) } : missing
    if (op === 'realpath') return ok({ path })
    return ok([])
  }
  const runtime = createRuntime({ send, sendAsync: async (op, path) => send(op, path) })
  assert.equal(runtime.createRequire('/app/probe.cjs')('./main.js').both, 42)
})

test('util.parseArgs, util.stripVTControlCharacters and url.pathToFileURL answer as Node\'s do', async () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), argv: ['/app/cli.js', 'dev', '--port', '4000'] })
  const util = runtime.builtins.get('util')
  const url = runtime.builtins.get('url')
  const nodeUtil = await import('node:util')
  const nodeURL = await import('node:url')
  const config = { options: { port: { type: 'string', short: 'p' }, open: { type: 'boolean' } }, allowPositionals: true }
  assert.deepEqual(util.parseArgs(config), nodeUtil.parseArgs({ ...config, args: ['dev', '--port', '4000'] }))
  assert.throws(() => util.parseArgs({ args: ['--nope'] }), { code: 'ERR_PARSE_ARGS_UNKNOWN_OPTION' })
  assert.equal(util.stripVTControlCharacters('\x1b[31mred\x1b[39m'), 'red')
  for (const path of ['/project/src/routes/index.tsx?tsr-split=component', '/a b/c#d.js', '/x/100%.js']) {
    assert.equal(url.pathToFileURL(path).href, nodeURL.pathToFileURL(path).href)
    assert.equal(url.fileURLToPath(url.pathToFileURL(path)), path)
  }
})

test('a spawned node child lives while it has work, honours --conditions, and ends when done', async () => {
  const modules = {
    '/app/package.json': '{"imports":{"#mode":{"development":"./dev.js","default":"./prod.js"}}}',
    '/app/dev.js': 'module.exports = "development"',
    '/app/prod.js': 'module.exports = "default"',
    '/app/work.js': 'setTimeout(() => process.stdout.write(require("#mode")), 150)',
    '/app/serve.js': 'require("http").createServer(() => {}).listen(4321)',
  }
  const encoder = new TextEncoder()
  const ok = (value) => ({ status: 200, body: encoder.encode(JSON.stringify(value)) })
  const missing = { status: 404, body: encoder.encode('{"code":"ENOENT"}') }
  const send = (op, path) => {
    if (op === 'stat' || op === 'lstat') return ['/', '/app'].includes(path) ? ok({ mode: 0o040755, size: 0, mtimeMs: 0 })
      : path in modules ? ok({ mode: 0o100644, size: modules[path].length, mtimeMs: 0 }) : missing
    if (op === 'read') return path in modules ? { status: 200, body: encoder.encode(modules[path]) } : missing
    if (op === 'realpath') return ok({ path })
    return ok([])
  }
  const runtime = createRuntime({ send, sendAsync: async (op, path) => send(op, path), cwd: '/app' })
  const { spawn } = runtime.builtins.get('child_process')
  const run = (args) => new Promise((resolve) => {
    const child = spawn('node', args)
    let output = ''
    child.stdout.on('data', (text) => (output += text))
    const started = Date.now()
    child.on('exit', (code) => resolve({ code, output, ms: Date.now() - started }))
  })
  const worked = await run(['--conditions=development', 'work.js'])
  assert.equal(worked.code, 0)
  assert.match(worked.output, /development/)
  assert.ok(worked.ms >= 150, `exited after ${worked.ms} ms, before its timer`)
  const serving = spawn('node', ['serve.js'])
  let ended = false
  serving.on('exit', () => (ended = true))
  await new Promise((resolve) => setTimeout(resolve, 600))
  assert.equal(ended, false)
  assert.ok(runtime.http.servers.has(4321))
  // Its server closed, it has nothing left, and ends.
  runtime.http.servers.get(4321).close()
  await new Promise((resolve) => serving.on('exit', resolve))
})

test('a big source\'s import() rewrite is kept in `transforms` and read back by the next runtime', () => {
  const big = (body) => `${body}\n// ${'x'.repeat(40 << 10)}\n`
  const files = {
    'strings.js': big("module.exports = 'import(\"not code\")'"),
    'real.js': big("module.exports = () => import('./target.js')"),
    'target.js': 'module.exports = 41',
  }
  const kept = new Map()
  const transforms = { gets: 0, get(key) { this.gets++; return kept.get(key) }, set(key, code) { kept.set(key, code) } }
  const run = () => {
    const runtime = createRuntime({ ...suppliedFiles(files), transforms })
    return [runtime.require('/strings.js'), runtime.require('/real.js')]
  }
  const [first, firstReal] = run()
  assert.equal(first, 'import("not code")')
  assert.equal(kept.size, 2)
  const values = [...kept.values()]
  assert.equal(values.filter((one) => one === null).length, 1)
  assert.ok(values.some((one) => typeof one === 'string' && one.includes('__repogoImport(')))
  const [second, secondReal] = run()
  assert.equal(second, first)
  assert.equal(transforms.gets, 4)
  return Promise.all([firstReal(), secondReal()]).then(([a, b]) => assert.deepEqual([a.default, b.default], [41, 41]))
})

test('deferred copies to disk wait for flush and go as one batch in order; a static file is read here until then', () => {
  const batches = []
  const singles = []
  const disk = new Map()
  const apply = ([op, path, query = {}, bytes]) => {
    if (op === 'write') disk.set(path, (query.append ? (disk.get(path) ?? '') : '') + new TextDecoder().decode(bytes))
    if (op === 'rename') { disk.set(query.to, disk.get(path)); disk.delete(path) }
    return 200
  }
  const folders = new Set(['/', '/.next', '/.next/static', '/.next/cache'])
  const below = { send: (op, path) => (op === 'read' && disk.has(path) ? { status: 200, body: new TextEncoder().encode(disk.get(path)) }
    : (op === 'stat' || op === 'lstat') && folders.has(path) ? { status: 200, body: new TextEncoder().encode('{"mode":16877,"size":64,"mtimeMs":0}') }
    : { status: 404, body: new TextEncoder().encode('{"code":"ENOENT"}') }) }
  let batchRoute = true
  const layer = memory(below, {
    persist: (...copy) => { singles.push(copy[0] + ' ' + copy[1]); return apply(copy) },
    persistBatch: (copies) => { if (!batchRoute) return null; batches.push(copies.map(([op, path]) => `${op} ${path}`)); return copies.map(apply) },
  })
  layer.deferWrites(true)
  const runtime = createRuntime(layer)
  runtime.fs.writeFileSync('/.next/static/a.js', 'one')
  runtime.fs.writeFileSync('/.next/cache/c.json', '{}')
  runtime.fs.writeFileSync('/.next/static/a.js', 'two')
  assert.deepEqual([batches, singles, disk.size], [[], [], 0])
  assert.equal(runtime.fs.readFileSync('/.next/static/a.js', 'utf8'), 'two')
  layer.flush()
  assert.deepEqual(batches, [['write /.next/static/a.js.repogo-partial', 'rename /.next/static/a.js.repogo-partial',
    'write /.next/cache/c.json', 'write /.next/static/a.js.repogo-partial', 'rename /.next/static/a.js.repogo-partial']])
  assert.equal(disk.get('/.next/static/a.js'), 'two')
  // On disk whole now, read from there.
  assert.equal(runtime.fs.readFileSync('/.next/static/a.js', 'utf8'), 'two')
  // A server without the batch route: each copy alone.
  batchRoute = false
  runtime.fs.writeFileSync('/.next/cache/d.json', '1')
  layer.flush()
  assert.deepEqual(singles, ['write /.next/cache/d.json'])
  layer.deferWrites(false)
})

test('createHash md5 and sha1 (hashes.js) give Node\'s digests, whole, in pieces, after copy, in every encoding', async () => {
  const nodeCrypto = await import('node:crypto')
  const runtime = createRuntime({ send: () => ({ status: 404, body: new Uint8Array() }), sendAsync: async () => ({ status: 404, body: new Uint8Array() }) })
  const crypto = runtime.require('crypto')
  for (const algorithm of ['md5', 'sha1', 'SHA1', 'sha256']) {
    for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 128, 1000, 70000]) {
      const data = nodeCrypto.randomBytes(length)
      const expected = nodeCrypto.createHash(algorithm).update(data).digest('hex')
      assert.equal(crypto.createHash(algorithm).update(data).digest('hex'), expected, `${algorithm} ${length}`)
      const pieces = crypto.createHash(algorithm)
      for (let at = 0; at < length; at += 37) pieces.update(data.subarray(at, at + 37))
      const copy = pieces.copy()
      assert.equal(pieces.digest('hex'), expected)
      assert.equal(copy.update('more').digest('base64'), nodeCrypto.createHash(algorithm).update(data).update('more').digest('base64'))
    }
  }
  assert.equal(crypto.createHash('md5').update('héllo', 'utf8').digest('hex'), nodeCrypto.createHash('md5').update('héllo', 'utf8').digest('hex'))
})

test('zlib streams in the engine\'s formats (native) give what Node reads back, and fail on bad input as Node does', async () => {
  const nodeZlib = await import('node:zlib')
  const runtime = createRuntime({ send: () => ({ status: 404, body: new Uint8Array() }), sendAsync: async () => ({ status: 404, body: new Uint8Array() }) })
  const zlib = runtime.require('zlib')
  const { Buffer } = runtime.require('buffer')
  const data = Buffer.from('const value = "' + 'abc'.repeat(50000) + '"\n'.repeat(3))
  const through = (stream, chunks) => new Promise((resolve, reject) => {
    const out = []
    stream.on('data', (chunk) => out.push(chunk))
    stream.on('end', () => resolve(Buffer.concat(out)))
    stream.on('error', reject)
    for (const chunk of chunks) stream.write(chunk)
    stream.end()
  })
  const same = (a, b) => assert.equal(globalThis.Buffer.from(a).toString('hex'), globalThis.Buffer.from(b).toString('hex'))
  const pieces = [data.subarray(0, 1000), data.subarray(1000, 70000), data.subarray(70000)]
  same(nodeZlib.gunzipSync(await through(zlib.createGzip(), pieces)), data)
  same(nodeZlib.inflateSync(await through(zlib.createDeflate(), pieces)), data)
  same(nodeZlib.inflateRawSync(await through(zlib.createDeflateRaw(), pieces)), data)
  same(await through(zlib.createGunzip(), [nodeZlib.gzipSync(data)]), data)
  same(await through(zlib.createInflate(), [nodeZlib.deflateSync(data)]), data)
  // Options the native compressor doesn't take go to pako, and still give gzip.
  same(nodeZlib.gunzipSync(await through(zlib.createGzip({ level: 1 }), pieces)), data)
  await assert.rejects(through(zlib.createGunzip(), [Buffer.from('not gzip at all')]), { code: 'Z_DATA_ERROR' })
})

test('handed-over files: mkdir, rename and a non-recursive rm as Node has them, and every change reported', () => {
  const reported = []
  const project = suppliedFiles({ 'package.json': '{}', 'app/page.tsx': 'a' }, { onChange: (changes) => reported.push(...changes) })
  assert.deepEqual(reported, [], 'the files handed over are not changes')
  project.mkdir('app/components/ui')
  project.write('app/components/ui/button.tsx', 'b')
  project.rename('app/page.tsx', 'app/home/page.tsx')
  assert.throws(() => project.remove('app/components', { recursive: false }), { code: 'ENOTEMPTY' })
  project.remove('app/components')
  // The runtime's own writes are reported too, but not Next's output or installed packages.
  project.send('write', '/next-env.d.ts', { bytes: new TextEncoder().encode('x') })
  project.send('mkdir', '/.next/cache', { recursive: true })
  project.place('/node_modules/a/index.js', 'x')
  assert.deepEqual(reported, [
    { kind: 'created', path: '/app/components' },
    { kind: 'created', path: '/app/components/ui' },
    { kind: 'created', path: '/app/components/ui/button.tsx' },
    { kind: 'created', path: '/app/home' },
    { kind: 'deleted', path: '/app/page.tsx' },
    { kind: 'created', path: '/app/home/page.tsx' },
    { kind: 'deleted', path: '/app/components' },
    { kind: 'created', path: '/next-env.d.ts' },
  ])
  assert.equal(project.send('lstat', '/app/home/page.tsx').status, 200)
  assert.throws(() => project.write('../outside', 'x'), { code: 'EACCES' })
})

// consola (Nuxt's CLI) sends console.log to process.stdout; the runtime's stdout went back to console.log, forever.
test('process.stdout writes to the console as it was, not as code wraps it', () => {
  const { log } = console
  const said = []
  console.log = (text) => said.push(text)
  try {
    const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/' })
    console.log = (...args) => runtime.process.stdout.write(`wrapped ${args.join(' ')}\n`)
    console.log('hello')
  } finally {
    console.log = log
  }
  assert.deepEqual(said, ['wrapped hello'])
})

// Nuxt's dev server answers its Nitro worker over a socket path, with length-prefixed JSON.
test('net connects to a server in the runtime by its socket path, and refuses anything else', async () => {
  const runtime = createRuntime({ ...suppliedFiles({}), cwd: '/' })
  const net = runtime.require('net')
  const fs = runtime.require('fs')
  fs.mkdirSync('/tmp/sockets', { recursive: true })
  const server = net.createServer((socket) => socket.on('data', (data) => socket.write(`echo ${data}`)))
  await new Promise((resolve) => server.listen('/tmp/sockets/dev.sock', resolve))
  assert.equal(server.address(), '/tmp/sockets/dev.sock')
  fs.chmodSync('/tmp/sockets/dev.sock', 0o600)
  const socket = net.createConnection('/tmp/sockets/dev.sock')
  await new Promise((resolve) => socket.once('connect', resolve))
  socket.write('hello')
  assert.equal(String(await new Promise((resolve) => socket.once('data', resolve))), 'echo hello')
  socket.destroy()
  await new Promise((resolve) => server.close(resolve))
  assert.equal(fs.existsSync('/tmp/sockets/dev.sock'), false)
  const refused = net.connect(4999)
  assert.equal((await new Promise((resolve) => refused.once('error', resolve))).code, 'ECONNREFUSED')
})

test('net.Server holds a port, for code that looks for a free one, and is no http server', async () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/' })
  const net = runtime.require('net')
  const server = net.createServer()
  server.unref()
  const port = await new Promise((resolve) => server.listen({ port: 3000, host: 'localhost' }, () => resolve(server.address().port)))
  assert.equal(port, 3000)
  await new Promise((resolve) => server.close(resolve))
  assert.equal(server.address(), null)
  assert.ok(!(server instanceof runtime.require('http').Server))
})

test('zlib has Brotli\'s functions and constants, which fail only when called', async () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/' })
  const zlib = runtime.require('zlib')
  const brotliCompress = runtime.require('util').promisify(zlib.brotliCompress)
  assert.equal(zlib.constants.BROTLI_MAX_QUALITY, 11)
  await assert.rejects(brotliCompress('text'), { code: 'ERR_NOT_AVAILABLE_ON_IPHONE' })
  assert.throws(() => zlib.brotliDecompressSync('text'), { code: 'ERR_NOT_AVAILABLE_ON_IPHONE' })
})

test('installs skip packages for one OS or CPU, except the WebAssembly builds the runtime loads', async () => {
  const { platformOnly } = await import('../src/install.js')
  assert.equal(platformOnly('@oxc-parser/binding-darwin-arm64', { os: ['darwin'], cpu: ['arm64'] }), 'platform')
  assert.equal(platformOnly('@tailwindcss/oxide-wasm32-wasi', { cpu: ['wasm32'] }), 'platform')
  assert.equal(platformOnly('@oxc-parser/binding-wasm32-wasi', { cpu: ['wasm32'] }), null)
  assert.equal(platformOnly('@rolldown/binding-wasm32-wasi', { cpu: ['wasm32'] }), null)
  // Astro 7's compiler and Markdown; bun.lock writes their CPU as "none".
  assert.equal(platformOnly('@astrojs/compiler-binding-wasm32-wasi', { cpu: 'none' }), null)
  assert.equal(platformOnly('@bruits/satteri-wasm32-wasi', { cpu: 'none' }), null)
  assert.equal(platformOnly('react', {}), null)
})

test('http2 has its server request and response classes, so an instanceof check is false, not a throw', () => {
  const runtime = createRuntime({ send: answer, sendAsync: async (op, path) => answer(op, path), cwd: '/' })
  const { Http2ServerResponse, Http2ServerRequest } = runtime.require('http2')
  assert.equal({} instanceof Http2ServerResponse, false)
  assert.equal({} instanceof Http2ServerRequest, false)
  assert.throws(() => runtime.require('http2').createServer(), { code: 'ERR_NOT_AVAILABLE_ON_IPHONE' })
})

test('Astro 7 and later bundle with Rolldown, through the Vite 8 they bring', async () => {
  const { bundlesWithRolldown } = await import('../app/rolldown.js')
  assert.equal(bundlesWithRolldown({ dependencies: { astro: '^7.3.7' } }), true)
  assert.equal(bundlesWithRolldown({ dependencies: { astro: 'latest' } }), true)
  assert.equal(bundlesWithRolldown({ dependencies: { astro: '^5.0.0' } }), false)
})

test("SWC's glue makes its Errors without a stack, keeps their message and restores stackTraceLimit", () => {
  const glue = `const imports = { __wbg_Error_83742b46f01ce22d: function(arg0, arg1) {
            var v0 = arg0 + arg1;
            const ret = Error(v0);
            return ret;
        } }; module.exports = imports`
  const rewritten = nextAtRoot('/node_modules/next/wasm/@next/swc-wasm-nodejs/wasm.js', glue)
  assert.notEqual(rewritten, glue)
  const module = { exports: {} }
  new Function('module', rewritten)(module)
  const before = Error.stackTraceLimit
  const error = module.exports.__wbg_Error_83742b46f01ce22d('unknown variant ', '`x`')
  assert.ok(error instanceof Error)
  assert.equal(error.message, 'unknown variant `x`')
  assert.equal(error.stack, 'Error: unknown variant `x`')
  assert.equal(Error.stackTraceLimit, before)
  // Other files keep their text.
  assert.equal(nextAtRoot('/node_modules/other/wasm.js', glue), glue)
})

test('a package.json comes alone, and a package or folder of more than 500 files comes a folder or a file at a time', () => {
  const decoder = new TextDecoder()
  const disk = { '/node_modules/small/package.json': '{"name":"small"}', '/node_modules/small/index.js': 'small',
    '/node_modules/icons/package.json': '{"name":"icons"}', '/node_modules/icons/dist/index.js': 'index' }
  for (let i = 0; i < 600; i++) disk[`/node_modules/icons/dist/icons/i${i}.js`] = `icon ${i}`
  const base = fakeNodeFS(disk)
  const fs = cached({
    send(op, path) {
      // The light tree: everything but what's inside a node_modules folder.
      if (op === 'tree-light') {
        const all = JSON.parse(decoder.decode(base.send('tree', '/').body))
        return { status: 200, body: new TextEncoder().encode(JSON.stringify(all.filter((one) => !/\/node_modules\/./.test(one.path)))) }
      }
      return base.send(op, path)
    },
  })
  const read = (path) => decoder.decode(fs.send('read', path).body)
  const fetched = () => base.asked.filter((one) => /^(read|pack|pack-folder) /.test(one))

  assert.equal(read('/node_modules/small/package.json'), '{"name":"small"}')
  assert.deepEqual(fetched(), ['read /node_modules/small/package.json'])
  assert.equal(read('/node_modules/small/index.js'), 'small')
  assert.deepEqual(fetched().slice(1), ['pack /node_modules/small'])
  // Once its package is here, a package.json comes from it.
  assert.equal(read('/node_modules/small/package.json'), '{"name":"small"}')
  assert.equal(fetched().length, 2)

  // 601 files: not packed; the icons' folder (600) isn't either, so an icon comes alone; dist's own folder is packed.
  assert.equal(read('/node_modules/icons/dist/icons/i5.js'), 'icon 5')
  assert.deepEqual(fetched().slice(2), ['read /node_modules/icons/dist/icons/i5.js'])
  assert.equal(read('/node_modules/icons/dist/index.js'), 'index')
  assert.deepEqual(fetched().slice(3), ['pack-folder /node_modules/icons/dist'])
})

test("a package.json read alone is remembered, and comes from its pack when the store has that pack", () => {
  const decoder = new TextDecoder()
  const disk = { '/package.json': '{"name":"app"}', '/node_modules/kept/package.json': '{"name":"kept"}', '/node_modules/kept/index.js': 'kept',
    '/node_modules/fresh/package.json': '{"name":"fresh"}', '/node_modules/fresh/index.js': 'fresh' }
  const base = fakeNodeFS(disk)
  const fs = cached({
    send(op, path) {
      if (op === 'tree-light') {
        const all = JSON.parse(decoder.decode(base.send('tree', '/').body))
        return { status: 200, body: new TextEncoder().encode(JSON.stringify(all.filter((one) => !/\/node_modules\/./.test(one.path)))) }
      }
      return base.send(op, path)
    },
    // The store has kept's pack.
    cheap: (op, path) => op === 'pack' && path === '/node_modules/kept',
  })
  const read = (path) => decoder.decode(fs.send('read', path).body)
  const fetched = () => base.asked.filter((one) => /^(read|pack|pack-folder) /.test(one))

  assert.equal(read('/node_modules/fresh/package.json'), '{"name":"fresh"}')
  assert.equal(read('/node_modules/fresh/package.json'), '{"name":"fresh"}')
  assert.deepEqual(fetched(), ['read /node_modules/fresh/package.json'], 'asked once')
  assert.equal(read('/node_modules/kept/package.json'), '{"name":"kept"}')
  assert.deepEqual(fetched().slice(1), ['pack /node_modules/kept'], 'from the stored pack')
  // The project's own package.json isn't remembered: it changes as it's edited.
  read('/package.json')
  read('/package.json')
  assert.equal(fetched().filter((one) => one === 'read /package.json' || one.startsWith('pack-folder /')).length >= 1, true)
})

test("import() of a module that isn't there fails as Node's: ERR_MODULE_NOT_FOUND, imported from the importer", async () => {
  const runtime = createRuntime({ ...suppliedFiles({
    'lib.mjs': "export const load = () => import(new URL('./missing.mjs?t=1', import.meta.url).href)",
  }), cwd: '/' })
  await assert.rejects(runtime.require('/lib.mjs').load(), (error) =>
    error.code === 'ERR_MODULE_NOT_FOUND' && error.message === "Cannot find module '/missing.mjs' imported from /lib.mjs")
})

test("import() of a module with top-level await gives it once it has finished, as Node's does (astro-compress)", async () => {
  const runtime = createRuntime({ ...suppliedFiles({
    'merge.mjs': 'const made = await Promise.resolve(() => "merged")\nexport { made as default }',
    'option.mjs': 'export const value = (await import("./merge.mjs")).default()',
  }), cwd: '/' })
  runtime.require('/option.mjs')
  await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(runtime.require('/option.mjs').value, 'merged')
})

test("import() of a data: URL runs its module, as Node's does (jiti loads Nuxt's converted config so)", async () => {
  const code = Buffer.from('export default (async () => 7)').toString('base64')
  const runtime = createRuntime({ ...suppliedFiles({ 'load.mjs': `export const load = () => import('data:text/javascript;base64,${code}')` }), cwd: '/' })
  assert.equal(await (await runtime.require('/load.mjs').load()).default(), 7)
})

test("import() in an ES module that declares its own require (Vite's createRequire) still imports", async () => {
  const runtime = createRuntime({ ...suppliedFiles({
    'other.mjs': 'export const value = 3',
    'vite.mjs': "import { createRequire } from 'node:module'\nconst require = createRequire(import.meta.url)\nexport const load = () => import('./other.mjs')",
  }), cwd: '/' })
  assert.equal((await runtime.require('/vite.mjs').load()).value, 3)
})

test("process.setSourceMapsEnabled keeps its setting, as Node's does", () => {
  const { process } = createRuntime({ ...suppliedFiles({}), cwd: '/' })
  process.setSourceMapsEnabled(true)
  assert.equal(process.sourceMapsEnabled, true)
})

test("an ES module's default import of a CommonJS file by its path is the whole module.exports, in a package with an ES build too (tslib)", () => {
  const runtime = createRuntime({ ...suppliedFiles({
    'node_modules/tslib/package.json': '{"name":"tslib","main":"tslib.js","exports":{".":{"import":"./modules/index.js","default":"./tslib.js"}}}',
    'node_modules/tslib/tslib.js': 'Object.defineProperty(exports, "__esModule", { value: true }); exports.__extends = () => "extends"',
    'node_modules/tslib/modules/package.json': '{"type":"module"}',
    'node_modules/tslib/modules/index.js': "import tslib from '../tslib.js'\nconst { __extends } = tslib\nexport { __extends }",
    'app.mjs': "export { __extends } from 'tslib'",
  }), cwd: '/' })
  assert.equal(runtime.require('/app.mjs').__extends(), 'extends')
})

test("an ES module that declares its own exports (nuxi's inlined package.json) still exports what it exports", () => {
  const runtime = createRuntime({ ...suppliedFiles({
    'cli.mjs': 'const exports = { ".": "./dist/index.mjs" }\nconst pkg = { name: "nuxi", exports }\nexport const entry = pkg.exports["."]\nexport { exports }',
  }), cwd: '/' })
  const cli = runtime.require('/cli.mjs')
  assert.equal(cli.entry, './dist/index.mjs')
  assert.deepEqual(cli.exports, { '.': './dist/index.mjs' })
})
