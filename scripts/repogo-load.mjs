// How long a Node site took to load in RepoGo on the phone, from the app's dev logs (RemoteLogger → RepoGo's log server,
// localhost:3939, category `node`): when the project opened, the runtime's page, Next's startup, the first page and
// what it cost. Reads only; needs a Debug build of RepoGo and RepoGo's log server running (`bun run log-server` there).
//   node scripts/repogo-load.mjs                 the latest load of any site
//   node scripts/repogo-load.mjs large-next-app       the latest load of that project (its folder's name)
//   node scripts/repogo-load.mjs --port 5179     the latest load on that port
//   add --json for the numbers as JSON
const server = process.env.REPOGO_LOG_SERVER ?? 'http://localhost:3939'
const args = process.argv.slice(2)
const json = args.includes('--json')
const portArg = args.includes('--port') ? Number(args[args.indexOf('--port') + 1]) : null
const project = args.find((arg, index) => !arg.startsWith('--') && args[index - 1] !== '--port') ?? null

async function query(sql) {
  let response
  try {
    response = await fetch(`${server}/query`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql }) })
  } catch {
    throw new Error(`RepoGo's log server isn't answering at ${server}; start it with \`bun run log-server\` in RepoGo`)
  }
  if (!response.ok) throw new Error(`${server}/query answered ${response.status}: ${await response.text()}`)
  return response.json()
}
const quote = (text) => `'${String(text).replaceAll("'", "''")}'`
// The logs' timestamps are text like 2026-10-05T04:48:43Z, so a moment `offset` from one is written the same way.
const shifted = (timestamp, offset) => `strftime('%Y-%m-%dT%H:%M:%SZ', ${quote(timestamp)}, ${quote(offset)})`
const lifecycle = (message) => JSON.parse(message.slice(message.indexOf('{')))
const seconds = (text) => Number(/([\d.e-]+) seconds/.exec(text)?.[1])

// The load: the latest "Starting <command> for port <port>" line, for the project or port asked about. A project is
// found by the line the app logs with its environment (`<folder>: environment.json service …`).
let near = null
if (project) {
  const [named] = await query(`SELECT timestamp FROM logs WHERE source = 'app' AND category = 'node' AND message LIKE ${quote(`${project}: environment.json%`)} ORDER BY id DESC LIMIT 1`)
  if (!named) throw new Error(`No load of "${project}" in the logs (looked for "${project}: environment.json …")`)
  near = named.timestamp
}
const [start] = await query(`SELECT id, timestamp, message FROM logs WHERE source = 'app' AND category = 'node'
  AND message LIKE 'Starting % for port %' AND message NOT LIKE '%early%'
  ${portArg ? `AND (message LIKE ${quote(`% for port ${portArg}`)} OR message LIKE ${quote(`% for port ${portArg};%`)})` : ''}
  ${near ? `AND timestamp <= ${shifted(near, '+2 seconds')}` : ''} ORDER BY id DESC LIMIT 1`)
if (!start) throw new Error('No Node site load in the logs')
const port = Number(/for port (\d+)/.exec(start.message)[1])

// Everything the runtime logged in the three minutes after; the worker's own lines carry its run id, not the port.
const rows = await query(`SELECT id, timestamp, level, message FROM logs WHERE source = 'app' AND category = 'node'
  AND id >= ${start.id - 20} AND timestamp <= ${shifted(start.timestamp, '+180 seconds')} ORDER BY id`)
