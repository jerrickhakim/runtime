// The trace's CPU samples, per thread: busy time, and per function (name, file, line) its self and total time, for
// the thread that ran the most (the runtime's worker).
export function summarize(trace) {
  const events = trace.traceEvents ?? trace
  const threadNames = new Map(events.filter((event) => event.name === 'thread_name').map((event) => [`${event.pid}:${event.tid}`, event.args.name]))
  const profiles = new Map() // profile id → { thread, nodes: id → node, samples: [], deltas: [] }
  for (const event of events) {
    if (event.name === 'Profile') profiles.set(`${event.pid}:${event.id}`, { thread: `${event.pid}:${event.tid}`, nodes: new Map(), samples: [], deltas: [] })
    if (event.name !== 'ProfileChunk') continue
    const profile = profiles.get(`${event.pid}:${event.id}`)
    if (!profile) continue
    const data = event.args.data
    for (const node of data.cpuProfile?.nodes ?? []) profile.nodes.set(node.id, node)
    profile.samples.push(...(data.cpuProfile?.samples ?? []))
    profile.deltas.push(...(data.timeDeltas ?? []))
  }
  const threads = []
  let busiest = null
  for (const profile of profiles.values()) {
    let busy = 0
    profile.samples.forEach((id, index) => {
      const name = profile.nodes.get(id)?.callFrame.functionName
      if (name !== '(idle)' && name !== '(program)') busy += profile.deltas[index] ?? 0
    })
    profile.busyMS = busy / 1000
    threads.push({ thread: threadNames.get(profile.thread) ?? profile.thread, samples: profile.samples.length, busyMS: Math.round(profile.busyMS) })
    if (!busiest || profile.busyMS > busiest.busyMS) busiest = profile
  }
  const label = (node) => {
    const frame = node.callFrame
    const file = frame.url ? frame.url.replace(/^.*\/__repogo\/node\/runtime\//, 'runtime/').replace(/^.*\/node_modules\//, 'nm/') : ''
    return `${frame.functionName || '(anonymous)'} ${file}:${frame.lineNumber + 1}`
  }
  const self = new Map()
  const total = new Map()
  busiest.samples.forEach((id, index) => {
    const ms = (busiest.deltas[index] ?? 0) / 1000
    const node = busiest.nodes.get(id)
    if (!node) return
    self.set(label(node), (self.get(label(node)) ?? 0) + ms)
    const seen = new Set()
    for (let at = node; at; at = busiest.nodes.get(at.parent)) {
      const name = label(at)
      if (seen.has(name)) continue
      seen.add(name)
      total.set(name, (total.get(name) ?? 0) + ms)
    }
  })
  const rows = (map, filter = () => true) => [...map].filter(([name]) => filter(name)).sort((a, b) => b[1] - a[1])
    .map(([fn, ms]) => ({ fn: fn.slice(0, 110), ms: Math.round(ms) }))
  return { threads, self: rows(self), total: rows(total, (name) => name.includes('runtime/')) }
}
