import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRuntime } from '../src/runtime.js'
import { files } from '../src/files.js'

const tree = {
  '/main.mjs': 'import { value } from "dependency"; export const result = value + 1',
  '/node_modules/dependency/package.json': '{ "name": "dependency", "type": "module", "main": "index.js" }',
  '/node_modules/dependency/index.js': 'export const value = 41',
}

// One line a second after the outermost load: totals, then packages and files with their own times.
test('REPOGO_MODULE_TIMING logs where loading modules went, by package and file', async (t) => {
  const lines = []
  t.mock.method(console, 'log', (line) => lines.push(String(line)))
  const runtime = createRuntime({ ...files(tree), env: { REPOGO_MODULE_TIMING: '1' } })
  assert.equal(runtime.require('/main.mjs').result, 42)
  await new Promise((resolve) => setTimeout(resolve, 1100))
  const reports = lines.filter((line) => line.startsWith('module-timing '))
  assert.equal(reports.length, 1)
  const report = JSON.parse(reports[0].slice('module-timing '.length))
  assert.equal(report.entry, '/main.mjs')
  assert.equal(report.modules, 2)
  assert.deepEqual(report.packages.map(([name, modules]) => [name, modules]).sort(), [['(project)', 1], ['dependency', 1]])
  assert.deepEqual(report.files.map(([file]) => file).sort(), ['/main.mjs', 'dependency/index.js'])
  for (const key of ['readMS', 'convertMS', 'compileMS', 'runMS', 'resolveMS']) assert.ok(report[key] >= 0, key)
})

test('without REPOGO_MODULE_TIMING nothing is logged', async (t) => {
  const lines = []
  t.mock.method(console, 'log', (line) => lines.push(String(line)))
  const runtime = createRuntime({ ...files(tree) })
  assert.equal(runtime.require('/main.mjs').result, 42)
  await new Promise((resolve) => setTimeout(resolve, 1100))
  assert.equal(lines.filter((line) => line.startsWith('module-timing ')).length, 0)
})
