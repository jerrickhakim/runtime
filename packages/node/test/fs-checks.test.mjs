// Node's argument checks on the runtime's fs (src/fs-checks.js): a bad argument throws Node's error before anything
// runs, in a callback form too, and the checked functions keep what they carry.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime } from '../src/runtime.js'
import { files } from '../src/files.js'

const fsOf = (tree = {}) => createRuntime({ ...files(tree), cwd: '/', stdout: () => {}, stderr: () => {} }).require('fs')

test('a bad argument throws Node\'s error, and a callback form throws it too', () => {
  const fs = fsOf()
  assert.throws(() => fs.readFileSync(42), { code: 'ERR_INVALID_ARG_TYPE' })
  assert.throws(() => fs.readFile(42, () => {}), { code: 'ERR_INVALID_ARG_TYPE' })
  assert.throws(() => fs.stat('/a', 'not a callback'), { code: 'ERR_INVALID_ARG_TYPE' })
  assert.throws(() => fs.openSync('/a', 'bogus'), { code: 'ERR_INVALID_ARG_VALUE' })
  assert.throws(() => fs.chownSync('/a', 'x', 1), { code: 'ERR_INVALID_ARG_TYPE' })
  assert.throws(() => fs.closeSync(-1), { code: 'ERR_OUT_OF_RANGE' })
  assert.throws(() => fs.readFileSync('/a\u0000b'), { code: 'ERR_INVALID_ARG_VALUE' })
})

test('what the call finds still goes to the callback', async () => {
  const fs = fsOf()
  const error = await new Promise((resolve) => fs.readFile('/missing', (error) => resolve(error)))
  assert.equal(error.code, 'ENOENT')
})

test('checked functions keep what they carry, and good calls work', () => {
  const fs = fsOf({ 'a.txt': 'hi' })
  assert.equal(typeof fs.realpathSync.native, 'function')
  assert.equal(typeof fs.realpath.native, 'function')
  assert.equal(fs.realpathSync.native('/a.txt'), '/a.txt')
  assert.equal(fs.readFileSync('/a.txt', 'utf8'), 'hi')
  assert.equal(fs.readFileSync.name, 'readFileSync')
})
