// Run after bun run ship. Check the shipped ESM parser in Chrome and WebKit against native modules.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'
import { shadowCases } from './import-shadow-cases.mjs'

const bundle = await readFile(new URL('../../../Sources/WebRuntime/Runtime/node/runtime.js', import.meta.url))
const server = createServer((req, res) => {
  if (req.url === '/runtime.js') {
    res.setHeader('content-type', 'text/javascript')
    res.end(bundle)
  } else res.end('<!doctype html>')
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
try {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      const page = await browser.newPage()
      await page.goto(`http://127.0.0.1:${server.address().port}`)
      const results = await page.evaluate(async cases => {
        const { createRuntime, files } = await import('/runtime.js')
        const results = []
        for (const body of cases) {
          const dependency = 'export const value = "imported"'
          const source = `import { value } from "./dependency.mjs"; ${body}; export const result = make(); export const outside = value`
          const runtime = createRuntime({ ...files({ 'dependency.mjs': dependency, 'main.mjs': source }) })
          const ours = runtime.require('/main.mjs')
          const url = 'data:text/javascript,' + encodeURIComponent(dependency)
          const native = await import('data:text/javascript,' + encodeURIComponent(source.replace('"./dependency.mjs"', JSON.stringify(url))))
          const value = module => [typeof module.result === 'function' ? module.result() : module.result, module.outside]
          results.push({ ours: value(ours), native: value(native) })
        }
        return results
      }, shadowCases)
      for (const [index, result] of results.entries()) assert.deepEqual(result.ours, result.native, shadowCases[index])
      console.log(`${engine.name()} ${browser.version()}: ${results.length} import-shadow cases passed`)
    } finally { await browser.close() }
  }
} finally { await new Promise(resolve => server.close(resolve)) }
