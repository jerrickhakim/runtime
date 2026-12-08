// A child process's own console, as each Node process has its own: log, info and debug write to its stdout; warn,
// error and trace to its stderr, formatted as util.format formats them (`util()` is the child's util, loaded when
// first used). The parent then reads what the child prints from the child's streams. The runtime's main process
// keeps the page's console, whose output is its stdout already.
export function createConsole(process, util) {
  const { stdout, stderr } = process
  const counts = new Map()
  const timers = new Map()
  let indent = ''
  const writer = (stream) => (...args) => {
    const text = util().format(...args)
    stream.write(`${indent ? text.replace(/^/gm, indent) : text}\n`)
  }
  const log = writer(stdout)
  const error = writer(stderr)
  // Node's formatTime: milliseconds to three places, seconds, minutes or hours past a thousand of each below.
  const elapsed = (label) => {
    const ms = performance.now() - timers.get(label)
    if (ms >= 3_600_000) return `${(ms / 3_600_000).toFixed(3)}h`
    if (ms >= 60_000) return `${(ms / 60_000).toFixed(3)}min`
    if (ms >= 1_000) return `${(ms / 1_000).toFixed(3)}s`
    return `${ms.toFixed(3)}ms`
  }
  const warnMissing = (label, method) => process.emitWarning?.(`No such label '${label}' for console.${method}()`)
  const console = {
    log,
    info: log,
    debug: log,
    dirxml: log,
    error,
    warn: error,
    trace(...args) {
      const head = args.length ? util().format(...args) : ''
      const stack = new Error().stack?.split('\n').slice(1).join('\n') ?? ''
      error(`Trace${head ? `: ${head}` : ''}\n${stack}`)
    },
    dir: (object, options) => log(util().inspect(object, { customInspect: false, ...options })),
    // No table formatting here: the rows as util.inspect shows them.
    table: (data) => log(data),
    assert(value, ...args) {
      if (value) return
      if (typeof args[0] === 'string') args[0] = `Assertion failed: ${args[0]}`
      else args.unshift('Assertion failed')
      error(...args)
    },
    count(label = 'default') {
      label = `${label}`
      counts.set(label, (counts.get(label) ?? 0) + 1)
      log(`${label}: ${counts.get(label)}`)
    },
    countReset(label = 'default') {
      counts.delete(`${label}`)
    },
    group(...label) {
      if (label.length) log(...label)
      indent += '  '
    },
    groupEnd() {
      indent = indent.slice(0, -2)
    },
    time(label = 'default') {
      label = `${label}`
      if (timers.has(label)) return process.emitWarning?.(`Label '${label}' already exists for console.time()`)
      timers.set(label, performance.now())
    },
    timeEnd(label = 'default') {
      label = `${label}`
      if (!timers.has(label)) return warnMissing(label, 'timeEnd')
      log(`${label}: ${elapsed(label)}`)
      timers.delete(label)
    },
    timeLog(label = 'default', ...data) {
      label = `${label}`
      if (!timers.has(label)) return warnMissing(label, 'timeLog')
      log(`${label}: ${elapsed(label)}`, ...data)
    },
  }
  console.groupCollapsed = console.group
  // new console.Console(stdout, stderr), or ({ stdout, stderr }).
  console.Console = function Console(out, err = out) {
    if (out && typeof out.write !== 'function' && out.stdout) [out, err] = [out.stdout, out.stderr ?? out.stdout]
    return createConsole({ stdout: out, stderr: err, emitWarning: process.emitWarning }, util)
  }
  return console
}
