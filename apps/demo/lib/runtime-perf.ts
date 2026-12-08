// A summary of the runtime's `lifecycle` logs (a session's `log` event) for the Next.js example: where startup and
// the first page spent their time. `take(line)` keeps a log line; `report()` answers the summary and prints it as a
// table in the console. In Chrome, open DevTools on the example page: the table is printed once the first page
// loads, and `repogoPerf()` prints it again with later requests. The logs carry counts, bytes and times only,
// never paths or contents.
type Row = { calls: number; summedMS: number; bytes: number; failures: number }
type Response = { request: number; bytes?: number; handlerMS?: number; encodeMS?: number; roundTripMS?: number }
type Pool = { calls: number; parallelism: number }

export function createPerf() {
  const stages: Record<string, number> = {}
  const responses: Response[] = []
  let filesystem: Record<string, Row> = {}
  let swc: Pool | null = null
  let ready: { workerMS: number } | null = null
  let firstPageMS: number | null = null

  function take(line: string) {
    const text = line.replace(/^(log|info|warn|error): /, '')
    if (!text.startsWith('lifecycle ')) return false
    let event
    try {
      event = JSON.parse(text.slice('lifecycle '.length))
    } catch {
      return true
    }
    if ('stageMS' in event) stages[event.phase] = event.stageMS
    if (event.operations) filesystem = event.operations
    if (event.phase === 'swc-pool') swc = event
    if (event.phase === 'host-worker-ready') ready = event
    if (event.phase === 'response') responses[event.request] = { ...responses[event.request], ...event }
    if (event.phase === 'host-worker-response') responses[event.request] = { ...responses[event.request], roundTripMS: event.roundTripMS }
    return true
  }

  function sum(prefix: string, field: keyof Row) {
    return Object.entries(filesystem).filter(([key]) => key.startsWith(prefix)).reduce((total, [, row]) => total + row[field], 0)
  }

  function report() {
    const answered = responses.filter(Boolean)
    const rows = {
      'Next ready (worker)': ms(ready?.workerMS),
      '  load SWC and the pool': ms(stages['compiler-setup']),
      '  require("next")': ms(stages['next-module-loaded']),
      '  next.prepare()': ms(stages['next-prepared']),
      'First page (start of compile to load)': ms(firstPageMS),
      'NodeFS requests (blocking, network)': `${ms(sum('loopback:', 'summedMS'))} · ${sum('loopback:', 'calls')} calls · ${mb(sum('loopback:', 'bytes'))}`,
      'fs calls in the worker': `${ms(sum('filesystem:', 'summedMS'))} summed · ${sum('filesystem:', 'calls')} calls`,
      'Responses': `${answered.length} · ${mb(answered.reduce((total, one) => total + (one.bytes ?? 0), 0))}`,
      '  handler time': ms(answered.reduce((total, one) => total + (one.handlerMS ?? 0), 0)),
      '  encoding for transfer': ms(answered.reduce((total, one) => total + (one.encodeMS ?? 0), 0)),
      '  slowest round trip': ms(Math.max(0, ...answered.map((one) => one.roundTripMS ?? 0))),
      'SWC pool': swc ? `${swc.calls} transforms · parallelism ${swc.parallelism}` : '—',
      'Cross-origin isolated (SharedArrayBuffer)': String(globalThis.crossOriginIsolated === true),
    }
    console.groupCollapsed('RepoGo runtime performance')
    console.table(Object.fromEntries(Object.entries(rows).map(([name, value]) => [name, { value }])))
    console.groupEnd()
    return { stages, filesystem, swc, ready, firstPageMS, responses: answered, crossOriginIsolated: globalThis.crossOriginIsolated === true }
  }

  return {
    take,
    report,
    firstPage(msSpent: number) {
      firstPageMS = msSpent
    },
  }
}

function ms(value: number | null | undefined) {
  return value == null ? '—' : `${(value / 1000).toFixed(2)} s`
}

function mb(bytes: number) {
  return `${(bytes / 1e6).toFixed(1)} MB`
}
