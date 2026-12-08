// Synthetic workloads (exploratory: no real application's traffic). Every operation starts with reset(), so state
// stays bounded and the reset's cost is included alike for every variant. Each returns what verify() checks.
const MiB = 1 << 20
const fill = (n, seed) => Uint8Array.from({ length: n }, (_, i) => (i + seed) & 255)

export function makeOps(store) {
  const ops = []
  for (const count of [1, 16, 64, 256, 1024]) {
    const chunk = fill(MiB / count, 1)
    ops.push({
      name: `fixed 1 MiB in ${count} appends`, n: 2,
      run() {
        store.reset()
        for (let i = 0; i < count; i++) store.append('/out', chunk)
        return store.stat('/out')
      },
      verify: (size) => size === MiB && store.read('/out').every((x, i) => x === ((i % chunk.length) + 1) % 256),
    })
  }
  const text = 'console.log("line");\n'.repeat(195) + 'x'.repeat(1) // 4096 ASCII characters
  ops.push({
    name: 'fixed 1 MiB in 256 string appends (encoding included)', n: 2,
    run() {
      store.reset()
      for (let i = 0; i < 256; i++) store.writeString('/out.log', text, true)
      return store.stat('/out.log')
    },
    verify: (size) => size === 256 * text.length,
  })
  const small = fill(256, 2)
  ops.push({
    name: 'small file: write 256 B, stat, read', n: 64,
    run() {
      store.reset()
      store.write('/small', small)
      store.stat('/small')
      return store.read('/small')
    },
    verify: (bytes) => bytes.length === 256 && bytes[255] === small[255],
  })
  const large = fill(2 * MiB, 3)
  ops.push({
    name: 'large file: write 2 MiB, stat, read', n: 2,
    run() {
      store.reset()
      store.write('/large', large)
      store.stat('/large')
      return store.read('/large')
    },
    verify: (bytes) => bytes.length === 2 * MiB && bytes[12345] === large[12345],
  })
  const line = fill(4096, 4)
  ops.push({
    name: 'mixed log: 256 × 4 KiB appends, stat each, read every 16th', n: 2,
    run() {
      store.reset()
      let last
      for (let i = 0; i < 256; i++) {
        store.append('/server.log', line)
        store.stat('/server.log')
        if (i % 16 === 15) last = store.read('/server.log')
      }
      return last
    },
    verify: (bytes) => bytes.length === MiB,
  })
  const names = Array.from({ length: 1000 }, (_, i) => `/project/.next/server/chunks/${i}.js`)
  const module = fill(1024, 5)
  ops.push({
    name: 'many files: 1000 × 1 KiB write, then stat all, read all', n: 2,
    run() {
      store.reset()
      for (const name of names) store.write(name, module)
      let total = 0
      for (const name of names) total += store.stat(name)
      for (const name of names) total += store.read(name).length
      return total
    },
    verify: (total) => total === 2 * 1000 * 1024,
  })
  const page = fill(4096, 6)
  ops.push({
    name: 'overwrite: one path written 256 × 4 KiB', n: 4,
    run() {
      store.reset()
      for (let i = 0; i < 256; i++) store.write('/.next/build-manifest.json', page)
      return store.stat('/.next/build-manifest.json')
    },
    verify: (size) => size === 4096,
  })
  return ops
}

// Retained state for memory accounting: 8 files of 1 MiB, each from 4 KiB appends, kept after the call.
export function retain(store) {
  store.reset()
  const chunk = fill(4096, 7)
  for (let f = 0; f < 8; f++) for (let i = 0; i < 256; i++) store.append(`/retained/${f}.log`, chunk)
  return 8 * MiB
}
