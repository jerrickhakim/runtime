// The `process` call a files holder answers (port-files.js's serveFiles → makeProcess): a parent thread blocked in
// syncChildren's run has the holder start its child, which reads the session's files through a port of its own and
// answers through shared memory (syncChildOutput). Node's worker_threads stand in for the browser's: `makeProcess`
// here starts the child as files-worker.js does, on a thread of its own, running `code` in place of app/process.js.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Worker, MessageChannel } from 'node:worker_threads'
import { files } from '../src/files.js'
import { serveFiles } from '../src/port-files.js'

const modules = { ports: new URL('../src/port-files.js', import.meta.url).href, children: new URL('../src/sync-children.js', import.meta.url).href }

// Runs `options` through a parent thread's syncChildren over a holder of `tree`; the child runs `child`'s body with
// `message` (the call's), `output` (syncChildOutput) and `remote` (portFiles on its own port) in scope. Resolves with
// the parent's result, what the holder was asked (`calls`), and whether the child was told to end (`terminated`).
async function waitFor(tree, child, options) {
  const held = files(tree)
  const calls = []
  let terminated = false
  const threads = []
  const makeProcess = (control, message) => {
    calls.push({ type: message.type, argv: message.argv, cwd: message.cwd })
    control.on('message', (data) => {
      if (data?.type === 'terminate') terminated = true
    })
    threads.push(new Worker(`
      const { workerData } = require('node:worker_threads')
      Promise.all([import(workerData.modules.ports), import(workerData.modules.children)]).then(([{ portFiles }, { syncChildOutput }]) => {
        const message = workerData.message
        const output = syncChildOutput(message)
        const remote = portFiles(message.files)
        ${child}
      })`, { eval: true, workerData: { message, modules }, transferList: [message.files] }))
  }
  const channel = new MessageChannel()
  serveFiles(channel.port1, held, { makeProcess })
  const parent = new Worker(`
    const { workerData, parentPort } = require('node:worker_threads')
    Promise.all([import(workerData.modules.ports), import(workerData.modules.children)]).then(([{ heldFiles }, { syncChildren }]) => {
      const ran = syncChildren(heldFiles(workerData.port)).run(['child.js', 'a'], workerData.options)
      const text = (bytes) => new TextDecoder().decode(bytes)
      parentPort.postMessage({ status: ran.status, error: ran.error, stdout: text(ran.stdout), stderr: text(ran.stderr) })
    })`, { eval: true, workerData: { port: channel.port2, modules, options }, transferList: [channel.port2] })
  try {
    const result = await new Promise((resolve, reject) => { parent.once('message', resolve); parent.once('error', reject) })
    // The terminate message is posted as the parent returns; give it a turn to arrive.
    await new Promise((resolve) => setTimeout(resolve, 50))
    return { ...result, calls, terminated }
  } finally {
    await Promise.all([parent, ...threads].map((thread) => thread.terminate()))
    channel.port1.close()
  }
}

test("a parent's blocked spawnSync has the holder start its child, which reads the session's files and answers", async () => {
  const ran = await waitFor({ '/input.txt': 'question' }, `
    const read = new TextDecoder().decode(remote.send('read', '/input.txt').body)
    output.write('stdout')(message.argv.join(' ') + ' in ' + message.cwd + ': ' + read)
    output.write('stderr')(new TextEncoder().encode('warned'))
    output.end(3)`, { cwd: '/work', env: {} })
  assert.deepEqual(ran, { status: 3, error: null, stdout: 'child.js a in /work: question', stderr: 'warned', terminated: false,
    calls: [{ type: 'sync', argv: ['child.js', 'a'], cwd: '/work' }] })
})

test('a child that outlives its timeout is ETIMEDOUT with no status, and the holder is told to end it', async () => {
  const ran = await waitFor({}, `output.write('stdout')('started')`, { cwd: '/', env: {}, timeout: 100 })
  assert.equal(ran.error, 'ETIMEDOUT')
  assert.equal(ran.status, null)
  assert.equal(ran.stdout, 'started')
  assert.equal(ran.terminated, true)
})

test('a child whose output outgrows maxBuffer is ENOBUFS, keeping what fit', async () => {
  const ran = await waitFor({}, `output.write('stdout')('x'.repeat(40)); output.end(0)`, { cwd: '/', env: {}, maxBuffer: 16 })
  assert.equal(ran.error, 'ENOBUFS')
  assert.equal(ran.status, null)
  assert.equal(ran.stdout, 'x'.repeat(16))
  assert.equal(ran.terminated, true)
})
