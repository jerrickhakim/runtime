import './browser-process.js'

// setImmediate as Node runs it: a task after the current one, without the 4 ms clamp WebKit puts on nested
// zero-delay timers (React's server renderer schedules its work this way). Falls back to setTimeout where
// there's no MessageChannel.
const immediates = new Map() // id → task
let nextImmediate = 1
const immediateChannel = typeof MessageChannel === 'function' ? new MessageChannel() : null
if (immediateChannel) {
  immediateChannel.port1.onmessage = ({ data: id }) => {
    const task = immediates.get(id)
    immediates.delete(id)
    task?.()
  }
  // Under Node (the parity runs), the channel mustn't keep the process alive.
  immediateChannel.port1.unref?.()
  immediateChannel.port2.unref?.()
}

// Marks setImmediate's handles, so clearNodeTimeout tells them from a timer id, which is an object too under Node.
const IMMEDIATE = Symbol('immediate')

export function setImmediate(callback, ...args) {
  if (!immediateChannel) return setTimeout(callback, 0, ...args)
  const id = nextImmediate++
  immediates.set(id, () => callback(...args))
  immediateChannel.port2.postMessage(id)
  return { id, ref() { return this }, unref() { return this }, hasRef: () => true, [Symbol.toPrimitive]: () => id,
    [Symbol.dispose]() { clearImmediate(this) }, [IMMEDIATE]: true }
}

export function clearImmediate(handle) {
  if (!immediateChannel) return clearTimeout(handle)
  immediates.delete(handle?.id ?? handle)
}

// Node's Timeout: a handle code can unref() or refresh(), and turn into a number. `_idleStart` is there for Next's
// atomic timer groups (Cache Components), which copy it between timers to run them together; zero-delay timers here
// already do, in order on the setImmediate queue, so the value only has to be a number.
class Timeout {
  constructor(start) {
    this.start = start
    this.id = start()
    this._idleStart = Math.floor(performance.now())
  }
  ref() {
    return this
  }
  unref() {
    return this
  }
  hasRef() {
    return true
  }
  refresh() {
    this.clear?.()
    this.id = this.start()
    this._idleStart = Math.floor(performance.now())
    return this
  }
  [Symbol.toPrimitive]() {
    return typeof this.id === 'object' ? this.id.id : this.id
  }
  [Symbol.dispose]() {
    this.clear?.()
  }
}

// setTimeout and setInterval as module code sees them: Timeout handles, and delays of 1 ms or less on the
// setImmediate queue. Node waits 1 ms for those; WebKit clamps nested ones to 4 ms, which lets setImmediate
// work overtake them (React's server renderers schedule with both, and the page they write depends on it).
export function setNodeTimeout(callback, delay, ...args) {
  const handle = new Timeout(() => (immediateChannel && !(delay > 1) ? setImmediate(callback, ...args) : setTimeout(callback, delay, ...args)))
  handle.clear = () => clearNodeTimeout(handle)
  return handle
}

export function clearNodeTimeout(handle) {
  const id = handle instanceof Timeout ? handle.id : handle
  if (id?.[IMMEDIATE]) clearImmediate(id)
  else clearTimeout(id)
}

export function setNodeInterval(callback, delay, ...args) {
  const handle = new Timeout(() => setInterval(callback, delay, ...args))
  handle.clear = () => clearInterval(handle.id)
  return handle
}

export function clearNodeInterval(handle) {
  clearInterval(handle instanceof Timeout ? handle.id : handle)
}

// The timers as module code sees them, before a process's liveness counts them (runtime.js).
export const NODE_TIMERS = { setTimeout: setNodeTimeout, clearTimeout: clearNodeTimeout, setInterval: setNodeInterval, clearInterval: clearNodeInterval }

// timers/promises: setTimeout and setImmediate resolve with `value`, setInterval is an async iterator of it, and
// scheduler.wait and scheduler.yield. An aborted `signal` rejects with Node's AbortError; `ref: false` lets the
// process end while one waits. `timers` are the process's own (runtime.js liveness counts them).
export function createTimersPromises({ setTimeout: setNodeTimeout, clearTimeout: clearNodeTimeout, setInterval: setNodeInterval,
  clearInterval: clearNodeInterval } = NODE_TIMERS) {
  const aborted = (signal) => Object.assign(new Error('The operation was aborted'),
    { name: 'AbortError', code: 'ABORT_ERR', cause: signal?.reason })
  const later = (start, clear, value, { signal, ref = true } = {}) => new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(aborted(signal))
    const abort = () => {
      clear(handle)
      reject(aborted(signal))
    }
    const handle = start(() => {
      signal?.removeEventListener('abort', abort)
      resolve(value)
    })
    if (!ref) handle.unref?.()
    signal?.addEventListener('abort', abort, { once: true })
  })
  const promises = {
    setTimeout: (delay, value, options) => later((done) => setNodeTimeout(done, delay), clearNodeTimeout, value, options),
    setImmediate: (value, options) => later((done) => setImmediate(done), clearImmediate, value, options),
    async *setInterval(delay, value, { signal, ref = true } = {}) {
      if (signal?.aborted) throw aborted(signal)
      let ticks = 0
      let wake = null
      const handle = setNodeInterval(() => {
        ticks++
        wake?.()
      }, delay)
      if (!ref) handle.unref()
      const abort = () => wake?.()
      signal?.addEventListener('abort', abort, { once: true })
      try {
        while (true) {
          if (!ticks) await new Promise((resolve) => (wake = resolve))
          wake = null
          if (signal?.aborted) throw aborted(signal)
          for (; ticks > 0; ticks--) yield value
        }
      } finally {
        clearNodeInterval(handle)
        signal?.removeEventListener('abort', abort)
      }
    },
  }
  promises.scheduler = { wait: (delay, options) => promises.setTimeout(delay, undefined, options), yield: () => promises.setImmediate() }
  return promises
}
