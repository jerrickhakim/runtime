// Requires every package in a project's node_modules and answers a comparable shape: where each resolves,
// and what loading it gives (the export's type and first keys) or the error's code. The same code runs with
// the runtime's require and with Node's, and e2e.mjs compares the two.

// The packages directly in /node_modules, scoped ones as `@scope/name`, sorted.
export function packageNames(fs, root = '') {
  const names = []
  for (const entry of fs.readdirSync(`${root}/node_modules`, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || !(entry.isDirectory() || entry.isSymbolicLink())) continue
    if (!entry.name.startsWith('@')) {
      names.push(entry.name)
      continue
    }
    for (const scoped of fs.readdirSync(`${root}/node_modules/${entry.name}`)) names.push(`${entry.name}/${scoped}`)
  }
  return names.sort()
}

export function probe(require, names, unroot = (text) => text) {
  return names.map((name) => {
    const entry = { name }
    try {
      entry.resolved = unroot(require.resolve(name))
    } catch (error) {
      entry.resolveError = error.code ?? 'Error'
    }
    try {
      const value = require(name)
      const keyed = value !== null && (typeof value === 'object' || typeof value === 'function')
      entry.loaded = { type: typeof value, keys: keyed ? Object.keys(value).sort().slice(0, 12) : [] }
    } catch (error) {
      // The first stack frame in a project file, to find a failure in minified code.
      const where = String(error.stack ?? '').split('\n').find((line) => line.includes('/node_modules/'))
      entry.loadError = { code: error.code ?? 'Error', message: unroot(String(error.message).split('\n')[0]), where: unroot(where?.trim() ?? '') }
    }
    return entry
  })
}

// The milestone: React from the project's own node_modules, rendered to HTML on the server path.
export function render(require) {
  const React = require('react')
  const server = require('react-dom/server')
  const App = ({ name }) =>
    React.createElement('main', null,
      React.createElement('h1', null, `Hello from ${name}`),
      React.createElement('p', null, `React ${React.version}, rendered by react-dom/server`))
  return server.renderToString(React.createElement(App, { name: 'the runtime' }))
}
