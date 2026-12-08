// Aggregate only counts, bytes and elapsed time; never paths, sources, headers or environment values.
export function lifecycle(log = console.log, now = () => performance.now()) {
  const run = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const started = now()
  let previous = started
  const counters = {}
  const emit = (phase, values = {}) => log(`lifecycle ${JSON.stringify({ run, phase, elapsedMS: Math.round(now() - started), ...values })}`)
  function transport(base, layer) {
    const record = (op, start, response) => {
      const key = `${layer}:${op}`
      const row = counters[key] ??= { calls: 0, summedMS: 0, bytes: 0, failures: 0 }
      row.calls++
      row.summedMS += now() - start
      // An answer kept as its object (answers.js) has no bytes until asked; it isn't made to make them.
      row.bytes += response?.value !== undefined ? 0 : (response?.body?.byteLength ?? 0)
      if (!response || response.status !== 200) row.failures++
    }
    return { ...base,
      ...(base.batch && { batch(requests) {
        const start = now()
        let responses
        try {
          responses = base.batch(requests)
          return responses
        } finally {
          const bytes = responses?.reduce((sum, one) => sum + one.body.byteLength, 0) ?? 0
          record('batch', start, responses ? { status: 200, body: { byteLength: bytes } } : null)
        }
      } }),
      send(op, path, ...args) {
        const start = now()
        let response
        try { return response = base.send(op, path, ...args) } finally { record(op, start, response) }
      },
      async sendAsync(op, path, ...args) {
        const start = now()
        let response
        try { return response = await base.sendAsync(op, path, ...args) } finally { record(op, start, response) }
      },
    }
  }
  return { emit, transport,
    checkpoint(phase) {
      const current = now()
      emit(phase, { stageMS: Math.round(current - previous) })
      previous = current
    },
    filesystem(phase) {
      emit(phase, { cumulative: true, operations: Object.fromEntries(Object.entries(counters).map(([key, row]) =>
        [key, { ...row, summedMS: Math.round(row.summedMS) }])) })
    },
  }
}
