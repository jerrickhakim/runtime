// Work under way on the page that no process's token counts, but that Node would keep a process alive for: a
// WebAssembly compile (Node's runs on its thread pool), an esbuild call (Node's talks to esbuild's child process, held
// while a request is out), a fetch until its response (Node's holds a socket). It isn't any one process's, so while
// any is under way every child process counts as busy (runtime.js liveness): a child may stay a little longer than it
// would in Node, never end sooner.
let pending = 0

export const pageBusy = () => pending > 0

// `promise`, unchanged, counted until it settles.
export function counted(promise) {
  if (!promise || typeof promise.then !== 'function') return promise
  pending++
  let done = false
  const settle = () => { if (!done) { done = true; pending-- } }
  Promise.resolve(promise).then(settle, settle)
  return promise
}

// `fn` (a function or method that may answer a promise), its promise counted, its `this`, name and length kept.
export function countedFunction(fn) {
  const wrapped = {
    [fn.name](...args) {
      return counted(fn.apply(this, args))
    },
  }[fn.name]
  Object.defineProperty(wrapped, 'length', { value: fn.length })
  return wrapped
}

// The page's WebAssembly.compile, instantiate and their streaming forms, counted: once per page.
let installed = false
export function countWebAssembly() {
  if (installed || typeof WebAssembly !== 'object') return
  installed = true
  for (const name of ['compile', 'instantiate', 'compileStreaming', 'instantiateStreaming']) {
    const descriptor = Reflect.getOwnPropertyDescriptor(WebAssembly, name)
    if (typeof descriptor?.value !== 'function' || !descriptor.writable) continue
    Reflect.defineProperty(WebAssembly, name, { ...descriptor, value: countedFunction(descriptor.value) })
  }
}
