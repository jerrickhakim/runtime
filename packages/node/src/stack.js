// V8's stack trace API, for engines without it (WebKit): Error.captureStackTrace(target), and when code sets
// Error.prepareStackTrace, the stack it answers is built from call sites parsed out of the engine's own stack
// text. Packages like depd read their caller's file through it. Installed only where the engine doesn't
// honor prepareStackTrace already.

// The engine's own Error, kept before any is wrapped (installV8Stacks), so frames are read from its stack text.
const NativeError = Error
const WRAPPED = Symbol.for('repogo.v8Stacks')
const ERROR_TYPES = ['Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'EvalError', 'URIError', 'AggregateError']

export function installStackTraceAPI() {
  if (honorsPrepareStackTrace()) return
  installV8Stacks()
  const native = Error.captureStackTrace
  Error.stackTraceLimit ??= 10
  Error.captureStackTrace = function captureStackTrace(target, constructorOpt) {
    // The engine's own capture when nothing asks for call sites: no stack to parse.
    const prepare = Error.prepareStackTrace
    if (typeof prepare !== 'function' && native) {
      // Not `return native.call(…)`: WebKit drops a tail call's frame, and the stack would lose this one.
      native.call(Error, target, constructorOpt)
      return
    }
    // Drop this function's own frame.
    const sites = parseStack(new NativeError().stack).slice(1, 1 + Error.stackTraceLimit)
    if (typeof prepare === 'function') {
      target.stack = prepare(target, sites)
    } else {
      target.stack = [`${target.name ?? 'Error'}: ${target.message ?? ''}`, ...sites.map((site) => `    at ${site}`)].join('\n')
    }
  }
}

// Node code reads an error's stack as V8 writes it: `Name: message`, then a line per frame. WebKit's stack is the
// frames alone, so a tool that prints `error.stack` (Vite does, for a failed start) says where but never what. Each
// error constructor becomes a Proxy of itself that rewrites a new error's stack that way, as V8 captures it, at
// construction; prototypes, statics and instanceof are the engine's own. Errors the engine throws itself keep
// WebKit's form.
function installV8Stacks() {
  for (const name of ERROR_TYPES) {
    const constructor = globalThis[name]
    if (typeof constructor !== 'function' || constructor[WRAPPED]) continue
    globalThis[name] = new Proxy(constructor, {
      construct: (target, args, newTarget) => withV8Stack(Reflect.construct(target, args, newTarget)),
      apply: (target, self, args) => withV8Stack(Reflect.apply(target, self, args)),
      get: (target, key) => (key === WRAPPED ? true : Reflect.get(target, key)),
    })
  }
}

// The head as it is now, as V8 captures it with the error; the frames only when the stack is read, since most errors
// (a module or file looked for and not there) are caught and dropped unread, and a stack is up to 100 frames.
function withV8Stack(error) {
  const raw = error?.stack
  if (typeof raw !== 'string') return error
  // The first frame is this Proxy's trap, which V8 has no frame for.
  const newline = raw.indexOf('\n')
  const frames = newline < 0 ? '' : raw.slice(newline + 1)
  const head = stackHead(error)
  let formatted = null
  try {
    Object.defineProperty(error, 'stack', {
      configurable: true,
      enumerable: false,
      get: () => (formatted ??= [head, ...parseStack(frames).map((site) => `    at ${site}`)].join('\n')),
      set: (value) => Object.defineProperty(error, 'stack', { value, writable: true, configurable: true, enumerable: false }),
    })
  } catch {
    error.stack = v8Stack(error, frames)
  }
  return error
}

function stackHead(error) {
  return error.message ? `${error.name}: ${error.message}` : String(error.name)
}

// `Name: message` (just `Name` without one), then `    at ` and each WebKit frame as V8 writes it.
export function v8Stack(error, webkitStack) {
  const head = stackHead(error)
  return [head, ...parseStack(webkitStack).map((site) => `    at ${site}`)].join('\n')
}

// util.getCallSites([frameCount][, options]) (Node 22.9): the frames above its caller, as Node's binding gives them,
// `{ functionName, scriptId, scriptName, lineNumber, columnNumber, column }` on a null prototype. Node's
// test/common names a mustNotCall's place with it. V8's own call sites where the engine has them (Chromium);
// WebKit's stack text otherwise. Source maps (options.sourceMap) aren't applied.
export function getCallSites(frameCount = 10, options) {
  if (options === undefined && typeof frameCount === 'object' && frameCount !== null) frameCount = 10
  if (typeof frameCount !== 'number') {
    throw Object.assign(new TypeError(`The "frameCount" argument must be of type number. Received ${typeof frameCount}`), { code: 'ERR_INVALID_ARG_TYPE' })
  }
  if (!(frameCount >= 1 && frameCount <= 200)) {
    throw Object.assign(new RangeError(`The value of "frameCount" is out of range. It must be >= 1 && <= 200. Received ${frameCount}`), { code: 'ERR_OUT_OF_RANGE' })
  }
  const site = (functionName, scriptName, lineNumber, columnNumber) =>
    Object.assign(Object.create(null), { functionName: functionName ?? '', scriptId: '0', scriptName: scriptName ?? '',
      lineNumber: lineNumber ?? 0, columnNumber: columnNumber ?? 0, column: columnNumber ?? 0 })
  if (honorsPrepareStackTrace()) {
    const { prepareStackTrace, stackTraceLimit } = NativeError
    const holder = {}
    try {
      NativeError.prepareStackTrace = (_, sites) => sites
      NativeError.stackTraceLimit = frameCount
      // From this function's caller up, as Node's skips node:util's frame.
      NativeError.captureStackTrace(holder, getCallSites)
      return holder.stack.map((frame) => site(frame.getFunctionName(), frame.getScriptNameOrSourceURL?.() ?? frame.getFileName(),
        frame.getLineNumber(), frame.getColumnNumber()))
    } finally {
      NativeError.prepareStackTrace = prepareStackTrace
      NativeError.stackTraceLimit = stackTraceLimit
    }
  }
  // The first line is this function.
  return parseStack(new NativeError().stack).slice(1, 1 + frameCount)
    .map((frame) => site(frame.name, frame.file, frame.line, frame.column))
}

// The call sites above `constructorOpt` (its caller first), up to `limit`, as V8's Error.captureStackTrace sees them:
// V8's own CallSite objects where the engine has them, parsed ones (getFileName, getLineNumber) from WebKit's stack.
export function captureCallSites(constructorOpt, limit = NativeError.stackTraceLimit ?? 10) {
  if (honorsPrepareStackTrace()) {
    const { prepareStackTrace, stackTraceLimit } = NativeError
    const holder = {}
    try {
      NativeError.prepareStackTrace = (_, sites) => sites
      NativeError.stackTraceLimit = limit
      NativeError.captureStackTrace(holder, constructorOpt)
      return holder.stack
    } finally {
      NativeError.prepareStackTrace = prepareStackTrace
      NativeError.stackTraceLimit = stackTraceLimit
    }
  }
  // WebKit has no constructorOpt: the frames from the last of its name on are dropped, as V8 drops them.
  const sites = parseStack(new NativeError().stack).slice(1)
  const name = constructorOpt?.name
  const at = name ? sites.findLastIndex((site) => site.name === name || site.name.endsWith(`.${name}`)) : -1
  return sites.slice(at + 1, at + 1 + limit)
}

// Leaves Error as it found it: `Object.keys(Error)` is something packages look at (es-errors exports Error).
function honorsPrepareStackTrace() {
  const had = Object.hasOwn(Error, 'prepareStackTrace')
  const previous = Error.prepareStackTrace
  try {
    Error.prepareStackTrace = () => 'prepared'
    const probe = {}
    Error.captureStackTrace?.(probe)
    return probe.stack === 'prepared'
  } finally {
    if (had) Error.prepareStackTrace = previous
    else delete Error.prepareStackTrace
  }
}

// WebKit's lines read `name@file:line:column`, `file:line:column`, or a bare `name@`.
function parseStack(text = '') {
  return text
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const at = line.indexOf('@')
      const name = at >= 0 ? line.slice(0, at) : ''
      const location = at >= 0 ? line.slice(at + 1) : line
      const match = /^(.*):(\d+):(\d+)$/.exec(location)
      return new CallSite(name, match ? match[1] : location || undefined, match ? Number(match[2]) : null, match ? Number(match[3]) : null)
    })
}

class CallSite {
  constructor(name, file, line, column) {
    this.name = name
    this.file = file
    this.line = line
    this.column = column
  }
  getFileName() {
    return this.file
  }
  getScriptNameOrSourceURL() {
    return this.file
  }
  getLineNumber() {
    return this.line
  }
  getColumnNumber() {
    return this.column
  }
  getFunctionName() {
    return this.name || null
  }
  getMethodName() {
    return null
  }
  getTypeName() {
    return null
  }
  getThis() {
    return undefined
  }
  getFunction() {
    return undefined
  }
  getEvalOrigin() {
    return undefined
  }
  isEval() {
    return false
  }
  isNative() {
    return this.file === '[native code]'
  }
  isToplevel() {
    return !this.name
  }
  isConstructor() {
    return false
  }
  isAsync() {
    return false
  }
  isPromiseAll() {
    return false
  }
  toString() {
    const where = this.file ? `${this.file}${this.line === null ? '' : `:${this.line}:${this.column}`}` : '<anonymous>'
    return this.name ? `${this.name} (${where})` : where
  }
}