const opened = rows.find((row) => row.message.startsWith(`Starting Next.js on port ${port} early`)) ?? start
const ofPort = (prefix) => rows.find((row) => row.id >= start.id && row.message.startsWith(prefix) && row.message.includes(`port ${port}`))
const runRow = rows.find((row) => row.id >= start.id && row.message.includes('"run":"'))
const run = runRow ? /"run":"([^"]+)"/.exec(runRow.message)[1] : null
const ofRun = rows.filter((row) => run && row.message.includes(`"run":"${run}"`))
const phase = (name) => ofRun.find((row) => row.message.includes(`"phase":"${name}"`))
const prepared = phase('next-prepared')
const firstGet = rows.find((row) => row.id >= start.id && /log:\s+GET \S+ \d+ in /.test(row.message))
// The first page's response: the slowest of the run's responses logged with it.
const responses = ofRun.filter((row) => row.message.includes('"phase":"response"')).map((row) => ({ row, data: lifecycle(row.message) }))
const firstPage = firstGet ? responses.filter(({ row }) => row.timestamp === firstGet.timestamp).sort((a, b) => b.data.handlerMS - a.data.handlerMS)[0] : null
// SWC's pool as the first page finished: its last summary logged before the page's GET line.
const pool = firstGet ? rows.filter((row) => row.id >= start.id && row.id <= firstGet.id && row.message.includes('"phase":"swc-pool"')
  && row.message.includes('"when":"settled"')).at(-1) ?? null : null
const filesystem = firstPage ? ofRun.find((row) => row.id > firstPage.row.id && row.message.includes('"phase":"request-filesystem"')) : null
const loopback = filesystem ? Object.entries(lifecycle(filesystem.message).operations).filter(([name]) => name.startsWith('loopback:') && name !== 'loopback:sources') : []
const errors = rows.filter((row) => row.id >= start.id && row.level === 'error')

const project_ = rows.find((row) => row.id >= start.id - 20 && / environment\.json service /.test(row.message))?.message.split(':')[0] ?? null
const result = {
  project: project ?? project_, port, run, openedAt: opened.timestamp,
  runtimePageS: seconds(ofPort('lifecycle host-page-loaded')?.message ?? ''),
  portListeningS: seconds(ofPort('lifecycle port-listening')?.message ?? ''),
  crossOriginIsolated: rows.find((row) => row.id >= start.id && row.message.startsWith('crossOriginIsolated:'))?.message.endsWith('true') ?? null,
  serverReadyS: prepared ? lifecycle(prepared.message).elapsedMS / 1000 : null,
  nextStartupS: prepared ? lifecycle(prepared.message).stageMS / 1000 : null,
  firstPage: firstGet ? /GET (\S+) (\d+) in ([\d.]+m?s)/.exec(firstGet.message).slice(1).join(' ') : null,
  firstPageDoneS: firstPage ? firstPage.data.elapsedMS / 1000 : null,
  swc: pool ? (({ calls, workerMS, roundTripMS, parallelism }) => ({ calls, workerMS, roundTripMS, parallelism }))(lifecycle(pool.message)) : null,
  swiftRoundTrips: loopback.length ? { calls: loopback.reduce((sum, [, one]) => sum + one.calls, 0), ms: loopback.reduce((sum, [, one]) => sum + one.summedMS, 0),
    failedStats: lifecycle(filesystem.message).operations['loopback:stat']?.failures ?? 0 } : null,
  errors: errors.map((row) => row.message.slice(0, 200)),
}
if (json) {
  console.log(JSON.stringify(result, null, 2))
} else {
  const s = (value) => (value == null || Number.isNaN(value) ? '–' : `${Number(value).toFixed(2)} s`)
  console.log(`${result.project ?? 'site'} on port ${port}, opened ${result.openedAt} (run ${run ?? '?'})`)
  console.table({
    'runtime page loaded': s(result.runtimePageS),
    'server ready (from runtime start)': s(result.serverReadyS),
    '  of which Next preparing': s(result.nextStartupS),
    'first page': result.firstPage ?? '–',
    'first page done (from runtime start)': s(result.firstPageDoneS),
    'SWC transforms': result.swc ? `${result.swc.calls} (work ${result.swc.workerMS} ms, round trips ${result.swc.roundTripMS} ms summed, parallelism ${result.swc.parallelism})` : '–',
    'round trips to Swift': result.swiftRoundTrips ? `${result.swiftRoundTrips.calls} (${result.swiftRoundTrips.ms} ms), ${result.swiftRoundTrips.failedStats} failed stats` : '–',
    'cross-origin isolated': String(result.crossOriginIsolated),
    errors: result.errors.length ? result.errors.join(' | ') : 'none',
  })
}
