// node:events: the `events` package (Node's own EventEmitter of an earlier version), with what Node has added since,
// made as Node makes it. Patched on the package's EventEmitter itself, so every module here that imports it gets the
// same one.
import EventEmitter from 'events/events.js'
import { invalidArgType, outOfRange } from './node-errors.js'
import { nodeRequire } from './node-registry.js'

EventEmitter.EventEmitter = EventEmitter

// A browser EventTarget's listener limit, which Node keeps on its own EventTargets (kMaxEventTargetListeners): the
// default for new emitters, but 0 (none) for an AbortSignal, as Node's AbortSignal has.
const targetLimits = new WeakMap()
const isEventTarget = (value) => typeof EventTarget === 'function' && value instanceof EventTarget

EventEmitter.setMaxListeners = function setMaxListeners(n = EventEmitter.defaultMaxListeners, ...targets) {
  checkLimit(n, 'n')
  if (targets.length === 0) {
    EventEmitter.defaultMaxListeners = n
    return
  }
  for (const target of targets) {
    if (isEventTarget(target)) targetLimits.set(target, n)
    else if (typeof target?.setMaxListeners === 'function') target.setMaxListeners(n)
    else throw invalidArgType('eventTargets', 'an instance of EventEmitter or EventTarget', target)
  }
}

EventEmitter.getMaxListeners = function getMaxListeners(emitterOrTarget) {
  if (typeof emitterOrTarget?.getMaxListeners === 'function') return emitterOrTarget.getMaxListeners()
  if (isEventTarget(emitterOrTarget)) {
    if (targetLimits.has(emitterOrTarget)) return targetLimits.get(emitterOrTarget)
    return typeof AbortSignal === 'function' && emitterOrTarget instanceof AbortSignal ? 0 : EventEmitter.defaultMaxListeners
  }
  throw invalidArgType('emitter', 'an instance of EventEmitter or EventTarget', emitterOrTarget)
}

// `listener` once runs when `signal` aborts (now, as a task, if it has); answers what removes it.
EventEmitter.addAbortListener = function addAbortListener(signal, listener) {
  if (signal === undefined) throw invalidArgType('signal', 'of type AbortSignal', signal)
  if (!(typeof AbortSignal === 'function' && signal instanceof AbortSignal)) throw invalidArgType('signal', 'an instance of AbortSignal', signal)
  if (typeof listener !== 'function') throw invalidArgType('listener', 'of type function', listener)
  if (signal.aborted) queueMicrotask(() => listener())
  else signal.addEventListener('abort', listener, { once: true })
  const remove = () => signal.removeEventListener('abort', listener)
  return { __proto__: null, [Symbol.dispose ?? Symbol.for('Symbol.dispose')]: remove }
}

// Node's own (lib/events.js): with a listener, how many of the listeners are it, a once() wrapper of it included.
EventEmitter.prototype.listenerCount = function listenerCount(type, listener) {
  const events = this._events
  if (events !== undefined) {
    const evlistener = events[type]
    if (typeof evlistener === 'function') {
      if (listener != null) return listener === evlistener || listener === evlistener.listener ? 1 : 0
      return 1
    } else if (evlistener !== undefined) {
      if (listener != null) {
        let matching = 0
        for (let i = 0, l = evlistener.length; i < l; i++) {
          if (evlistener[i] === listener || evlistener[i].listener === listener) matching++
        }
        return matching
      }
      return evlistener.length
    }
  }
  return 0
}

// A limit as Node checks it: a number from 0 (Infinity too).
function checkLimit(n, name) {
  if (typeof n !== 'number') throw invalidArgType(name, 'of type number', n)
  if (!(n >= 0)) throw outOfRange(name, 'a non-negative number', n)
}
const setOwnLimit = EventEmitter.prototype.setMaxListeners
EventEmitter.prototype.setMaxListeners = function setMaxListeners(n) {
  checkLimit(n, 'n')
  return setOwnLimit.call(this, n)
}
// (EventEmitter.defaultMaxListeners keeps the package's own check, a RangeError without Node's code: the package
// defines it so it can't be redefined.)

// A listener given to on() and the rest must be a function, said as Node says it. on is addListener, and off
// removeListener, as in Node.
for (const name of ['addListener', 'prependListener', 'once', 'prependOnceListener', 'removeListener']) {
  const method = EventEmitter.prototype[name]
  EventEmitter.prototype[name] = { [name](type, listener) {
    if (typeof listener !== 'function') throw invalidArgType('listener', 'of type function', listener)
    return method.call(this, type, listener)
  } }[name]
}
EventEmitter.prototype.on = EventEmitter.prototype.addListener
EventEmitter.prototype.off = EventEmitter.prototype.removeListener

// errorMonitor: its listeners hear an 'error' before the 'error' listeners do, and whether there are any or not. An
// 'error' nobody listens for is thrown as Node throws it: an Error itself, anything else in ERR_UNHANDLED_ERROR.
const errorMonitor = Symbol('events.errorMonitor')
EventEmitter.errorMonitor = errorMonitor
const emitEvent = EventEmitter.prototype.emit
EventEmitter.prototype.emit = function emit(type) {
  if (type === 'error') {
    const events = this._events
    if (events?.[errorMonitor] !== undefined) emitEvent.call(this, errorMonitor, arguments[1])
    if (events?.error === undefined) {
      const error = arguments[1]
      if (error instanceof Error) throw error
      const { ERR_UNHANDLED_ERROR } = nodeRequire('internal/errors').codes
      let shown
      try {
        shown = nodeRequire('internal/util/inspect').inspect(error)
      } catch {
        shown = error
      }
      throw new ERR_UNHANDLED_ERROR(shown)
    }
  }
  return emitEvent.apply(this, arguments)
}

export default EventEmitter
