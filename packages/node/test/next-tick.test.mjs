// process.nextTick's queue (process-shim.cjs): Node's order, and a tick that throws doesn't stop the rest.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import shim from '../src/process-shim.cjs'

test('ticks run in order with their arguments, those queued by a tick included, before later promise jobs', async () => {
  const order = []
  Promise.resolve().then(() => order.push('promise before'))
  shim.nextTick((a, b) => {
    order.push(`tick ${a} ${b}`)
    Promise.resolve().then(() => order.push('promise from a tick'))
    shim.nextTick(() => order.push('tick from a tick'))
  }, 1, 2)
  shim.nextTick(() => order.push('tick 2'))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(order, ['promise before', 'tick 1 2', 'tick 2', 'tick from a tick', 'promise from a tick'])
})

test('a tick that throws is reported, and the ticks after it still run', async () => {
  const reported = []
  globalThis.reportError = (error) => reported.push(error.message)
  try {
    const order = []
    shim.nextTick(() => { throw new Error('boom') })
    shim.nextTick(() => order.push('after'))
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.deepEqual(reported, ['boom'])
    assert.deepEqual(order, ['after'])
    // The queue keeps working after a throw.
    await new Promise((resolve) => shim.nextTick(resolve))
  } finally {
    delete globalThis.reportError
  }
})
