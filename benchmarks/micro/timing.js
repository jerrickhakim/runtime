// Same harness in Node and both browsers. Keep samples in acquisition order.
export function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
  return { median, min: sorted[0], max: sorted.at(-1) }
}

export async function timeOps(ops, { loops = 7, sampleMS = 20, warmupTargetMS = 100, filter = '', onProgress = () => {} } = {}) {
  if (!Number.isInteger(loops) || loops < 2 || loops > 100) throw new Error('loops must be an integer from 2 to 100')
  if (!Number.isFinite(sampleMS) || sampleMS < 1 || sampleMS > 1000) throw new Error('sampleMS must be from 1 to 1000')
  if (!Number.isFinite(warmupTargetMS) || warmupTargetMS < 1 || warmupTargetMS > 10000) throw new Error('warmupTargetMS must be from 1 to 10000')
  const selected = ops.filter((op) => op.name.toLowerCase().includes(filter.toLowerCase()))
  if (!selected.length) throw new Error(`No operations match ${JSON.stringify(filter)}`)
  const results = {}
  for (const op of selected) {
    onProgress(op.name)
    try {
      const probe = await op.run(0)
      if (op.verify && !op.verify(probe)) throw new Error('Correctness preflight failed')
      // Deliberately retain the last return value. Harness cost is included, never subtracted.
      const once = async (count) => {
        let last
        const start = performance.now()
        for (let i = 0; i < count; i++) {
          last = op.run(i)
          if (last && typeof last.then === 'function') last = await last
        }
        const ms = performance.now() - start
        globalThis.__microSink = last
        return ms
      }
      let iterations = Math.min(op.n, 16)
      let warmupMS = 0
      for (let attempt = 0; attempt < 10; attempt++) {
        const elapsed = await once(iterations)
        warmupMS += elapsed
        if (elapsed >= sampleMS || iterations >= 1000000) break
        iterations = Math.min(1000000, Math.ceil(iterations * Math.min(10, sampleMS / Math.max(elapsed, 0.001))))
      }
      while (warmupMS < warmupTargetMS) warmupMS += await once(iterations)
      const samplesUS = []
      for (let loop = 0; loop < loops; loop++) samplesUS.push(await once(iterations) * 1000 / iterations)
      const { median, min, max } = summarize(samplesUS)
      results[op.name] = { status: 'ok', iterations, warmupMS, samplesUS, medianUS: median,
        minUS: min, maxUS: max, spreadPercent: median ? (max - min) / median * 100 : null,
        checked: Boolean(op.verify) }
    } catch (error) {
      results[op.name] = { status: 'error', error: String(error.stack ?? error) }
    }
  }
  return results
}
