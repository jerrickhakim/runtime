import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function compare(base, change) {
  for (const report of [base, change]) {
    if (report.schema !== 1 || report.suite !== 'runtime-apis') throw new Error('Expected runtime-apis schema 1 reports')
  }
  if (base.harnessSHA256 !== change.harnessSHA256) throw new Error('Harness changed: rerun both builds with the same harness')
  if (JSON.stringify(base.host) !== JSON.stringify(change.host)) throw new Error('Different machines/OS: rerun on the same host')
  if (base.options.sampleMS !== change.options.sampleMS || base.options.loops !== change.options.loops || base.options.warmupTargetMS !== change.options.warmupTargetMS) throw new Error('Sampling settings differ: rerun with the same settings')
  const rows = []
  for (const [name, before] of Object.entries(base.engines)) {
    const after = change.engines[name]
    if (!after) throw new Error(`Missing engine: ${name}`)
    if (before.version !== after.version) throw new Error(`Engine version differs for ${name}`)
    for (const op of new Set([...Object.keys(before.results ?? {}), ...Object.keys(after.results ?? {})])) {
      const a = before.results?.[op], b = after.results?.[op]
      if (a?.status !== 'ok' || b?.status !== 'ok') {
        rows.push({ engine: name, op, status: 'error or missing case' })
        continue
      }
      rows.push({ engine: name, op, baselineUS: a.medianUS, changeUS: b.medianUS,
        deltaPercent: a.medianUS > 0 ? (b.medianUS / a.medianUS - 1) * 100 : null,
        savedUSPerCall: a.medianUS - b.medianUS,
        status: b.minUS > a.maxUS ? 'slower; ranges separate' : b.maxUS < a.minUS ? 'faster; ranges separate' : 'ranges overlap',
      })
    }
    if (before.error || after.error) rows.push({ engine: name, op: '(engine)', status: 'engine failed' })
  }
  return rows.sort((a, b) => Math.abs(b.savedUSPerCall ?? 0) - Math.abs(a.savedUSPerCall ?? 0))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [base, change] = process.argv.slice(2)
  if (!base || !change) throw new Error('usage: bun run bench:apis:compare <baseline.json> <change.json>')
  const rows = compare(...[base, change].map((file) => JSON.parse(readFileSync(file, 'utf8'))))
  console.table(rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === 'number' ? +value.toFixed(3) : value]))))
  console.log('Positive delta = slower. Sample ranges are descriptive, not a significance test. Confirm with alternating A/B/A/B runs and real app profiles; multiply saved µs/call by observed calls to estimate impact.')
}
