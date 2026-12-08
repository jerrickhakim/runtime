// Child processes a parent waits for, blocked (spawnSync, execSync and execFileSync of node), in a cross-origin isolated
// session whose files a worker of their own holds (app/files-worker.js): the holder starts the child on a thread of its
// own (app/process.js), since a Web Worker made by a blocked one doesn't start, and the child reads and writes the
// session's files through the holder as the parent does. The parent waits on shared memory for the child's output and
// exit code. Elsewhere there is no one to start the child while the parent waits, and spawnSync says so (ENOSYS).
//
// The shared memory: a control block of Int32s, and a buffer each for stdout and stderr, which the child fills up to
// their size (maxBuffer, as Node's limit; more ends the child with ENOBUFS).
const STATE = 0 // RUNNING until the child ends: EXITED, or OVERFLOW when its output outgrew the buffer
const CODE = 1
const LENGTH = { stdout: 2, stderr: 3 }
const RUNNING = 0
const EXITED = 1
const OVERFLOW = 2
// Node's maxBuffer may be Infinity; the buffers are made up front, so they stop at this.
const LARGEST = 64 * 1024 * 1024

// The parent's side, over `held` (port-files.js's portFiles or heldFiles): run(argv, { cwd, env, input, maxBuffer,
// timeout }) → { status, stdout, stderr, error }, stdout and stderr as bytes; `error` is 'ETIMEDOUT' or 'ENOBUFS' when
// the child was ended for that, with no status.
export function syncChildren(held, { fetchToken } = {}) {
  return {
    run(argv, { cwd, env, input = null, maxBuffer = 1024 * 1024, timeout = 0 }) {
      const size = Math.min(Math.max(Number(maxBuffer) || 0, 0), LARGEST)
      const control = new Int32Array(new SharedArrayBuffer(16))
      const stdout = new SharedArrayBuffer(size)
      const stderr = new SharedArrayBuffer(size)
      const channel = new MessageChannel()
      const files = held.connect()
      held.makeProcess(channel.port2, { type: 'sync', argv, cwd, env, input, control: control.buffer, stdout, stderr,
        files, fetchToken }, [files])
      const deadline = timeout > 0 ? performance.now() + timeout : Infinity
      let error = null
      while (Atomics.load(control, STATE) === RUNNING) {
        const left = deadline - performance.now()
        if (left <= 0) {
          error = 'ETIMEDOUT'
          break
        }
        Atomics.wait(control, STATE, RUNNING, left === Infinity ? undefined : left)
      }
      if (Atomics.load(control, STATE) === OVERFLOW) error = 'ENOBUFS'
      // A child ended early is ended for good: the holder terminates its thread.
      if (error) channel.port1.postMessage({ type: 'terminate' })
      channel.port1.close()
      const bytes = (buffer, name) => new Uint8Array(buffer, 0, Atomics.load(control, LENGTH[name])).slice()
      return { status: error ? null : Atomics.load(control, CODE), stdout: bytes(stdout, 'stdout'), stderr: bytes(stderr, 'stderr'), error }
    },
  }
}

// The child's side (app/process.js): `write(name)` for its stdout and stderr, which copies what it writes into the
// parent's buffer, and `end(code)`, which tells the parent it's done.
export function syncChildOutput({ control: buffer, stdout, stderr }) {
  const control = new Int32Array(buffer)
  const buffers = { stdout: new Uint8Array(stdout), stderr: new Uint8Array(stderr) }
  const encoder = new TextEncoder()
  const finish = (state, code = 0) => {
    if (Atomics.load(control, STATE) !== RUNNING) return
    Atomics.store(control, CODE, code)
    Atomics.store(control, STATE, state)
    Atomics.notify(control, STATE)
  }
  return {
    write: (name) => (chunk) => {
      const bytes = typeof chunk === 'string' ? encoder.encode(chunk) : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength)
      const at = Atomics.load(control, LENGTH[name])
      const target = buffers[name]
      if (at + bytes.length > target.length) {
        target.set(bytes.subarray(0, target.length - at), at)
        Atomics.store(control, LENGTH[name], target.length)
        return finish(OVERFLOW)
      }
      target.set(bytes, at)
      Atomics.store(control, LENGTH[name], at + bytes.length)
    },
    end: (code) => finish(EXITED, code),
  }
}
