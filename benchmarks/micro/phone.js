// apis.html on the iPhone, in Runtime Lab (apis.mjs --phone): runs the suite as the page loads and logs each case
// as a console line, which Lab keeps in its report (cut at 8000 characters, so one line per case). Lab waits at most
// 30 s per check, so the page adds a marker every 20 s (#m1, #m2 …) and, when done, the rest of them and #done.
const query = new URLSearchParams(location.search)
const options = JSON.parse(query.get('options') ?? '{}')
const markers = Number(query.get('markers') ?? 0)
const run = Math.random().toString(36).slice(2, 10)
let marked = 0
const mark = (id) => { const element = document.createElement('i'); element.id = id; document.body.append(element) }
const timer = setInterval(() => { if (marked < markers) mark(`m${++marked}`) }, 20000)
while (!window.runAPIs) await new Promise((resolve) => setTimeout(resolve, 10))
const started = performance.now()
const { results, userAgent, crossOriginIsolated } = await window.runAPIs(options)
for (const [op, result] of Object.entries(results)) console.log('runtime-apis ' + JSON.stringify({ run, op, result }))
console.log('runtime-apis-done ' + JSON.stringify({ run, userAgent, crossOriginIsolated, seconds: (performance.now() - started) / 1000 }))
clearInterval(timer)
while (marked < markers) mark(`m${++marked}`)
mark('done')
