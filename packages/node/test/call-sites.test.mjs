// util.getCallSites as Node 22.9 has it: frames from its caller up, with Node's fields. Node's test/common reads it.
import assert from 'node:assert/strict'
import test from 'node:test'
import { getCallSites } from '../src/stack.js'

test("getCallSites starts at its caller, with Node's fields", () => {
  function caller() {
    return getCallSites()
  }
  const [first] = caller()
  assert.equal(Object.getPrototypeOf(first), null)
  assert.equal(first.functionName, 'caller')
  assert.match(first.scriptName, /call-sites\.test\.mjs$/)
  assert.ok(first.lineNumber > 0)
  assert.equal(first.column, first.columnNumber)
  assert.deepEqual(Object.keys(first), ['functionName', 'scriptId', 'scriptName', 'lineNumber', 'columnNumber', 'column'])
})

test('getCallSites takes a frame count, or options in its place, and checks the count', () => {
  assert.equal(getCallSites(1).length, 1)
  assert.ok(getCallSites({ sourceMap: false }).length > 1)
  assert.throws(() => getCallSites(0), { code: 'ERR_OUT_OF_RANGE' })
  assert.throws(() => getCallSites('2'), { code: 'ERR_INVALID_ARG_TYPE' })
})
