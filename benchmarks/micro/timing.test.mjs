import { test } from 'node:test'
import assert from 'node:assert/strict'
import { timeOps, summarize } from './timing.js'
import { compare } from './compare.mjs'

test('median handles even samples without mutating acquisition order', () => {
  const samples = [9, 1, 5, 3]
  assert.deepEqual(summarize(samples), { median: 4, min: 1, max: 9 })
  assert.deepEqual(samples, [9, 1, 5, 3])
})
test('records sync, awaited async, failures, and failed correctness checks independently', async () => {
  let finished = 0
  const results = await timeOps([
    { name: 'sync', n: 16, run: (i) => i },
    { name: 'async', n: 16, run: async () => { await Promise.resolve(); finished++; return 7 }, verify: (v) => v === 7 },
    { name: 'throws', n: 16, run: () => { throw new Error('intentional') } },
    { name: 'incorrect', n: 16, run: () => 0, verify: (v) => v === 1 },
  ], { loops: 2, sampleMS: 1, warmupTargetMS: 1 })
  assert.equal(results.sync.samplesUS.length, 2)
  assert.equal(results.async.status, 'ok')
  assert.ok(finished >= results.async.iterations * 2)
  assert.match(results.throws.error, /intentional/)
  assert.match(results.incorrect.error, /Correctness preflight/)
})
test('rejects invalid settings and unmatched filters', async () => {
  await assert.rejects(timeOps([], { loops: 0 }), /loops/)
  await assert.rejects(timeOps([], { sampleMS: NaN }), /sampleMS/)
  await assert.rejects(timeOps([], { filter: 'absent' }), /No operations/)
})
test('comparison preserves regressions, errors, and compatibility checks', () => {
  const base = { schema: 1, suite: 'runtime-apis', harnessSHA256: 'a', host: {}, options: { loops: 2, sampleMS: 1 },
    engines: { webkit: { version: '1', results: { fast: { status: 'ok', medianUS: 2, minUS: 1, maxUS: 3 }, missing: { status: 'error' } } } } }
  const change = structuredClone(base)
  change.engines.webkit.results.fast = { status: 'ok', medianUS: 4, minUS: 3.5, maxUS: 5 }
  const rows = compare(base, change)
  assert.equal(rows[0].deltaPercent, 100)
  assert.equal(rows[0].savedUSPerCall, -2)
  assert.equal(rows[1].status, 'error or missing case')
  change.engines.webkit.version = '2'
  assert.throws(() => compare(base, change), /version/)
  change.harnessSHA256 = 'b'
  assert.throws(() => compare(base, change), /Harness/)
})
