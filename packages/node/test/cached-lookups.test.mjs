// cached.js remembers what each path resolved to; whatever changes the snapshot (a project file added or removed,
// a package loaded, a refresh) must forget it, or a lookup would answer what was there before.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cached } from '../src/cached.js'

const encode = (value) => new TextEncoder().encode(JSON.stringify(value))
const folder = (path) => ({ path, mode: 0o040755, size: 64, mtimeMs: 0 })
const file = (path, mtimeMs = 0) => ({ path, mode: 0o100644, size: 1, mtimeMs })

function project(listing) {
  const server = { listing }
  const transport = {
    send(op, path) {
      if (op === 'tree-light' || op === 'tree') return { status: 200, body: encode(server.listing.filter((one) => path === '/' || one.path.startsWith(path))) }
      if (op === 'list') return { status: 200, body: encode(server.listing.filter((one) => one.path === path || one.path.startsWith(path + '/'))) }
      throw new Error(`unexpected ${op} ${path}`)
    },
    async sendAsync(op) {
      if (op === 'sources') return { status: 200, body: encode(server.listing.filter((one) => !one.path.includes('/node_modules'))) }
      throw new Error(`unexpected async ${op}`)
    },
  }
  return { server, fs: cached(transport) }
}

test('a path missing, then added, then removed, answers as the project is each time', async () => {
  const { server, fs } = project([folder('/'), folder('/src'), file('/src/a.js')])
  assert.equal(fs.send('stat', '/src/b.js').status, 404)
  assert.equal(fs.send('stat', '/src/a.js').status, 200)

  server.listing = [...server.listing, file('/src/b.js')]
  assert.deepEqual(await fs.changes(), [{ path: '/src/b.js', kind: 'added' }])
  assert.equal(fs.send('stat', '/src/b.js').status, 200)
  assert.equal(fs.send('realpath', '/src/b.js').status, 200)

  server.listing = server.listing.filter((one) => one.path !== '/src/a.js')
  assert.deepEqual(await fs.changes(), [{ path: '/src/a.js', kind: 'removed' }])
  assert.equal(fs.send('stat', '/src/a.js').status, 404)
})

test('a refresh forgets what was resolved', () => {
  const { server, fs } = project([folder('/'), file('/one.js')])
  assert.equal(fs.send('stat', '/two.js').status, 404)
  server.listing = [...server.listing, file('/two.js')]
  fs.refresh()
  assert.equal(fs.send('stat', '/two.js').status, 200)
})
