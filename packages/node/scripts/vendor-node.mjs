// Writes vendor/node-lib.js: some of Node's own lib modules, taken unchanged from the Node running this script,
// each inside a factory that gives it the internals it uses. Run it again to follow a Node upgrade.
//   createNodePath({ cwd })           lib/path.js (answers as on macOS), matchesGlob with Node's bundled minimatch
//   createNodeQuerystring({ Buffer }) lib/querystring.js with lib/internal/querystring.js
import fs from 'node:fs'
import path from 'node:path'

const natives = process.binding('natives')
const here = path.dirname(new URL(import.meta.url).pathname)

// A module's source as a function body: `require` reaches `internals`, `module.exports` is the result.
const wrap = (name) => `(function (require, module, exports) {
// ---- Node's lib/${name}.js ----
${natives[name]}
// ---- end ----
return module.exports
})`

const lib = `// Node ${process.version}'s own lib modules, unchanged inside the markers, written by scripts/vendor-node.mjs.
// Around them, the internals they use: primordials (made from their names), character codes, validators,
// error codes, and \`cwd\` for process.cwd().

const uncurry = (fn) => (self, ...args) => fn.apply(self, args)
const lowerFirst = (name) => name[0].toLowerCase() + name.slice(1)

// Node's primordials by name: \`StringPrototypeCharCodeAt\` is String.prototype.charCodeAt as a function of
// the string, \`ArrayIsArray\` is Array.isArray, \`String\` is String.
const primordials = new Proxy({}, {
  get(_, name) {
    if (typeof name !== 'string') return undefined
    if (name in globalThis) return globalThis[name]
    const method = /^([A-Z][A-Za-z0-9]*?)Prototype([A-Z][A-Za-z0-9]*)$/.exec(name)
    if (method) return uncurry(globalThis[method[1]].prototype[lowerFirst(method[2])])
    const owner = Object.getOwnPropertyNames(globalThis).filter((key) => name.startsWith(key) && /^[A-Z]/.test(key)).sort((a, b) => b.length - a.length)[0]
    return owner ? globalThis[owner][lowerFirst(name.slice(owner.length))] : undefined
  },
})

const received = (value) => {
  if (value === null || value === undefined) return \` Received \${value}\`
  if (typeof value === 'function') return \` Received function \${value.name}\`
  if (typeof value === 'object') return value.constructor?.name ? \` Received an instance of \${value.constructor.name}\` : ' Received [object]'
  return \` Received type \${typeof value} (\${typeof value === 'string' ? \`'\${value}'\` : String(value)})\`
}
const invalidType = (name, type, value) => {
  const error = new TypeError(\`The "\${name}" argument must be of type \${type}.\${received(value)}\`)
  error.code = 'ERR_INVALID_ARG_TYPE'
  return error
}
const codes = {
  ERR_INVALID_URI: class extends URIError {
    constructor() {
      super('URI malformed')
      this.code = 'ERR_INVALID_URI'
    }
  },
}
const shared = {
  'internal/constants': {
    CHAR_UPPERCASE_A: 65, CHAR_LOWERCASE_A: 97, CHAR_UPPERCASE_Z: 90, CHAR_LOWERCASE_Z: 122, CHAR_DOT: 46,
    CHAR_FORWARD_SLASH: 47, CHAR_BACKWARD_SLASH: 92, CHAR_COLON: 58, CHAR_QUESTION_MARK: 63,
  },
  'internal/validators': {
    validateString: (value, name) => {
      if (typeof value !== 'string') throw invalidType(name, 'string', value)
    },
    validateObject: (value, name) => {
      if (value === null || typeof value !== 'object') throw invalidType(name, 'object', value)
    },
  },
  'internal/util': {
    getLazy: (initializer) => {
      let value
      let made = false
      return () => (made ? value : ((made = true), (value = initializer())))
    },
    isWindows: false,
    isMacOS: true,
  },
  'internal/errors': { codes },
  // path.matchesGlob's: Node's own bundled minimatch, made the first time a glob is matched.
  get 'internal/deps/minimatch/index'() {
    return (minimatch ??= load(MINIMATCH, {}, {}))
  },
}

function load(source, internals, globals) {
  const module = { exports: {} }
  const require = (name) => internals[name] ?? shared[name]
  return new Function('primordials', 'process', 'Buffer', \`return \${source}\`)(primordials, globals.process, globals.Buffer)(require, module, module.exports)
}

let minimatch
const MINIMATCH = ${JSON.stringify(wrap('internal/deps/minimatch/index'))}
const PATH = ${JSON.stringify(wrap('path'))}
const QUERYSTRING = ${JSON.stringify(wrap('querystring'))}
const INTERNAL_QUERYSTRING = ${JSON.stringify(wrap('internal/querystring'))}

export function createNodePath({ cwd }) {
  return load(PATH, {}, { process: { cwd, env: {} } })
}

export function createNodeQuerystring({ Buffer }) {
  const internal = load(INTERNAL_QUERYSTRING, {}, {})
  return load(QUERYSTRING, { 'internal/querystring': internal, buffer: { Buffer } }, { Buffer })
}
`
fs.writeFileSync(path.join(here, '../src/vendor/node-lib.js'), lib)
console.log(`vendor/node-lib.js from Node ${process.version}`)
