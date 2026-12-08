// Correctness, run in each engine before any timing. `make()` gives a fresh store of one variant.
import { OP } from './protocol.js'

const encoder = new TextEncoder()
const pattern = (n, seed) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed * 7 + 1) & 255)
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
function expectCode(fn, code) {
  try {
    fn()
  } catch (error) {
    if (error.code === code) return
    throw new Error(`expected ${code}, got ${error.code ?? error}`)
  }
  throw new Error(`expected ${code}, got success`)
}
function check(ok, what) {
  if (!ok) throw new Error(what)
}

export const common = {
  'missing files': (s) => {
    expectCode(() => s.read('/missing'), 'ENOENT')
    expectCode(() => s.stat('/missing'), 'ENOENT')
  },
  'empty files': (s) => {
    s.write('/e', new Uint8Array(0))
    check(s.stat('/e') === 0 && s.read('/e').length === 0, 'empty write')
    s.append('/e', new Uint8Array(0))
    check(s.stat('/e') === 0, 'empty append')
    s.append('/new', new Uint8Array(0)) // append makes the file
    check(s.stat('/new') === 0, 'append creates')
    s.write('/e', pattern(100, 1))
    s.write('/e', new Uint8Array(0))
    check(s.stat('/e') === 0 && s.read('/e').length === 0, 'overwrite to empty')
  },
  overwrite: (s) => {
    for (const [n, seed] of [[3, 1], [1, 2], [5000, 3], [10, 4], [70000, 5], [69000, 6], [0, 7], [17, 8]]) {
      s.write('/o', pattern(n, seed))
      check(s.stat('/o') === n && same(s.read('/o'), pattern(n, seed)), `overwrite to ${n}`)
    }
    s.append('/o', pattern(9, 9)) // append after an overwrite that shrank
    check(same(s.read('/o'), new Uint8Array([...pattern(17, 8), ...pattern(9, 9)])), 'append after overwrite')
  },
  'repeated append with reads and stat between': (s) => {
    const expected = []
    for (let i = 0; i < 300; i++) {
      const chunk = pattern((i * 977) % 5003, i)
      s.append('/log', chunk)
      expected.push(...chunk)
      check(s.stat('/log') === expected.length, `stat after append ${i}`)
      if (i % 7 === 0) check(same(s.read('/log'), expected), `read after append ${i}`)
    }
    check(same(s.read('/log'), expected), 'final read')
  },
  'buffer offsets': (s) => {
    const backing = pattern(64, 3)
    s.write('/v', backing.subarray(3, 10))
    check(same(s.read('/v'), backing.slice(3, 10)), 'subarray write')
    s.append('/v', new Uint8Array(backing.buffer, 50, 4))
    check(same(s.read('/v'), new Uint8Array([...backing.slice(3, 10), ...backing.slice(50, 54)])), 'offset append')
  },
  'ownership and mutation after calls': (s) => {
    const source = pattern(1000, 4)
    s.write('/m', source)
    source.fill(0)
    const first = s.read('/m')
    check(same(first, pattern(1000, 4)), 'caller mutation reached the store')
    first.fill(1)
    check(same(s.read('/m'), pattern(1000, 4)), 'read result aliases the store')
    const held = s.read('/m')
    s.append('/m', pattern(100000, 5))
    s.write('/other', pattern(5000, 6))
    s.write('/m', pattern(10, 7))
    check(same(held, pattern(1000, 4)), 'read result changed by later calls')
    check(held.buffer !== s.read('/m').buffer, 'reads share a buffer')
  },
  'many files and reset': (s) => {
    for (let i = 0; i < 2000; i++) s.write(`/dir/file-${i}.js`, pattern(i % 300, i))
    for (let i = 0; i < 2000; i += 97) check(same(s.read(`/dir/file-${i}.js`), pattern(i % 300, i)), `file ${i}`)
    for (let i = 0; i < 2000; i++) check(s.stat(`/dir/file-${i}.js`) === i % 300, `stat ${i}`)
    s.reset()
    expectCode(() => s.stat('/dir/file-5.js'), 'ENOENT')
    s.write('/after', pattern(5, 1))
    check(same(s.read('/after'), pattern(5, 1)), 'write after reset')
  },
  strings: (s) => {
    s.writeString('/s', 'héllo ✓ ')
    s.writeString('/s', '𝄞 end', true)
    check(same(s.read('/s'), encoder.encode('héllo ✓ 𝄞 end')), 'string bytes')
    s.writeString('/ü/名前', 'x')
    check(s.stat('/ü/名前') === 1, 'non-ASCII path')
  },
  'large file beyond the request area': (s) => {
    const big = pattern(5 << 20, 2)
    s.write('/big', big)
    check(s.stat('/big') === big.length && same(s.read('/big'), big), '5 MiB write')
    s.append('/big', big.subarray(0, 4500000))
    check(s.stat('/big') === big.length + 4500000, '4.3 MiB append')
  },
}

