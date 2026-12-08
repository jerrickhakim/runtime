// Bundles runtime.js for the worker into dist/runtime.js, through src/bundle.js. Bun's browser target would give
// `require('buffer')` and the like in bundled packages (readable-stream) its own polyfills, a second Buffer class beside the
// runtime's; this points them at the same npm packages the runtime uses, so each exists once, and `process`
// at process-shim.cjs.
import path from 'node:path'

const here = path.dirname(new URL(import.meta.url).pathname)
const modules = path.join(here, '../node_modules')
const same = {
  buffer: path.join(modules, 'buffer/index.js'),
  events: path.join(modules, 'events/events.js'),
  string_decoder: path.join(modules, 'string_decoder/lib/string_decoder.js'),
  // Node's nextTick timing for bundled packages; the browser `process` package defers to a timer.
  process: path.join(here, '../src/process-shim.cjs'),
}

// The `util` package's isNumberObject and the rest call each wrapper's valueOf on the value and catch what it
// throws: five exceptions for every ordinary object, and assert.deepStrictEqual asks for each object it compares
// (35 µs a call, against Node's 0.5). An object with no Symbol.toStringTag whose tag isn't Number, String or Boolean
// can't be one, and is answered without a throw; anything else is checked as before.
const typesFile = path.join(modules, 'util/support/types.js')
const SLOW_BOXED_CHECK = `function checkBoxedPrimitive(value, prototypeValueOf) {
  if (typeof value !== 'object') {
    return false;
  }`
const FAST_BOXED_CHECK = `function checkBoxedPrimitive(value, prototypeValueOf) {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  try {
    if (value[Symbol.toStringTag] === undefined) {
      var tag = Object.prototype.toString.call(value);
      if (tag !== '[object Number]' && tag !== '[object String]' && tag !== '[object Boolean]') return false;
    }
  } catch (e) {}`

const result = await Bun.build({
  entrypoints: [path.join(here, '../src/bundle.js')],
  outdir: path.join(here, '../dist'),
  naming: 'runtime.js',
  target: 'browser',
  format: 'esm',
  plugins: [
    {
      name: 'one-copy',
      setup(build) {
        build.onResolve({ filter: /^(node:)?(buffer|events|string_decoder|process)\/?$/ }, (args) => ({
          path: same[args.path.replace(/^node:/, '').replace(/\/$/, '')],
        }))
        // Sucrase's parser, which module.js names by its CommonJS path for Node: the ES module copy `sucrase`'s
        // transform uses in the bundle, so it's there once.
        build.onResolve({ filter: /^sucrase\/dist\/parser\// }, (args) => ({
          path: path.join(modules, args.path.replace('sucrase/dist/', 'sucrase/dist/esm/')),
        }))
        build.onLoad({ filter: /util[\\/]support[\\/]types\.js$/ }, async (args) => {
          const source = await Bun.file(args.path).text()
          if (args.path !== typesFile) return { contents: source, loader: 'js' }
          if (!source.includes(SLOW_BOXED_CHECK)) throw new Error(`${typesFile} changed: check the boxed-primitive patch`)
          return { contents: source.replace(SLOW_BOXED_CHECK, FAST_BOXED_CHECK), loader: 'js' }
        })
      },
    },
  ],
})
if (!result.success) {
  for (const log of result.logs) console.error(log)
  process.exit(1)
}

// A terminal's worker (src/terminal/), into dist/terminal.js: its shell is just-bash, whose browser build this takes,
// on its own, so only a page that opens a terminal loads it. That build still imports node:zlib for gzip, gunzip and
// zcat, which its docs say fail in a browser: they get a zlib that says so.
const noZlib = `const missing = () => { throw new Error("gzip isn't available in the browser") }
export const constants = {}
export const gzipSync = missing
export const gunzipSync = missing`
const terminal = await Bun.build({
  entrypoints: [path.join(here, '../src/terminal/worker.js')],
  outdir: path.join(here, '../dist'),
  naming: 'terminal.js',
  target: 'browser',
  format: 'esm',
  minify: true,
  plugins: [{
    name: 'no-zlib',
    setup(build) {
      build.onResolve({ filter: /^node:zlib$/ }, () => ({ path: 'zlib', namespace: 'no-zlib' }))
      build.onLoad({ filter: /.*/, namespace: 'no-zlib' }, () => ({ contents: noZlib, loader: 'js' }))
    },
  }],
})
if (!terminal.success) {
  for (const log of terminal.logs) console.error(log)
  process.exit(1)
}
