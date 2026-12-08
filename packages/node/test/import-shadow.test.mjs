import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRuntime } from '../src/runtime.js'
import { files } from '../src/files.js'

// Reduced from rehype-prism-plus, used by the Contentlayer blog. A var declared in a loop belongs to
// the function, so a later return must not be rewritten as the same-named import.
import { shadowCases } from './import-shadow-cases.mjs'

test('loop var bindings shadow imports throughout their function; let and const stay in the loop', async () => {
  for (const body of shadowCases) {
    const dependency = 'export const value = "imported"'
    const source = `import { value } from "./dependency.mjs"; ${body}; export const result = make(); export const outside = value`
    const runtime = createRuntime({ ...files({ 'dependency.mjs': dependency, 'main.mjs': source }) })
    const ours = runtime.require('/main.mjs')
    const depURL = 'data:text/javascript,' + encodeURIComponent(dependency)
    const native = await import('data:text/javascript,' + encodeURIComponent(source.replace('"./dependency.mjs"', JSON.stringify(depURL))))
    const result = (module) => typeof module.result === 'function' ? module.result() : module.result
    assert.deepEqual(result(ours), result(native), body)
    assert.equal(ours.outside, native.outside, body)
  }
})
