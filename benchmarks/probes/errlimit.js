export default async (require, time) => {
  const message = 'unknown variant `x`, expected one of `a`, `b`'
  const plain = () => Error(message)
  const limited = () => { const limit = Error.stackTraceLimit; Error.stackTraceLimit = 0; try { const error = Error(message); if (error.stack === undefined) error.stack = `Error: ${error.message}`; return error } finally { Error.stackTraceLimit = limit } }
  // a realistic stack under the call: 25 frames
  const under = (n, f) => (n ? under(n - 1, f) + 0 : f())
  const at = (f) => () => under(25, () => (f(), 1))
  const out = {}
  out.empty = await time('', 20000, at(() => 0))
  out.plain = await time('', 20000, at(plain))
  out.limited = await time('', 20000, at(limited))
  out.stack = under(25, () => limited()) && limited().stack
  out.limitAfter = Error.stackTraceLimit
  return out
}
