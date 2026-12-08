// Node's own lib files (node-internals.js) for module-level code that has no runtime of its own: buffer.js's errors
// and numeric methods. The first runtime's built-ins register theirs; before one exists (or without one, in tests),
// a standalone set is made, whose public modules are those registered here (buffer.js's) and path. Nothing loads until
// something asks.
import { createNodeInternals } from './node-internals.js'
import { captureCallSites, getCallSites } from './stack.js'
import { createNodePath } from './vendor/node-lib.js'

let internals = null
let standalone = null
const modules = new Map()

export function registerNodeInternals(get) {
  internals ??= get
}

// A public module the standalone set can give Node's files: buffer.js registers itself, which it can't import here.
export function registerBuiltin(name, get) {
  modules.set(name, get)
}

function standaloneInternals() {
  modules.set('path', () => (modules.path ??= createNodePath({ cwd: () => '/' })))
  return (standalone ??= createNodeInternals({
    builtin: (name) => modules.get(name)?.(),
    isBuiltin: (name) => modules.has(name),
    process: globalThis.process ?? { env: {}, versions: {}, platform: 'darwin', release: { name: 'node' }, emitWarning() {} },
    signals: {},
    fsConstants: {},
    getCallSites,
    captureCallSites,
  }))
}

// Node's require for its lib files: require('internal/errors').codes, say.
export function nodeRequire(id) {
  return (internals ? internals() : standaloneInternals()).require(id)
}
