// Writes src/vendor/node-internals-sources.js: Node's own lib files, unchanged, as source text for src/node-internals.js
// to run. They come from the Node running this script, which must be the version the runtime reports
// (src/process.js), so they match the tests in .repos/node. Run it again to follow a Node upgrade.
//   node scripts/vendor-node-internals.mjs
import fs from 'node:fs'
import path from 'node:path'

// What runs as Node's own: assert and util with the internals they use. Anything else they require is the runtime's
// built-in, a shim in node-internals.js, or a stand-in that throws when used.
const MODULES = [
  'internal/per_context/primordials',
  'internal/errors',
  'internal/util',
  'internal/util/types',
  'internal/util/inspect',
  'internal/util/comparisons',
  'internal/util/colors',
  'internal/util/debuglog',
  'internal/validators',
  'internal/constants',
  'internal/assert',
  'internal/assert/assertion_error',
  'internal/assert/myers_diff',
  'internal/assert/utils',
  'internal/assert/calltracker',
  'internal/streams/utils',
  'internal/streams/duplexpair',
  'internal/buffer',
  'internal/util/parse_args/parse_args',
  'internal/util/parse_args/utils',
  'internal/util/diff',
  'internal/mime',
  'internal/process/warning',
  'internal/querystring',
  'url',
  'assert',
  'assert/strict',
  'util',
]

const here = path.dirname(new URL(import.meta.url).pathname)
const reported = /NODE_VERSION = '([\d.]+)'/.exec(fs.readFileSync(path.join(here, '../src/process.js'), 'utf8'))[1]
if (process.version !== `v${reported}`) throw new Error(`Run this with Node v${reported} (the runtime's), not ${process.version}`)
const natives = process.binding('natives')
const sources = Object.fromEntries(MODULES.map((id) => {
  if (!(id in natives)) throw new Error(`Node ${process.version} has no lib/${id}.js`)
  return [id, natives[id]]
}))
fs.writeFileSync(path.join(here, '../src/vendor/node-internals-sources.js'),
  `// Node ${process.version}'s own lib files, unchanged, written by scripts/vendor-node-internals.mjs; src/node-internals.js runs them.\n` +
  `export const NODE_VERSION = ${JSON.stringify(process.version)}\n` +
  `export const SOURCES = ${JSON.stringify(sources, null, 0)}\n`)
console.log(`vendor/node-internals-sources.js: ${MODULES.length} files from Node ${process.version}`)
