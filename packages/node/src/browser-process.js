// Browserified dependencies can inspect process while their modules initialize, before installGlobals
// installs the project's process. Node already has one; workers start with this minimal bootstrap.
import process from './process-shim.cjs'
if (typeof globalThis.process === 'undefined') globalThis.process = process

// Node 22's disposal symbols (`using`), which WebKit doesn't have yet, made before any module code reads them as it
// loads: a class Next defines with a [Symbol.dispose]() method (its fast setImmediate's) is otherwise keyed "undefined",
// code that polyfills the symbol later (Tailwind's @tailwindcss/node) then finds no such method, and readable-stream
// keeps a private symbol of its own, so its streams' [Symbol.asyncDispose] isn't the one code asks for. The
// registry's are what TypeScript's and Bun's `using` helpers fall back to.
for (const name of ['dispose', 'asyncDispose']) {
  if (!Symbol[name]) Object.defineProperty(Symbol, name, { value: Symbol.for(`Symbol.${name}`), configurable: true })
}
