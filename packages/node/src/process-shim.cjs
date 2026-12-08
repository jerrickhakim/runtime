// What bundled packages (readable-stream) get for `require('process')`: Node's nextTick timing, a microtask,
// rather than the browser package's later timer. Module code itself sees the runtime's process (process.js), whose
// nextTick is this one, so the two share one queue.

// Node's tick queue: one promise job runs every tick queued until the queue is empty, ticks queued meanwhile
// included, before the promise jobs queued after it (Node's order). A queueMicrotask per tick was a Blink call
// each time: 100 ticks took ~22 µs in Chromium against ~1.5 µs this way, and 5 against 3 in WebKit. A tick that
// throws is reported as an uncaught error, as its own microtask's was, and the rest still run.
const ticks = []
let head = 0
let scheduled = false
const resolved = Promise.resolve()
const report = (error) => (typeof reportError === 'function' ? reportError(error) : queueMicrotask(() => { throw error }))
function runTicks() {
  while (head < ticks.length) {
    const tick = ticks[head]
    ticks[head++] = undefined
    try {
      if (tick.args === undefined) tick.callback()
      else tick.callback(...tick.args)
    } catch (error) {
      report(error)
    }
  }
  ticks.length = 0
  head = 0
  scheduled = false
}
function nextTick(callback, ...args) {
  ticks.push({ callback, args: args.length ? args : undefined })
  if (!scheduled) {
    scheduled = true
    resolved.then(runTicks)
  }
}

module.exports = {
  nextTick,
  env: {},
  argv: [],
  version: 'v22.19.0',
  versions: { node: '22.19.0' },
  platform: 'darwin',
  browser: false,
  emitWarning(warning) {
    console.warn(String(warning?.message ?? warning))
  },
  cwd: () => '/',
}
