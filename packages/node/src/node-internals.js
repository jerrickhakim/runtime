// Node's own lib files (vendor/node-internals-sources.js: assert, util.inspect, the comparisons and errors behind
// them) run here as Node runs them: each with Node's wrapper arguments, the primordials Node's own
// internal/per_context/primordials.js makes, and `internalBinding` for the native parts they use, written below in
// JavaScript. A public module they require (buffer, path, fs) is the runtime's built-in; an internal one that isn't
// vendored is a shim here, or a stand-in that throws when used, naming what's missing.
//
// What JavaScript can't see, these bindings don't know: a promise's state (every promise is pending to inspect),
// whether an object is a Proxy (never), and what a Map or Set iterator has left (nothing).
import { SOURCES } from './vendor/node-internals-sources.js'
import { parseEnv } from './dotenv.js'

const PROPERTY_FILTER = { ALL_PROPERTIES: 0, ONLY_WRITABLE: 1, ONLY_ENUMERABLE: 2, ONLY_CONFIGURABLE: 4, SKIP_STRINGS: 8, SKIP_SYMBOLS: 16 }
const PROMISE_STATE = { kPending: 0, kFulfilled: 1, kRejected: 2 }

// `builtin(name)` is the runtime's built-in module `name` (buffer, path, fs); `isBuiltin(name)` says whether there is one.
export function createNodeInternals({ builtin, isBuiltin, process, signals, fsConstants, getCallSites, captureCallSites }) {
  const cache = new Map()
  // Node's primordials, made by its own primordials.js. Its ErrorCaptureStackTrace is this file's (below), which
  // leaves the stack to be made when it's read, as V8 does with Node's prepareStackTrace callback: then
  // internal/errors' overrideStackTrace can turn it into the call sites themselves (assert reads its caller's line
  // that way). The engine's own is back on Error once primordials.js has copied it; primordials.Error is Error.
  const primordials = {}
  const engineCapture = Error.captureStackTrace
  Error.captureStackTrace = captureStackTrace
  try {
    run('internal/per_context/primordials', ['primordials'], [primordials])
  } finally {
    Error.captureStackTrace = engineCapture
  }

  const types = typesBinding()
  const bindings = {
    util: utilBinding(),
    types,
    constants: { os: { signals, errno: {}, priority: {}, dlopen: {} }, fs: fsConstants, crypto: {}, zlib: {}, trace: {} },
    os: { getOSInformation: () => ['Darwin', '24.0.0', 'Darwin Kernel Version 24.0.0', 'arm64'] },
    uv: { errname: (code) => `Unknown system error ${code}`, getErrorMap: () => new Map() },
    // What internal/buffer.js takes as it loads. Its string methods go on Buffer.prototype with its numeric ones; buffer.js
    // puts its own back over them (installNodeNumbers), so these only need to exist.
    buffer: {
      compare: (a, b) => builtin('buffer').Buffer.compare(a, b),
      ...Object.fromEntries(['ascii', 'base64', 'base64url', 'latin1', 'hex', 'ucs2', 'utf8'].flatMap((encoding) => [
        [`${encoding}Slice`, function (start, end) { return this.toString(encoding, start, end) }],
        [`${encoding}Write`, function (string, offset, length) { return this.write(string, offset, length, encoding) }],
        [`${encoding}WriteStatic`, function (string, offset, length) { return this.write(string, offset, length, encoding) }],
      ])),
      getZeroFillToggle: () => undefined,
    },
    string_decoder: { encodings: ['ascii', 'utf8', 'base64', 'utf16le', 'latin1', 'hex', 'buffer', 'base64url'] },
    messaging: { DOMException: globalThis.DOMException },
    // No ICU binding: inspect then measures string widths in JavaScript, as a build without Intl does.
    config: { hasIntl: false },
    trace_events: { getCategoryEnabledBuffer: () => new Uint8Array(1), trace: () => {}, isTraceCategoryEnabled: () => false },
    // url.parse's hostnames, as ICU's UTS #46 ToASCII makes them: ignored characters (a soft hyphen) dropped,
    // compatibility-mapped and lowercased (NFKC, so
    // '⁇' becomes '??', which url.js then refuses), then punycode for a label that isn't ASCII.
    encoding_binding: {
      toASCII: (host) => host.replace(/[\u00ad\u034f\u180b-\u180f\u200b\u2060\u2064\ufe00-\ufe0f\ufeff\u{e0100}-\u{e01ef}]/gu, '')
        .normalize('NFKC').toLowerCase().split('.')
        .map((label) => (/^[\x00-\x7f]*$/.test(label) ? label : `xn--${builtin('punycode').encode(label)}`)).join('.'),
    },
    get url() {
      return (made.urlBinding ??= urlBinding())
    },
  }

  const made = {}
  const shims = {
    'internal/options': {
      getOptionValue: (name) => OPTIONS[name],
      getEmbedderOptions: () => ({}),
    },
    'internal/bootstrap/realm': { BuiltinModule: { exists: (id) => isBuiltin(id), canBeRequiredByUsers: (id) => isBuiltin(id) } },
    'internal/tty': { getColorDepth: () => 1, hasColors: () => false },
    'internal/v8/startup_snapshot': { namespace: { isBuildingSnapshot: () => false, addSerializeCallback() {}, addDeserializeCallback() {} } },
    get 'internal/url'() {
      return (made.url ??= internalURL())
    },
    'internal/encoding': { TextEncoder, TextDecoder },
    // util.log's console: the process's, writing to its stdout as Node's global console does.
    'internal/console/global': {
      log: (...args) => process.stdout.write(`${require('internal/util/inspect').format(...args)}\n`),
      error: (...args) => process.stderr.write(`${require('internal/util/inspect').format(...args)}\n`),
    },
    // The browser's own: a signal crosses to a worker as it is.
    'internal/abort_controller': {
      aborted: (signal, resource) => new Promise((resolve) => {
        if (signal.aborted) return resolve()
        signal.addEventListener('abort', () => resolve(), { once: true })
        void resource
      }),
      transferableAbortSignal: (signal) => signal,
      transferableAbortController: () => new AbortController(),
    },
  }

  function captureStackTrace(target, constructorOpt) {
    const sites = captureCallSites(constructorOpt ?? captureStackTrace, Error.stackTraceLimit ?? 10)
    let stack
    Object.defineProperty(target, 'stack', {
      configurable: true,
      enumerable: false,
      get() {
        if (stack !== undefined) return stack
        const override = cache.get('internal/errors')?.exports.overrideStackTrace?.get(target)
        if (override) {
          cache.get('internal/errors').exports.overrideStackTrace.delete(target)
          return (stack = override(target, sites))
        }
        const head = target instanceof Error || 'message' in target ? `${target.name ?? 'Error'}: ${target.message ?? ''}` : 'Error'
        return (stack = [head, ...sites.map((site) => `    at ${site}`)].join('\n'))
      },
      set(value) {
        stack = value
      },
    })
  }

  // The parts of Node's internal/url (which its native URL parser backs) that url.js and the inspector use, Node's own
  // functions on the browser's URL, with Node's errors. POSIX paths only, as on macOS.
  function internalURL() {
    const { codes } = require('internal/errors')
    const path = builtin('path')
    const isURL = (value) => value instanceof URL
    const domainToASCII = function domainToASCII(domain) {
      if (arguments.length < 1) throw new codes.ERR_MISSING_ARGS('domain')
      return made.urlBinding.domainToASCII(`${domain}`)
    }
    const domainToUnicode = function domainToUnicode(domain) {
      if (arguments.length < 1) throw new codes.ERR_MISSING_ARGS('domain')
      return made.urlBinding.domainToUnicode(`${domain}`)
    }
    made.urlBinding ??= urlBinding()
    function urlToHttpOptions(url) {
      const { hostname, pathname, port, username, password, search } = url
      const options = {
        __proto__: null,
        ...url, // In case the url object was extended by the user.
        protocol: url.protocol,
        hostname: hostname && hostname[0] === '[' ? hostname.slice(1, -1) : hostname,
        hash: url.hash,
        search,
        pathname,
        path: `${pathname || ''}${search || ''}`,
        href: url.href,
      }
      if (port !== '') options.port = Number(port)
      if (username || password) options.auth = `${decodeURIComponent(username)}:${decodeURIComponent(password)}`
      return options
    }
    function getPathFromURLPosix(url) {
      if (url.hostname !== '') throw new codes.ERR_INVALID_FILE_URL_HOST('darwin')
      const { pathname } = url
      for (let n = 0; n < pathname.length; n++) {
        if (pathname[n] === '%') {
          const third = pathname.codePointAt(n + 2) | 0x20
          if (pathname[n + 1] === '2' && third === 102) throw new codes.ERR_INVALID_FILE_URL_PATH('must not include encoded / characters')
        }
      }
      return decodeURIComponent(pathname)
    }
    function getPathFromURLWin32(url) {
      const { hostname } = url
      let { pathname } = url
      for (let n = 0; n < pathname.length; n++) {
        if (pathname[n] === '%') {
          const third = pathname.codePointAt(n + 2) | 0x20
          if ((pathname[n + 1] === '2' && third === 102) || (pathname[n + 1] === '5' && third === 99)) {
            throw new codes.ERR_INVALID_FILE_URL_PATH('must not include encoded \\ or / characters')
          }
        }
      }
      pathname = decodeURIComponent(pathname.replaceAll('/', '\\'))
      // A hostname is a UNC path's server.
      if (hostname !== '') return `\\\\${domainToUnicode(hostname)}${pathname}`
      const letter = pathname.codePointAt(1) | 0x20
      if (letter < 97 || letter > 122 || pathname[2] !== ':') throw new codes.ERR_INVALID_FILE_URL_PATH('must be absolute')
      return pathname.slice(1)
    }
    function fileURLToPath(file, options) {
      if (typeof file === 'string') file = new URL(file)
      else if (!isURL(file)) throw new codes.ERR_INVALID_ARG_TYPE('path', ['string', 'URL'], file)
      if (file.protocol !== 'file:') throw new codes.ERR_INVALID_URL_SCHEME('file')
      return options?.windows ? getPathFromURLWin32(file) : getPathFromURLPosix(file)
    }
    function fileURLToPathBuffer(file, options) {
      return builtin('buffer').Buffer.from(fileURLToPath(file, options))
    }
    // A path's characters as Node 22's URL encodes them in pathToFileURL: controls, space, "#%<>?[\\]^`{|}~, and
    // anything not ASCII, as UTF-8; separators are already '/'.
    const encodePath = (text) => text.replace(/[\x00-\x20"#%<>?[\\\]^`{|}~\x7f-\u{10ffff}]/gu,
      (char) => [...new TextEncoder().encode(char)].map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`).join(''))
    function pathToFileURL(filepath, options) {
      const windows = options?.windows ?? false
      if (windows && filepath.startsWith('\\\\')) {
        // UNC path format: \\server\share\resource; "\\?\UNC\" is an extended one.
        const isExtendedUNC = filepath.startsWith('\\\\?\\UNC\\')
        const prefixLength = isExtendedUNC ? 8 : 2
        const hostnameEndIndex = filepath.indexOf('\\', prefixLength)
        if (hostnameEndIndex === -1) throw new codes.ERR_INVALID_ARG_VALUE('path', filepath, 'Missing UNC resource path')
        if (hostnameEndIndex === 2) throw new codes.ERR_INVALID_ARG_VALUE('path', filepath, 'Empty UNC servername')
        const hostname = domainToASCII(filepath.slice(prefixLength, hostnameEndIndex))
        return new URL(`file://${hostname}${encodePath(filepath.slice(hostnameEndIndex).replaceAll('\\', '/'))}`)
      }
      let resolved = windows ? path.win32.resolve(filepath) : path.posix.resolve(filepath)
      // path.resolve strips trailing slashes so we must add them back
      const last = filepath.charCodeAt(filepath.length - 1)
      if ((last === 47 || (windows && last === 92)) && resolved[resolved.length - 1] !== (windows ? '\\' : '/')) resolved += '/'
      if (windows) resolved = `/${resolved.replaceAll('\\', '/')}`
      return new URL(`file://${encodePath(resolved)}`)
    }
    return {
      fileURLToPath,
      fileURLToPathBuffer,
      pathToFileURL,
      toPathIfFileURL: (value) => (isURL(value) ? fileURLToPath(value) : value),
      URL,
      URLSearchParams,
      URLParse: URL.parse,
      domainToASCII,
      domainToUnicode,
      urlToHttpOptions,
      isURL,
      unsafeProtocol: new Set(['javascript', 'javascript:']),
      hostlessProtocol: new Set(['javascript', 'javascript:']),
      slashedProtocol: new Set(['http', 'http:', 'https', 'https:', 'ftp', 'ftp:', 'gopher', 'gopher:', 'file', 'file:',
        'ws', 'ws:', 'wss', 'wss:']),
    }
  }

  // What Node's URL binding (ada) answers url.js, from the browser's URL.
  function urlBinding() {
    const host = (domain) => {
      try {
        return new URL(`ws://${domain}`).hostname
      } catch {
        return ''
      }
    }
    const unicode = (domain) => domain.split('.').map((label) => (label.startsWith('xn--') ? builtin('punycode').toUnicode(label) : label)).join('.')
    return {
      domainToASCII: host,
      domainToUnicode: (domain) => {
        const ascii = host(domain)
        return ascii && unicode(ascii)
      },
      // url.format(URL, options): its href without what the options leave out.
      format(href, fragment, useUnicode, search, auth) {
        const url = new URL(href)
        const authority = href.slice(url.protocol.length).startsWith('//')
        let out = url.protocol + (authority ? '//' : '')
        if (auth && (url.username || url.password)) out += `${url.username}${url.password ? `:${url.password}` : ''}@`
        out += useUnicode ? unicode(url.hostname) : url.hostname
        if (url.port) out += `:${url.port}`
        out += url.pathname
        if (search) out += url.search
        if (fragment) out += url.hash
        return out
      },
      getOrigin: (href) => new URL(href).origin,
    }
  }

  function internalBinding(name) {
    return bindings[name] ?? standIn(`internalBinding('${name}')`)
  }

  function run(id, names, values) {
    // Named for stack traces as Node names its own: node:internal/util/inspect.
    const fn = new Function(...names, `${SOURCES[id]}\n//# sourceURL=node:${id}`)
    return fn(...values)
  }

  function require(id) {
    const cached = cache.get(id)
    if (cached) return cached.exports
    if (SOURCES[id]) {
      const module = { exports: {}, id }
      cache.set(id, module)
      run(id, ['exports', 'require', 'module', 'process', 'internalBinding', 'primordials'],
        [module.exports, require, module, process, internalBinding, primordials])
      SET_UP[id]?.(module.exports, process)
      return module.exports
    }
    if (shims[id]) return shims[id]
    if (isBuiltin(id)) return builtin(id)
    return standIn(`node:${id}`)
  }

  function utilBinding() {
    const privateSymbols = new Proxy({}, { get: (made, name) => (made[name] ??= Symbol(String(name))) })
    return {
      constants: { ...PROPERTY_FILTER, ...PROMISE_STATE, kDisallowCloneAndTransfer: 0, kTransferable: 1, kCloneable: 2 },
      privateSymbols,
      // Own keys that aren't array indices, as V8's KeyCollectionMode::kOwnOnly with IndexFilter::kSkipIndices.
      getOwnNonIndexProperties(object, filter) {
        const keys = []
        for (const key of Reflect.ownKeys(object)) {
          if (typeof key === 'string' && isArrayIndex(key)) continue
          if (typeof key === 'symbol' ? filter & PROPERTY_FILTER.SKIP_SYMBOLS : filter & PROPERTY_FILTER.SKIP_STRINGS) continue
          if (filter & PROPERTY_FILTER.ONLY_ENUMERABLE && !Object.getOwnPropertyDescriptor(object, key)?.enumerable) continue
          keys.push(key)
        }
        return keys
      },
      // A promise's state isn't visible from JavaScript.
      getPromiseDetails: () => [PROMISE_STATE.kPending],
      getProxyDetails: () => undefined,
      previewEntries: (value, isIterator) => (isIterator ? [[], false] : []),
      getConstructorName(object) {
        for (let at = object; at !== null && at !== undefined; at = Object.getPrototypeOf(at)) {
          const constructor = Object.getOwnPropertyDescriptor(at, 'constructor')?.value
          if (typeof constructor === 'function' && constructor.name) return constructor.name
        }
        return 'Object'
      },
      getExternalValue: () => 0n,
      // From util.getCallSites' caller, as Node's native one starts: past this shim's frame and node:util's.
      getCallSites: (frames) => getCallSites(Math.min(frames + 2, 200)).slice(2, 2 + frames),
      isInsideNodeModules: () => false,
      isConstructor(fn) {
        try {
          Reflect.construct(String, [], fn)
          return true
        } catch {
          return false
        }
      },
      // Each key a getter that requires `id` when first read, as Node's lazy globals are.
      defineLazyProperties(target, id, keys, enumerable = true) {
        for (const key of keys) {
          let value
          let made = false
          Object.defineProperty(target, key, {
            enumerable,
            configurable: true,
            get: () => (made ? value : ((made = true), (value = require(id)[key]))),
            set: (next) => Object.defineProperty(target, key, { value: next, writable: true, configurable: true, enumerable }),
          })
        }
      },
      guessHandleType: () => 'UNKNOWN',
      parseEnv,
      sleep(ms) {
        try {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
        } catch {
          const until = Date.now() + ms
          while (Date.now() < until) {}
        }
      },
      toUSVString: (text) => String(text).toWellFormed(),
      arrayBufferViewHasBuffer: () => true,
      WeakReference: class WeakReference {
        #target
        constructor(target) {
          this.#target = new WeakRef(target)
        }
        get() {
          return this.#target.deref()
        }
        incRef() {}
        decRef() {}
      },
    }
  }

  return { require, primordials, internalBinding }
}

