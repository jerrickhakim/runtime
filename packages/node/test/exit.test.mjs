// How a process ends, as Node's does: 'beforeExit' when it runs out of work, then 'exit' once with the code, and
// process.exitCode as it is after. Node's own tests check common.mustCall in an 'exit' listener.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createProcess, FINISH, ProcessExit } from '../src/process.js'
import { endWhenIdle } from '../src/runtime.js'

const quiet = () => createProcess({ stdout: () => {}, stderr: () => {} })
const idleNow = (busy = () => false) => ({ idle: async () => {}, busy })

test("process.exit emits 'exit' with its code, and a listener's exitCode wins", () => {
  const process = quiet()
  const seen = []
  process.on('exit', (code) => {
    seen.push(code)
    process.exitCode = 5
  })
  assert.throws(() => process.exit(2), (error) => error instanceof ProcessExit && error.code === 5)
  assert.deepEqual(seen, [2])
})

test("process.exit without a code takes process.exitCode, a string of a number too", () => {
  const process = quiet()
  process.exitCode = '3'
  assert.throws(() => process.exit(), (error) => error.code === 3)
})

test("'exit' goes out once, even when a listener calls process.exit", () => {
  const process = quiet()
  let calls = 0
  process.on('exit', () => {
    calls++
    process.exit(4)
  })
  assert.throws(() => process.exit(0), (error) => error.code === 4)
  assert.equal(calls, 1)
})

test("a listener that throws ends the process with 1, as common.mustCall's check does", () => {
  const written = []
  const process = createProcess({ stdout: () => {}, stderr: (text) => written.push(text) })
  process.on('exit', () => {
    throw new Error('mustCall: expected 1 call, got 0')
  })
  assert.equal(process[FINISH](), 1)
  assert.match(written.join(''), /expected 1 call/)
})

test("a process that runs out of work emits 'beforeExit', then 'exit', and ends with process.exitCode", async () => {
  const process = quiet()
  const events = []
  process.on('beforeExit', (code) => events.push(['beforeExit', code]))
  process.on('exit', (code) => events.push(['exit', code]))
  process.exitCode = 7
  assert.equal(await endWhenIdle(process, idleNow()), 7)
  assert.deepEqual(events, [['beforeExit', 7], ['exit', 7]])
})

test("work a 'beforeExit' listener starts runs, then 'beforeExit' again", async () => {
  const process = quiet()
  let pending = 1
  let emitted = 0
  process.on('beforeExit', () => {
    emitted++
    if (pending) pending--
  })
  // Busy once after the first 'beforeExit' (its listener started something), idle after.
  let looks = 0
  assert.equal(await endWhenIdle(process, idleNow(() => looks++ === 0)), 0)
  assert.equal(emitted, 2)
})
