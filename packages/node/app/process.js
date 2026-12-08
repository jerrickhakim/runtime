// A `node` child process on a thread of its own (a nested Web Worker), in one of two ways.
//
// A child its parent waits for, blocked (`sync`: spawnSync, src/sync-children.js), in a session whose files a worker
// of their own holds: that holder starts this thread, the child reads and writes the session's files through it as
// the parent does, and its output and exit code go back through shared memory.
//
// A `node <script> …args` child process run ahead on a thread of its own (a nested Web Worker), on the project's
// files from NodeFS routes as the page's worker reads them: worker.js starts one it knows the run will ask for (Next
// 16.3's `tsc --showConfig`, 3 s of an iPhone 14 Pro's first open when run on the runtime's thread), and child_process
// answers the real spawn with its output if nothing the child looked at has been written since (worker.js
// `childrenAhead`). The child sees the files on disk only, not what the runtime holds in memory: that's why each path
// it looked at is reported, with the output, its exit code and how long it took.
import { cached, createRuntime, installGlobals, loopback, memory, mountAt, nodeProcess, portFiles, syncChildOutput, syncChildren,
  useNativeFS, webWorkerThreads } from './runtime.js'

const LOOKS = new Set(['stat', 'lstat', 'readdir', 'realpath', 'readlink', 'read', 'exists'])

addEventListener('message', function begin({ data }) {
  if (data?.type === 'sync') {
    removeEventListener('message', begin)
    return runWaitedFor(data)
  }
  if (data?.type !== 'process') return
  removeEventListener('message', begin)
  const started = performance.now()
  useNativeFS(data.nativeFS)
  const link = loopback(data.fs?.url)
  const files = memory(cached(link), { persist: link.persist })
  const looked = new Set()
  const note = (op, path) => { if (LOOKS.has(op)) looked.add(`${op === 'readdir' ? 'readdir' : 'path'} ${path}`) }
  let stdout = ''
  let stderr = ''
  let ended = false
  const end = (code, error) => {
    if (ended) return
    ended = true
    self.postMessage({ type: 'exit', code, error, stdout, stderr, looked: [...looked], ms: Math.round(performance.now() - started) })
  }
  const runtime = createRuntime({
    send: (op, path, more) => (note(op, path), files.send(op, path, more)),
    sendAsync: (op, path, more) => (note(op, path), files.sendAsync(op, path, more)),
    changes: files.changes, cwd: data.cwd, env: data.env, argv: data.argv,
    stdout: (text) => { stdout += text },
    stderr: (text) => { stderr += text },
    idle: true,
  })
  installGlobals(runtime, {})
  runtime.process[Symbol.for('repogo.onExit')] = (code) => end(code)
  try {
    runtime.require(data.argv[0])
  } catch (error) {
    if (error?.constructor?.name === 'ProcessExit') return end(error.code)
    return end(1, String(error?.stack ?? error))
  }
  runtime.liveness.idle().then(() => end(0))
})

// A child its parent waits for: `argv` as node's arguments, run until it exits or has nothing left to do, as Node's
// child does. An error nothing caught goes to 'uncaughtException' listeners, as Node's; with none, it's printed and
// the child ends with 1.
let waitedFor = null
function runWaitedFor(data) {
  const output = syncChildOutput(data)
  const held = portFiles(data.files)
  const project = mountAt(held)
  const end = (code) => {
    output.end(code)
    close()
  }
  let made
  try {
    made = nodeProcess(data.argv, { send: project.send, sendAsync: project.sendAsync, changes: project.changes,
      cwd: data.cwd, env: data.env, stdin: data.input, stdout: output.write('stdout'), stderr: output.write('stderr'),
      threads: webWorkerThreads({ held, fetchToken: data.fetchToken, log: (text) => console.log(text) }),
      children: syncChildren(held, { fetchToken: data.fetchToken }) })
  } catch (error) {
    // A flag Node refuses ends it as Node's does: `node: <why>`, and its code.
    output.write('stderr')(error?.exitCode ? `node: ${error.message}\n` : `${error?.stack ?? error}\n`)
    return end(error?.exitCode ?? 1)
  }
  const { runtime, run } = made
  waitedFor = { runtime, end }
  installGlobals(runtime, { fetchToken: data.fetchToken })
  runtime.process[Symbol.for('repogo.onExit')] = end
  try {
    run()
  } catch (error) {
    uncaught(error, 'uncaughtException')
  }
  runtime.ended().then(end)
}

// An error nothing caught, in the child or a child of its own on this thread (whose process.exit ends that one).
function uncaught(error, origin, promise) {
  const { runtime, end } = waitedFor
  const { process } = runtime
  try {
    if (error?.constructor?.name === 'ProcessExit') {
      return error.process && error.process !== process ? error.process[Symbol.for('repogo.onExit')]?.(error.code) : end(error.code)
    }
    if (origin === 'unhandledRejection' && process.emit('unhandledRejection', error, promise)) return
    if (process[Symbol.for('repogo.uncaught')](error, origin)) return
    process.stderr.write(`${error?.stack ?? error}\n`)
    end(process[Symbol.for('repogo.finish')](1))
  } catch (thrown) {
    if (thrown?.constructor?.name !== 'ProcessExit') throw thrown
    end(thrown.code)
  }
}

for (const event of ['error', 'unhandledrejection']) {
  addEventListener(event, (caught) => {
    if (!waitedFor) return
    caught.preventDefault()
    uncaught(caught.error ?? caught.reason, event === 'unhandledrejection' ? 'unhandledRejection' : 'uncaughtException', caught.promise)
  })
}