// A canonical array index: "0" to "4294967294", without leading zeros.
function isArrayIndex(key) {
  if (key === '0') return true
  if (!/^[1-9]\d{0,9}$/.test(key)) return false
  return Number(key) < 4294967295
}

// V8's type checks (node_types.cc), from what JavaScript can see: brand checks through the intrinsics' own methods,
// which throw on anything else, and the engine's toStringTag for functions and iterators. isProxy and isExternal
// are always false.
function typesBinding() {
  const tag = (value) => Object.prototype.toString.call(value).slice(8, -1)
  const brand = (check) => (value) => {
    if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return false
    try {
      check(value)
      return true
    } catch {
      return false
    }
  }
  const getter = (prototype, name) => Object.getOwnPropertyDescriptor(prototype, name).get
  const isArrayBuffer = brand((value) => getter(ArrayBuffer.prototype, 'byteLength').call(value))
  const isSharedArrayBuffer = typeof SharedArrayBuffer === 'function'
    ? brand((value) => getter(SharedArrayBuffer.prototype, 'byteLength').call(value))
    : () => false
  const boxed = (prototype) => brand((value) => prototype.valueOf.call(value))
  const isNumberObject = boxed(Number.prototype)
  const isStringObject = boxed(String.prototype)
  const isBooleanObject = boxed(Boolean.prototype)
  const isBigIntObject = boxed(BigInt.prototype)
  const isSymbolObject = boxed(Symbol.prototype)
  const functionTag = (value) => typeof value === 'function' && value[Symbol.toStringTag]
  return {
    isExternal: () => false,
    isDate: brand((value) => Date.prototype.getTime.call(value)),
    isArgumentsObject: (value) => typeof value === 'object' && value !== null && tag(value) === 'Arguments',
    isBigIntObject,
    isBooleanObject,
    isNumberObject,
    isStringObject,
    isSymbolObject,
    isBoxedPrimitive: (value) => isNumberObject(value) || isStringObject(value) || isBooleanObject(value) || isBigIntObject(value) || isSymbolObject(value),
    isNativeError: typeof Error.isError === 'function' ? Error.isError : (value) => typeof value === 'object' && value !== null && tag(value) === 'Error',
    isRegExp: brand((value) => {
      if (value === RegExp.prototype) throw new TypeError()
      return getter(RegExp.prototype, 'source').call(value)
    }),
    isAsyncFunction: (value) => functionTag(value) === 'AsyncFunction' || functionTag(value) === 'AsyncGeneratorFunction',
    isGeneratorFunction: (value) => functionTag(value) === 'GeneratorFunction' || functionTag(value) === 'AsyncGeneratorFunction',
    isGeneratorObject: (value) => typeof value === 'object' && value !== null && (tag(value) === 'Generator' || tag(value) === 'AsyncGenerator'),
    isPromise: (value) => value instanceof Promise || (typeof value === 'object' && value !== null && tag(value) === 'Promise'),
    isMap: brand((value) => Map.prototype.has.call(value)),
    isSet: brand((value) => Set.prototype.has.call(value)),
    isWeakMap: brand((value) => WeakMap.prototype.has.call(value, {})),
    isWeakSet: brand((value) => WeakSet.prototype.has.call(value, {})),
    isMapIterator: (value) => typeof value === 'object' && value !== null && tag(value) === 'Map Iterator',
    isSetIterator: (value) => typeof value === 'object' && value !== null && tag(value) === 'Set Iterator',
    isArrayBuffer,
    isSharedArrayBuffer,
    isAnyArrayBuffer: (value) => isArrayBuffer(value) || isSharedArrayBuffer(value),
    isDataView: brand((value) => getter(DataView.prototype, 'byteLength').call(value)),
    isProxy: () => false,
    isModuleNamespaceObject: (value) => typeof value === 'object' && value !== null && tag(value) === 'Module' && Object.getPrototypeOf(value) === null,
  }
}

