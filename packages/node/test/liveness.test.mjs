// What keeps a process alive, as Node's event loop counts it: each piece of pending work holds a token until it's
// done, and unref() lets the process end without it. A parent whose only work is a child process waits for the child.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime, endWhenIdle } from '../src/runtime.js'
import { files } from '../src/files.js'

const parent = (tree) => createRuntime({ ...files(tree), cwd: '/', stdout: () => {}, stderr: () => {}, idle: true })

test('a parent waits for a child process that outlives the idle wait', async () => {
  const runtime = parent({ 'child.js': 'setTimeout(() => console.log("done"), 4000)' })
  const events = []
  const child = runtime.require('child_process').spawn('node', ['child.js'])
  child.on('close', (code) => events.push(['close', code]))
  runtime.process.on('exit', () => events.push(['exit']))
  await endWhenIdle(runtime.process, runtime.liveness)
  assert.deepEqual(events, [['close', 0], ['exit']])
})

test("an unref'd child doesn't keep its parent alive", async () => {
  const runtime = parent({ 'child.js': 'setTimeout(() => {}, 6000)' })
  const child = runtime.require('child_process').spawn('node', ['child.js'])
  child.unref()
  const started = Date.now()
  await endWhenIdle(runtime.process, runtime.liveness)
  assert.equal(child.exitCode, null)
  assert.ok(Date.now() - started < 5500)
})

test('a token holds until released, and only while referenced', () => {
  const { liveness } = parent({})
  const token = liveness.hold()
  assert.equal(liveness.busy(), true)
  token.unref()
  assert.equal(liveness.busy(), false)
  token.ref()
  assert.equal(liveness.busy(), true)
  token.release()
  token.ref()
  assert.equal(liveness.busy(), false)
})

test('a Worker ends once it has nothing left to do, and its parent waits for it', async () => {
  const runtime = parent({ 'work.js': 'setTimeout(() => process.exitCode = 3, 3500)' })
  const { Worker } = runtime.require('worker_threads')
  const events = []
  new Worker('/work.js').on('exit', (code) => events.push(['worker exit', code]))
  runtime.process.on('exit', () => events.push(['exit']))
  await endWhenIdle(runtime.process, runtime.liveness)
  assert.deepEqual(events, [['worker exit', 3], ['exit']])
})

test("a Worker listening on parentPort stays until it's terminated; unref'd, its parent doesn't wait", async () => {
  const runtime = parent({ 'serve.js': 'require("worker_threads").parentPort.on("message", (m) => console.log(m))' })
  const { Worker } = runtime.require('worker_threads')
  const worker = new Worker('/serve.js')
  let exited = false
  worker.on('exit', () => (exited = true))
  worker.unref()
  await endWhenIdle(runtime.process, runtime.liveness)
  assert.equal(exited, false)
  await worker.terminate()
})

test("a watcher holds the process until it's closed; persistent: false or unref'd, it doesn't", () => {
  const { fs, liveness } = parent({ 'a.txt': '' })
  const watcher = fs.watch('/a.txt')
  assert.equal(liveness.busy(), true)
  watcher.unref()
  assert.equal(liveness.busy(), false)
  watcher.ref()
  watcher.close()
  assert.equal(liveness.busy(), false)
  fs.watch('/a.txt', { persistent: false }).close()
  fs.watchFile('/a.txt', () => {})
  assert.equal(liveness.busy(), true)
  fs.unwatchFile('/a.txt')
  assert.equal(liveness.busy(), false)
})

test("timers from node:timers and timers/promises count, and { ref: false } doesn't", async () => {
  const runtime = parent({})
  const timers = runtime.require('timers')
  const handle = timers.setTimeout(() => {}, 10_000)
  assert.equal(runtime.liveness.busy(), true)
  timers.clearTimeout(handle)
  assert.equal(runtime.liveness.busy(), false)
  const waiting = runtime.require('timers/promises').setTimeout(20, 'x', { ref: false })
  assert.equal(runtime.liveness.busy(), false)
  assert.equal(await waiting, 'x')
})

test("a connected socket holds the process until it closes, even after its server's unref; unref'd, it doesn't", async () => {
  const runtime = parent({})
  const net = runtime.require('net')
  const server = net.createServer((socket) => socket.unref())
  await new Promise((resolve) => server.listen(4100, resolve))
  server.unref()
  const socket = net.connect(4100)
  await new Promise((resolve) => socket.on('connect', resolve))
  assert.equal(runtime.liveness.busy(), true)
  socket.unref()
  assert.equal(runtime.liveness.busy(), false)
  socket.ref()
  socket.destroy()
  await new Promise((resolve) => socket.on('close', resolve))
  assert.equal(runtime.liveness.busy(), false)
  server.close()
})

test('a forked child ends once it stops listening to its parent, and one that listens stays until it disconnects', async () => {
  const runtime = parent({ 'once.js': 'process.send("hi")', 'echo.js': 'process.on("message", (m) => { process.send(m); process.disconnect() })' })
  const { fork } = runtime.require('child_process')
  const events = []
  fork('/once.js').on('exit', (code) => events.push(['once', code]))
  const echo = fork('/echo.js')
  echo.on('message', (message) => events.push(['echo', message]))
  echo.on('exit', (code) => events.push(['echo exit', code]))
  echo.send('back')
  await endWhenIdle(runtime.process, runtime.liveness)
  assert.deepEqual(events.sort(), [['echo', 'back'], ['echo exit', 0], ['once', 0]].sort())
})

test("a child's globalThis.setTimeout keeps it alive, as its own setTimeout does", async () => {
  const runtime = parent({ 'child.js': 'globalThis.setTimeout(() => console.log("late"), 600)' })
  let out = ''
  const child = runtime.require('child_process').spawn('node', ['child.js'])
  child.stdout.on('data', (data) => (out += data))
  await new Promise((resolve) => child.on('close', resolve))
  assert.equal(out, 'late\n')
})

test('work on the page no token counts (a WebAssembly compile) holds a process while it runs', async () => {
  const { counted, pageBusy } = await import('../src/page-work.js')
  const runtime = parent({})
  let finish
  counted(new Promise((resolve) => (finish = resolve)))
  assert.equal(pageBusy(), true)
  assert.equal(runtime.liveness.busy(), true)
  finish()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(runtime.liveness.busy(), false)
  const compiling = WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))
  assert.equal(runtime.liveness.busy(), true)
  assert.ok((await compiling) instanceof WebAssembly.Module)
})

test('a cleared timer is cleared, where the engine gives timers as objects (Node), as setImmediate gives', async () => {
  const runtime = parent({})
  const timers = runtime.require('timers')
  let fired = 0
  timers.clearTimeout(timers.setTimeout(() => fired++, 20))
  timers.clearImmediate(timers.setImmediate(() => fired++))
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.equal(fired, 0)
})
