// Node's errors for bad arguments, worded as its lib/internal/errors.js words them, for the built-ins written here.

// What Node says it got: ` Received type string ('abc')`, ` Received an instance of Map`, ` Received null`.
export function received(value) {
  if (value == null) return ` Received ${value}`
  if (typeof value === 'function') return ` Received function ${value.name}`
  if (typeof value === 'object') {
    return value.constructor?.name ? ` Received an instance of ${value.constructor.name}` : ` Received ${JSON.stringify(value) ?? '[object]'}`
  }
  let shown = String(value).slice(0, 28)
  if (String(value).length > 28) shown += '...'
  if (typeof value === 'string') shown = `'${shown}'`
  if (typeof value === 'bigint') shown += 'n'
  return ` Received type ${typeof value} (${shown})`
}

// ERR_INVALID_ARG_TYPE: `expected` reads on from "must be", as in 'of type string' or 'an instance of Buffer'.
export function invalidArgType(name, expected, value) {
  const what = name.endsWith(' argument') ? name : `"${name}" argument`
  return Object.assign(new TypeError(`The ${what} must be ${expected}.${received(value)}`), { code: 'ERR_INVALID_ARG_TYPE' })
}

export function unknownEncoding(encoding) {
  return Object.assign(new TypeError(`Unknown encoding: ${encoding}`), { code: 'ERR_UNKNOWN_ENCODING' })
}

export function invalidThis(type) {
  return Object.assign(new TypeError(`Value of "this" must be of type ${type}`), { code: 'ERR_INVALID_THIS' })
}

// ERR_OUT_OF_RANGE: `range` reads on from "It must be", as in '>= 0' or 'an integer'.
export function outOfRange(name, range, value) {
  const shown = typeof value === 'bigint' ? `${value}n` : String(value)
  return Object.assign(new RangeError(`The value of "${name}" is out of range. It must be ${range}. Received ${shown}`), { code: 'ERR_OUT_OF_RANGE' })
}
