// Production memory-backed filesystem, not fake NodeFS. Fixed unrelated directories grow while
// the requested directory stays at 16 files. Setup/mutation cases expose the index's extra work.
export function memoryDirectoryOps(R) {
  const bytes = new Uint8Array([120])
  const ops = []
  for (const folders of [1, 128, 512]) {
    const fixture = {}
    for (let d = 0; d < folders; d++) for (let f = 0; f < 16; f++) fixture[`/d${d}/f${f}.js`] = bytes
    const make = () => {
      const tree = R.files(fixture)
      return R.createRuntime({ send: tree.send, sendAsync: tree.sendAsync, cwd: '/' }).fs
    }
    const fs = make()
    const check = (entries) => entries.length === 16 && entries.every((entry) => entry.isFile())
    ops.push({ name: `readdir types: 16 children, ${folders * 16} total files`, n: 100,
      run: () => fs.readdirSync('/d0', { withFileTypes: true }), verify: check })
    ops.push({ name: `write existing: ${folders * 16} total files`, n: 100,
      run: () => fs.writeFileSync('/d0/f0.js', bytes) })
    ops.push({ name: `create + unlink: ${folders * 16} total files`, n: 100,
      run: () => { fs.writeFileSync('/d0/transient.js', bytes); fs.unlinkSync('/d0/transient.js'); return fs.existsSync('/d0/transient.js') }, verify: (found) => found === false })
    ops.push({ name: `seed memory: ${folders * 16} files`, n: 2,
      run: () => make().readdirSync('/d0', { withFileTypes: true }), verify: check })
  }
  return ops
}
