import EventEmitter from './events.js'
import stream from 'readable-stream/lib/ours/browser.js'
import { Buffer } from './buffer.js'

// child_process.spawn and fork for Node itself (`process.execPath` or `node`): the script runs in a child runtime with its
// own process, on the same files, its output on the child's stdout and stderr, and exit or close once it's
// done (or exits). A package manager runs where the session has them (runNode.command); anything else fails as a
// missing command does in Node.
// `hold()` keeps the parent alive while a child runs (runtime.js liveness), until its 'close'; child.unref() lets it end.
// The commands a session may run as a child beside `node` (runNode.command).
const PACKAGE_MANAGERS = new Set(['npm', 'npx', 'pnpm', 'yarn', 'bun'])

export function createChildProcess({ process, runNode, hold }) {
  let nextPid = 2
  const spawn = (command, args = [], options = {}) => {
    if (!Array.isArray(args)) [options, args] = [args ?? {}, []]
    const child = new EventEmitter()
    child.pid = nextPid++
    child.stdin = null
    // Each of stdout and stderr as `stdio` says: piped to the child's stream (the default), inherited (this process's
    // own: tsx and concurrently run their children so), a stream given, or ignored; null on the child unless piped.
    const stdio = typeof options.stdio === 'string' ? [options.stdio, options.stdio, options.stdio] : options.stdio ?? []
    const output = (fd, own) => {
      const how = stdio[fd] ?? 'pipe'
      if (how === 'inherit' || how === fd) return { stream: null, write: (text) => own.write(text) }
      if (how && typeof how === 'object' && typeof how.write === 'function') return { stream: null, write: (text) => how.write(text) }
      if (how === 'ignore') return { stream: null, write: () => {} }
      const readable = new stream.Readable({ read() {} })
      return { stream: readable, write: (text) => readable.push(text) }
    }
    const out = output(1, process.stdout)
    const err = output(2, process.stderr)
    child.stdout = out.stream
    child.stderr = err.stream
    child.exitCode = null
    child.killed = false
    child.kill = () => (child.killed = true)
    const token = hold()
    child.unref = () => (token.unref(), child)
    child.ref = () => (token.ref(), child)
    child.once('close', token.release)
    // 'close' a task after 'exit', once the output has gone out, as Node closes a child's stdio first.
    const finish = (code) => {
      child.exitCode = code
      child.stdout?.push(null)
      child.stderr?.push(null)
      child.emit('exit', code, null)
      setTimeout(() => child.emit('close', code, null), 0)
    }
    setTimeout(() => {
      // A package manager (`npm install -D typescript`, as Next runs it), when the session runs them (worker.js
      // `commands`): an install ends with its code; a script or a package's command is a `node` run after all.
      const manager = PACKAGE_MANAGERS.has(command) && runNode.command
      if (manager) {
        return manager(command, args, { cwd: options.cwd ?? process.cwd(), env: options.env ?? process.env, stdout: out.write, stderr: err.write })
          .then((ran) => {
            if (!ran.node) return finish(ran.code)
            args = ran.node
            runHere()
          }, (error) => {
            err.write(`${command}: ${error.message}\n`)
            finish(1)
          })
      }
      if (command !== process.execPath && command !== 'node') {
        const error = new Error(`spawn ${command} ENOENT`)
        Object.assign(error, { code: 'ENOENT', errno: -2, syscall: `spawn ${command}`, path: command, spawnargs: args })
        child.emit('error', error)
        return queueMicrotask(() => child.emit('close', -2, null))
      }
      // A run of the same command made ahead on another thread, when one was (worker.js childrenAhead): its output,
      // or null to run it here after all.
      const ahead = runNode.ahead?.take(args, options.cwd ?? process.cwd())
      if (ahead) {
        return ahead.then((done) => {
          if (!done) return runHere()
          if (done.stdout) out.write(done.stdout)
          if (done.stderr) err.write(done.stderr)
          finish(done.code)
        })
      }
      runHere()
    }, 0)
    return child

    function runHere() {
      try {
        const ran = runNode(args, {
          cwd: options.cwd ?? process.cwd(),
          env: options.env ?? process.env,
          stdout: out.write,
          stderr: err.write,
        })
        // It ends when it exits (process.exit later, from code the script started) or has nothing left to do.
        ran[Symbol.for('repogo.onExit')] = (code) => child.exitCode === null && finish(code)
        const idle = ran[Symbol.for('repogo.idle')]
        if (idle) idle.then((code) => child.exitCode === null && finish(code))
        else finish(ran[Symbol.for('repogo.finish')]())
      } catch (error) {
        if (error?.constructor?.name === 'ProcessExit') return finish(error.code)
        // A flag Node refuses ends it as Node's does: `node: <why>`, and its code.
        err.write(error?.exitCode ? `node: ${error.message}\n` : String(error?.stack ?? error))
        finish(error?.exitCode ?? 1)
      }
    }
  }

  // fork: the module in a child runtime that stays to take messages. What the parent sends before the child
  // has loaded waits for it; process.exit in the child, or kill(), ends it.
  const fork = (modulePath, args = [], options = {}) => {
    if (!Array.isArray(args)) [options, args] = [args ?? {}, []]
    const child = new EventEmitter()
    child.pid = nextPid++
    child.stdin = null
    child.stdout = options.silent ? new stream.Readable({ read() {} }) : null
    child.stderr = options.silent ? new stream.Readable({ read() {} }) : null
    child.exitCode = null
    child.signalCode = null
    child.killed = false
    child.connected = true
    let childProcess = null
    let waiting = []
    const finish = (code, signal = null) => {
      if (child.exitCode !== null || child.signalCode) return
      child.exitCode = code
      child.signalCode = signal
      child.connected = false
      childProcess?.[Symbol.for('repogo.stop')]?.()
      child.stdout?.push(null)
      child.stderr?.push(null)
      child.emit('exit', code, signal)
      setTimeout(() => child.emit('close', code, signal), 0)
    }
    // Runs child code from an event, and ends the child if it calls process.exit there.
    const inChild = (work) => {
      try {
        work()
      } catch (error) {
        if (error?.constructor?.name === 'ProcessExit') return finish(error.code)
        throw error
      }
    }
    const deliver = (message) => inChild(() => childProcess.emit('message', structuredClone(message)))
    child.send = (message, ...rest) => {
      if (!child.connected) return false
      if (childProcess) queueMicrotask(() => deliver(message))
      else waiting.push(message)
      rest.find((item) => typeof item === 'function')?.(null)
      return true
    }
    child.kill = (signal = 'SIGTERM') => {
      child.killed = true
      finish(null, signal)
      return true
    }
    // Disconnecting tells the child too, whose channel then lets it end.
    child.disconnect = () => {
      if (!child.connected) return
      child.connected = false
      if (childProcess?.connected) queueMicrotask(() => inChild(() => childProcess.disconnect()))
      child.emit('disconnect')
    }
    // A running child keeps its parent alive until it exits, as Node's handle does.
    const token = hold()
    child.once('exit', token.release)
    child.unref = () => (token.unref(), child)
    child.ref = () => (token.ref(), child)
    setTimeout(() => inChild(() => {
      childProcess = runNode([modulePath, ...args], {
        cwd: options.cwd ?? process.cwd(),
        env: options.env ?? process.env,
        stdout: (text) => (child.stdout ? child.stdout.push(text) : process.stdout.write(text)),
        stderr: (text) => (child.stderr ? child.stderr.push(text) : process.stderr.write(text)),
        ipc: (message) => queueMicrotask(() => child.connected && child.emit('message', structuredClone(message))),
      })
      for (const message of waiting) queueMicrotask(() => deliver(message))
      waiting = []
      // It ends when it exits, or has nothing left to do and isn't listening to its parent.
      childProcess[Symbol.for('repogo.onExit')] = (code) => finish(code)
      childProcess[Symbol.for('repogo.idle')]?.then((code) => finish(code))
    }), 0)
    return child
  }
  // execFile and exec over spawn: the output collected, then `callback(error, stdout, stderr)`. A command line for
  // exec is split on spaces, enough for `node script.js`; anything else is a missing command, as above.
  const execFile = (file, args = [], options = {}, callback) => {
    if (typeof args === 'function') [callback, args, options] = [args, [], {}]
    else if (!Array.isArray(args)) [callback, options, args] = [options, args ?? {}, []]
    if (typeof options === 'function') [callback, options] = [options, {}]
    const child = spawn(file, args, options)
    const text = options?.encoding !== 'buffer'
    const out = []
    const err = []
    child.stdout?.on('data', (chunk) => out.push(String(chunk)))
    child.stderr?.on('data', (chunk) => err.push(String(chunk)))
    const collected = (parts) => (text ? parts.join('') : Buffer.from(parts.join('')))
    let done = false
    const end = (error) => {
      if (done) return
      done = true
      callback?.(error, collected(out), collected(err))
    }
    child.on('error', (error) => end(Object.assign(error, { cmd: [file, ...args].join(' ') })))
    child.on('close', (code) => {
      if (code === 0) return end(null)
      const error = new Error(`Command failed: ${[file, ...args].join(' ')}\n${err.join('')}`)
      end(Object.assign(error, { code, killed: false, signal: null, cmd: [file, ...args].join(' ') }))
    })
    return child
  }
  const exec = (command, options, callback) => {
    if (typeof options === 'function') [callback, options] = [options, {}]
    const words = commandWords(command)
    if (!words) return execFile('/bin/sh', ['-c', String(command)], options, callback)
    return execFile(words[0], words.slice(1), options, callback)
  }
  // spawnSync of node runs the child on a thread of its own while this one waits (runNode.sync, sync-children.js),
  // where the session has one to start it; elsewhere `node` is a command the runtime has but can't wait on (ENOSYS,
  // as Node's error is shaped), and anything else one it doesn't have (ENOENT).
  const isNode = (file) => file === 'node' || file === process.execPath
  const spawnError = (file, args, code) => {
    const error = new Error(`spawnSync ${file} ${code}`)
    return Object.assign(error, { errno: -ERRNO[code], code, syscall: `spawnSync ${file}`, path: file, spawnargs: args })
  }
  const spawnSync = (file, args = [], options = {}) => {
    if (!Array.isArray(args)) [options, args] = [args ?? {}, []]
    options ??= {}
    const failed = (code) => ({ pid: 0, output: null, stdout: undefined, stderr: undefined, status: null, signal: null,
      error: spawnError(file, args, code) })
    if (!isNode(file)) return failed('ENOENT')
    if (!runNode.sync) return failed('ENOSYS')
    const input = options.input ?? options.stdio?.[0]?.input
    const ran = runNode.sync(args, {
      cwd: options.cwd ?? process.cwd(),
      env: options.env ?? process.env,
      input: input == null ? null : typeof input === 'string' ? Buffer.from(input, options.encoding) : Buffer.from(input.buffer, input.byteOffset, input.byteLength),
      maxBuffer: options.maxBuffer ?? 1024 * 1024,
      timeout: options.timeout ?? 0,
    })
    // Each of stdout and stderr: piped (the default) comes back, inherited goes to this process's own, ignored is null.
    const stdio = typeof options.stdio === 'string' ? [options.stdio, options.stdio, options.stdio] : options.stdio ?? []
    const text = options.encoding && options.encoding !== 'buffer'
    const [stdout, stderr] = [[ran.stdout, 1, process.stdout], [ran.stderr, 2, process.stderr]].map(([bytes, fd, own]) => {
      const how = stdio[fd] ?? 'pipe'
      if (how === 'inherit' || how === fd) return own.write(Buffer.from(bytes)), null
      if (how === 'ignore') return null
      return text ? Buffer.from(bytes).toString(options.encoding) : Buffer.from(bytes)
    })
    return { pid: nextPid++, output: [null, stdout, stderr], stdout, stderr, status: ran.status,
      signal: ran.error ? options.killSignal ?? 'SIGTERM' : null, ...(ran.error && { error: spawnError(file, args, ran.error) }) }
  }
  // execFileSync and execSync over spawnSync, as Node's: stderr goes to this process's own unless `stdio` says
  // otherwise; a failed child throws, with what spawnSync gave on the error.
  const runSync = (file, args, options, command) => {
    options ??= {}
    const ran = spawnSync(file, args, options)
    if (!options.stdio && ran.stderr) process.stderr.write(ran.stderr)
    if (ran.error) throw Object.assign(ran.error, ran)
    if (ran.status !== 0) {
      const message = `Command failed: ${command ?? [file, ...args].join(' ')}${ran.stderr?.length ? `\n${ran.stderr}` : ''}`
      throw Object.assign(new Error(message), ran)
    }
    return ran.stdout
  }
  const execFileSync = (file, args = [], options) => {
    if (!Array.isArray(args)) [options, args] = [args, []]
    return runSync(file, args, options)
  }
  const execSync = (command, options) => {
    const words = commandWords(command)
    if (!words) return runSync('/bin/sh', ['-c', String(command)], options, command)
    return runSync(words[0], words.slice(1), options, command)
  }
  return { spawn, fork, execFile, exec, spawnSync, execFileSync, execSync }
}

