import assert from 'node:assert/strict'
import { test } from 'node:test'

// host.js's processes (repogoExec) against fake workers: the page's own worker answers a mount, the files' holder
// says it's ready after `holderDelay` ms, and a process's worker does what its command's name says.
let holderDelay = 0
const events = []
const later = (fn, ms = 0) => setTimeout(fn, ms)
class FakeWorker {
  constructor(url, { name } = {}) {
    this.url = url
    this.name = name
  }
  // What a worker sends the page, unless it was terminated first.
  send(data, ms) {
    later(() => !this.terminated && this.onmessage?.({ data }), ms)
  }
  postMessage(data) {
    const reply = (answer = {}) => this.send({ type: 'reply', id: data.id, ...answer })
    if (this.name === 'files') return data.type === 'files' && this.send({ type: 'ready' }, holderDelay)
    if (!this.name) return data.type === 'mount' ? reply() : undefined
    // A process: `broken` fails to load, `gone` exits while it mounts, `quick` runs and exits with 3, others run on.
    if (data.type === 'mount') return reply()
    if (data.type !== 'spawn') return
    const command = data.command.name
    if (command === 'broken') return later(() => this.onerror?.({ message: 'Failed to load the script', preventDefault() {} }))
    if (command === 'gone') return this.send({ type: 'exited', code: 2 })
    reply({ kind: 'node' })
    this.send({ type: 'log', text: `log: ${command} ran` })
    if (command === 'quick') this.send({ type: 'exited', code: 3 }, 5)
  }
  terminate() {
    this.terminated = true
  }
}

globalThis.window = globalThis.self = globalThis
globalThis.crossOriginIsolated = true
globalThis.Worker = FakeWorker
globalThis.repogoOn = {
  processOutput: (detail) => events.push({ output: detail }),
  processExit: (detail) => events.push({ exit: detail }),
}
await import('../app/host.js')
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

test("repogoExec waits for a mount under way rather than saying the files aren't shared", async () => {
  holderDelay = 30
  const mounted = window.repogoMount({ files: { '/package.json': '{}' }, shared: true })
  const started = await window.repogoExec('node', ['a.js'], {}, '/', null, 'early')
  await mounted
  assert.deepEqual(started, { id: 'early', kind: 'node' })
  window.repogoExecKill('early')
  holderDelay = 0
})

test('a process runs with its output and end, and the caller may choose its id', async () => {
  events.length = 0
  const { id } = await window.repogoExec('quick', [], {}, '/', null, 41)
  assert.equal(id, 41)
  await settle()
  assert.deepEqual(events, [{ output: { id: 41, line: 'log: quick ran' } }, { exit: { id: 41, code: 3 } }])
  await assert.rejects(window.repogoExec('node', [], {}, '/', null, 'early-twice').then(() =>
    window.repogoExec('node', [], {}, '/', null, 'early-twice')), /running already/)
  window.repogoExecKill('early-twice')
})

test('a process whose worker fails before it runs fails the call, with no exit event', async () => {
  events.length = 0
  await assert.rejects(window.repogoExec('broken'), { message: 'Failed to load the script', code: 'process-crashed' })
  await assert.rejects(window.repogoExec('gone'), { message: 'The process exited with 2', code: 'process-crashed' })
  await settle()
  assert.deepEqual(events, [])
})

test('repogoExecKill ends a running process once, with 143', async () => {
  events.length = 0
  const { id } = await window.repogoExec('server')
  await settle()
  window.repogoExecKill(id)
  window.repogoExecKill(id)
  assert.deepEqual(events.filter((event) => event.exit), [{ exit: { id, code: 143 } }])
})
