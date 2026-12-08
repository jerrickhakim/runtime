// node summarize.mjs <report.json>: per engine, the median across rounds of each round's median (µs), the spread
// (min–max of the round medians), the ratios the finding's criteria use, cold init, CPU and memory.
import { readFileSync } from 'node:fs'
const report = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const V = ['memory-js', 'memory-js-growth', 'js-growth', 'wasm-direct', 'wasm-service']
const median = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }
const f = (x) => (x >= 100 ? x.toFixed(0) : x >= 10 ? x.toFixed(1) : x.toFixed(2))
console.log(`commit ${report.commit.slice(0, 7)}${report.workingTree ? '+wt' : ''}; wasm ${report.artifacts['store.wasm'].slice(0, 12)}; memory-base ${report.artifacts['memory-base.js'].slice(0, 12)}; memory-growth ${report.artifacts['memory-growth.js'].slice(0, 12)}`)
for (const [engine, r] of Object.entries(report.engines)) {
  console.log(`\n## ${engine} ${r.version}: ${r.rounds.length} rounds${r.skipped ? ' — ' + r.skipped : ''}`)
  const ops = Object.keys(r.rounds[0]?.timing['memory-js'] ?? {})
  console.log(`| workload | ${V.join(' | ')} | 1→2 | 2b→3 | 3→4 |`)
  console.log(`|---|${V.map(() => '---:').join('|')}|---:|---:|---:|`)
  for (const op of ops) {
    const m = {}, cells = V.map((v) => {
      const xs = r.rounds.map((round) => round.timing[v][op].medianUS)
      m[v] = median(xs)
      return `${f(m[v])} (${f(Math.min(...xs))}–${f(Math.max(...xs))})`
    })
    const ratio = (a, b) => (m[a] / m[b]).toFixed(2) + '×'
    console.log(`| ${op} | ${cells.join(' | ')} | ${ratio('memory-js', 'memory-js-growth')} | ${ratio('js-growth', 'wasm-direct')} | ${ratio('wasm-direct', 'wasm-service')} |`)
  }
  console.log('\nratios: >1× means the second is faster. Cold (ms, median of rounds; init = load/compile/instantiate/spawn, first = first 4 KiB write+read):')
  for (const v of V) {
    const c = r.cold.filter((x) => x.variant === v)
    console.log(`  ${v}: init ${f(median(c.map((x) => x.initMS)))} (${f(Math.min(...c.map((x) => x.initMS)))}–${f(Math.max(...c.map((x) => x.initMS)))}), first ${f(median(c.map((x) => x.firstWriteReadMS)))}`)
  }
  console.log(`CPU (OS, process tree; harness alone per reading: ${r.rounds.flatMap((x) => x.cpuHarnessOnlyMS ?? []).join(', ')} ms). cpuMS/wallMS, median of rounds:`)
  for (const op of ops) console.log(`  ${op}: ` + V.map((v) => {
    const xs = r.rounds.map((round) => round.cpu[v][op])
    return `${v} ${median(xs.map((x) => x.cpuMS / x.wallMS)).toFixed(2)} (cpu ${f(median(xs.map((x) => x.cpuMS)))} / wall ${f(median(xs.map((x) => x.wallMS)))} ms, CPU µs/op ${f(median(xs.map((x) => x.cpuMS * 1000 / x.iterations)))})`
  }).join('; '))
  console.log('Memory, 8 × 1 MiB from 4 KiB appends, retained (accounted by the store; RSS delta of the process tree, measured):')
  for (const v of V) {
    const xs = r.memory.filter((x) => x.variant === v)
    console.log(`  ${v}: ${JSON.stringify(xs[0]?.accounted)}; RSS delta MiB ${xs.map((x) => (x.rssDelta / 1048576).toFixed(1)).join(', ')}; UA memory: ${xs[0]?.measured.bytes ?? 'unavailable'}`)
  }
}