// What Node's bootstrap does to a lib file after loading it (internal/process/pre_execution.js).
const SET_UP = {
  'internal/util/debuglog': (debuglog, process) => debuglog.initializeDebugEnv(process.env.NODE_DEBUG),
}

// Node's command-line options as a plain `node script` has them.
const OPTIONS = {
  '--pending-deprecation': false,
  '--no-deprecation': false,
  '--throw-deprecation': false,
  '--trace-deprecation': false,
  '--trace-warnings': false,
  '--enable-source-maps': false,
  '--experimental-require-module': true,
  '--warnings': true,
  '--stack-trace-limit': 10,
  '--disable-warning': [],
}

// A module or binding that isn't here: loads (Node's files destructure what they need as they load), and each
// member throws ERR_NOT_AVAILABLE_ON_IPHONE once it's called, naming itself.
function standIn(name) {
  const member = (path) => new Proxy(function () {}, {
    apply: () => fail(path),
    construct: () => fail(path),
    get: (_, key) => (typeof key === 'symbol' || key === 'then' ? undefined : member(`${path}.${key}`)),
  })
  const fail = (path) => {
    throw Object.assign(new Error(`${path} is not available in the runtime yet`), { code: 'ERR_NOT_AVAILABLE_ON_IPHONE' })
  }
  return new Proxy({}, { get: (_, key) => (typeof key === 'symbol' || key === 'then' || key === '__esModule' ? undefined : member(`${name}.${key}`)) })
}