// errno as Darwin numbers them, given negated as Node's errors give them.
const ERRNO = { ENOENT: 2, ENOBUFS: 55, ETIMEDOUT: 60, ENOSYS: 78 }

// The words of a command line as sh splits it, with its quotes and backslashes; null when it uses anything else of
// the shell's (pipes, redirects, `;`, `&&`, variables, globs), which there's no shell here to run.
export function commandWords(command) {
  const words = []
  let word = null
  let quote = null
  const text = String(command)
  for (let at = 0; at < text.length; at++) {
    const char = text[at]
    if (quote === "'") {
      if (char === "'") quote = null
      else word += char
    } else if (quote === '"') {
      if (char === '"') quote = null
      else if (char === '\\' && '"\\$`'.includes(text[at + 1] ?? '')) word += text[++at]
      else if ('$`'.includes(char)) return null
      else word += char
    } else if (char === "'" || char === '"') {
      quote = char
      word ??= ''
    } else if (char === '\\') {
      word = (word ?? '') + (text[++at] ?? '')
    } else if (/\s/.test(char)) {
      if (word !== null) words.push(word)
      word = null
    } else if ('|&;<>()$`*?[]{}\n'.includes(char) || ('~#'.includes(char) && word === null)) {
      return null
    } else {
      word = (word ?? '') + char
    }
  }
  if (quote) return null
  if (word !== null) words.push(word)
  return words.length ? words : null
}
