import { parse } from 'acorn'

// Eval inside a function loses script globals. Store var/function bindings on the VM context instead;
// declarations inside functions and classes keep their own scope. This is not a separate realm or sandbox.
export function contextScript(code) {
  // A hashbang is only valid on the first line, and the hoisted globals go above it.
  const source = code.replace(/^#!.*/, '')
  const program = parse(source, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true })
  const functions = program.body.filter(node => node.type === 'FunctionDeclaration')
  const variables = new Set()
  const edits = functions.map(node => ({ start: node.start, end: node.end,
    text: source.slice(node.start, node.end).replace(/[^\r\n]/g, ' ') }))
  function names(pattern) {
    if (pattern.type === 'Identifier') variables.add(pattern.name)
    else if (pattern.type === 'RestElement') names(pattern.argument)
    else if (pattern.type === 'AssignmentPattern') names(pattern.left)
    else if (pattern.type === 'ArrayPattern') pattern.elements.filter(Boolean).forEach(names)
    else if (pattern.type === 'ObjectPattern') pattern.properties.forEach(property => names(property.type === 'RestElement' ? property.argument : property.value))
  }
  function visit(node, parent) {
    if (!node || typeof node.type !== 'string') return
    if (/Function|Class/.test(node.type)) return
    if (node.type === 'VariableDeclaration' && node.kind === 'var') {
      node.declarations.forEach(declaration => names(declaration.id))
      const loopBinding = (parent?.type === 'ForInStatement' || parent?.type === 'ForOfStatement') && parent.left === node
      const text = loopBinding ? source.slice(node.declarations[0].id.start, node.declarations[0].id.end)
        : node.declarations.map(({ id, init }) => init
          ? `(${source.slice(id.start, id.end)} = ${source.slice(init.start, init.end)})` : 'void 0').join(', ')
      const inFor = parent?.type === 'ForStatement' && parent.init === node
      edits.push({ start: node.start, end: node.end, text: text + (loopBinding || inFor ? '' : ';') })
      return
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(child => visit(child, node))
      else if (value && typeof value === 'object') visit(value, node)
    }
  }
  visit(program)
  if (!edits.length) return source
  const hoisted = [...variables].map(name => `if (!Object.prototype.hasOwnProperty.call(globalThis, ${JSON.stringify(name)})) globalThis[${JSON.stringify(name)}] = undefined;`)
  hoisted.push(...functions.map(node => `globalThis[${JSON.stringify(node.id.name)}] = (${source.slice(node.start, node.end)});`))
  let body = source
  for (const edit of edits.sort((a, b) => b.start - a.start)) body = body.slice(0, edit.start) + edit.text + body.slice(edit.end)
  let at = 0
  for (const node of program.body) {
    if (!node.directive) break
    at = node.end
  }
  return body.slice(0, at) + '\n' + hoisted.join('\n') + '\n' + body.slice(at)
}

// vm without separate realms: a "new context" is the context object standing in for the global scope (its
// properties are the globals code sees and sets, anything else falls through to the real ones). Enough for
// code that evaluates data-like scripts, as Next does with its manifests; not a sandbox.
export function createVM() {
  const inContext = new Function('__sandbox', '__code', 'with (__sandbox) { return eval(__code) }')
  const runInContext = (code, context = {}) => {
    // The with-scope captures unknown assignments, but membership checks on globalThis must stay real.
    // Next checks for _ENTRIES before reading instrumentation; claiming every key exists breaks that guard.
    let globals
    const handlers = {
      get: (target, key) => (key === 'globalThis' || key === 'self' || key === 'global' ? globals : key in target ? target[key] : globalThis[key]),
      set: (target, key, value) => {
        target[key] = value
        return true
      },
    }
    globals = new Proxy(context, { ...handlers, has: (target, key) => key in target || key in globalThis })
    const sandbox = new Proxy(context, { ...handlers, has: (_, key) => key !== '__code' && key !== 'eval' })
    return inContext(sandbox, contextScript(String(code)))
  }
  const runInThisContext = (code) => (0, eval)(String(code))
  // Next's manifest loader passes its own globalThis and process as parameters.
  // Only compile in the current realm. Never silently discard a requested scope.
  function compileFunction(code, params = [], options = {}) {
    if (typeof code !== 'string' || !Array.isArray(params) || params.some(name => typeof name !== 'string')) {
      throw new TypeError('compileFunction expects a string and an array of parameter names')
    }
    if (options.parsingContext !== undefined || options.contextExtensions?.length) {
      throw new Error('compileFunction with a custom context is not supported')
    }
    const filename = options.filename?.replace(/[\r\n\u2028\u2029]/g, '')
    return new Function(...params, filename ? code + '\n//# sourceURL=' + filename : code)
  }
  class Script {
    constructor(code) {
      this.code = String(code)
    }
    runInNewContext(context) {
      return runInContext(this.code, context)
    }
    runInContext(context) {
      return runInContext(this.code, context)
    }
    runInThisContext() {
      return runInThisContext(this.code)
    }
  }
  return {
    Script,
    compileFunction,
    createContext: (context = {}) => context,
    isContext: (value) => value !== null && typeof value === 'object',
    runInNewContext: runInContext,
    runInContext,
    runInThisContext,
  }
}