// The WASM store's bounds and the service's failures. `make(options)`.
export const wasmOnly = {
  'path too long': async (make) => {
    const s = await make()
    expectCode(() => s.write('/' + 'a'.repeat(5000), pattern(1, 1)), 'ENAMETOOLONG')
    s.write('/ok', pattern(1, 1)) // still answers
  },
  'capacity exhaustion': async (make) => {
    const s = await make({ maximumPages: 160 }) // 10 MiB of linear memory in all
    const chunk = pattern(256 << 10, 1)
    let appended = 0
    try {
      for (;;) {
        s.append('/fill', chunk)
        appended++
        if (appended > 100) throw new Error('never ran out')
      }
    } catch (error) {
      if (error.code !== 'ENOSPC') throw error
    }
    check(appended > 0 && s.stat('/fill') === appended * chunk.length, 'size kept after ENOSPC')
    const kept = s.read('/fill')
    check(same(kept.subarray(kept.length - chunk.length), chunk), 'content kept after ENOSPC')
    s.reset()
    s.write('/after', pattern(1 << 20, 2))
    check(s.stat('/after') === 1 << 20, 'usable after reset')
    return { appended, linearMemory: s.accounted().linearMemory }
  },
  'too many files': async (make) => {
    const s = await make()
    let i = 0
    try {
      for (; i < 20000; i++) s.write(`/f${i}`, new Uint8Array(0))
    } catch (error) {
      if (error.code !== 'ENFILE') throw error
    }
    check(i === 16384, `ENFILE at ${i}`)
    check(s.stat('/f0') === 0, 'answers after ENFILE')
  },
}

export const serviceOnly = {
  'store trap': async (make) => {
    const s = await make()
    s.write('/x', pattern(3, 1))
    expectCode(() => s.call(OP.crash, 0, 0), 'EIO')
    expectCode(() => s.stat('/x'), 'EIO') // the service is gone: every later call fails
    s.close()
  },
  'timeout': async (make) => {
    const s = await make({ timeoutMS: 100 })
    const start = performance.now()
    expectCode(() => s.call(OP.stall, 0, 1000), 'ETIMEDOUT')
    const waited = performance.now() - start
    check(waited >= 90 && waited < 900, `timed out after ${waited} ms`)
    const again = performance.now()
    expectCode(() => s.stat('/x'), 'ETIMEDOUT')
    check(performance.now() - again < 50, 'later calls fail at once')
    s.close()
    return { waitedMS: waited }
  },
  'closed by the caller': async (make) => {
    const s = await make()
    s.write('/x', pattern(3, 1))
    s.close()
    expectCode(() => s.stat('/x'), 'EIO')
  },
  'worker gone without the client knowing': async (make) => {
    const s = await make({ timeoutMS: 100 })
    s.write('/x', pattern(3, 1))
    s.worker.terminate()
    // terminate() is asynchronous, and Chromium was seen to let a service blocked in Atomics.wait answer 200 ms
    // later. Either a correct answer or ETIMEDOUT is safe; a hang or a wrong answer is not. Recorded per delay.
    const seen = {}
    for (const delay of [200, 2000]) {
      await new Promise((r) => setTimeout(r, delay))
      try {
        check(s.stat('/x') === 3, 'wrong answer after terminate')
        seen[delay] = 'answered'
      } catch (error) {
        if (error.code !== 'ETIMEDOUT') throw error
        seen[delay] = 'ETIMEDOUT'
        break
      }
    }
    return seen
  },
}

export async function runTests(makeStore, kind) {
  const results = {}
  let made = []
  const make = async (options) => {
    const store = await makeStore(options)
    made.push(store)
    return store
  }
  const run = async (name, fn) => {
    try {
      results[name] = { ok: true, detail: (await fn()) ?? null }
    } catch (error) {
      results[name] = { ok: false, error: String(error.stack ?? error) }
    }
    for (const store of made) store.close?.()
    made = []
  }
  for (const [name, test] of Object.entries(common)) {
    await run(name, async () => {
      test(await make())
    })
  }
  if (kind.startsWith('wasm')) for (const [name, test] of Object.entries(wasmOnly)) await run(name, () => test(make))
  if (kind === 'wasm-service') for (const [name, test] of Object.entries(serviceOnly)) await run(name, () => test(make))
  return results
}
