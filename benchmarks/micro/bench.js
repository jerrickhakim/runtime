// Micro-benchmarks of the runtime's own code, two builds side by side in one page (bench.mjs serves them as
// /base/runtime.js and /change/runtime.js). The file system is a fake NodeFS in memory, answering the routes'
// shapes, so the time is the runtime's layers (fs.js → memory.js → cached.js) and loader, not a server. Each workload
// runs on a fresh runtime, alternating the builds, and reports its median.

import { runtimeOn, text } from '/fake.js'

// The projects, made once and shared by both builds.
const projects = {}
function resolveProject() {
  const files = new Map([['/app/package.json', text('{"name":"app"}')], ['/app/src/a/b/c/d/e/f/probe.js', text('')]])
  for (let i = 0; i < 200; i++) {
    files.set(`/app/node_modules/pkg${i}/package.json`, text(`{"name":"pkg${i}","main":"lib/index.js"}`))
    files.set(`/app/node_modules/pkg${i}/lib/index.js`, text(`module.exports = ${i}`))
  }
  return files
}
function readdirProject() {
  const files = new Map()
  for (let d = 0; d < 300; d++) for (let f = 0; f < 60; f++) files.set(`/app/data/d${d}/file${f}.txt`, text('x'))
  return files
}
function statProject() {
  const files = new Map()
  for (let k = 0; k < 2000; k++) files.set(`/app/deep/l1/l2/l3/l4/l5/l6/l7/l8/f${k}.js`, text('x'))
  return files
}
function packProject() {
  const files = new Map()
  const chunk = new Uint8Array(4 << 10).fill(97)
  for (let p = 0; p < 300; p++) for (let f = 0; f < 20; f++) files.set(`/app/node_modules/p${p}/f${f}.js`, chunk)
  return files
}

const workloads = {
  // Each of 200 packages resolved from six folders deep, with a write in .next after each, as Next writes while it
  // loads; then all of them again.
  resolve(R) {
    const { runtime } = runtimeOn(R, projects.resolve ??= resolveProject())
    runtime.fs.mkdirSync('/app/.next', { recursive: true })
    const require = runtime.createRequire('/app/src/a/b/c/d/e/f/probe.js')
    const start = performance.now()
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < 200; i++) {
        require.resolve(`pkg${i}`)
        runtime.fs.writeFileSync('/app/.next/trace', `x${i}`)
      }
    }
    return performance.now() - start
  },
  // readdir with types of 300 folders of 60 entries, three times.
  readdir(R) {
    const { runtime } = runtimeOn(R, projects.readdir ??= readdirProject())
    const start = performance.now()
    for (let pass = 0; pass < 3; pass++) for (let d = 0; d < 300; d++) runtime.fs.readdirSync(`/app/data/d${d}`, { withFileTypes: true })
    return performance.now() - start
  },
  // 2,000 stats of paths ten folders deep, then the same again five times.
  stat(R) {
    const { runtime } = runtimeOn(R, projects.stat ??= statProject())
    const start = performance.now()
    for (let pass = 0; pass < 6; pass++) for (let k = 0; k < 2000; k++) runtime.fs.statSync(`/app/deep/l1/l2/l3/l4/l5/l6/l7/l8/f${k}.js`)
    return performance.now() - start
  },
  // 300 packages of 80 KB (24 MB, over the 16 MB budget): each read once, with 30 hot packages read in between.
  packs(R) {
    const { runtime, fake } = runtimeOn(R, projects.packs ??= packProject())
    const start = performance.now()
    for (let p = 0; p < 300; p++) {
      runtime.fs.readFileSync(`/app/node_modules/p${p}/f0.js`)
      runtime.fs.readFileSync(`/app/node_modules/p${p % 30}/f1.js`)
    }
    return { ms: performance.now() - start, packsFetched: fake.stats.packs }
  },
  // webpack's 2.6 MB bundle from Next, compiled and run as a module.
  async compile(R) {
    projects.compile ??= new Map([['/app/node_modules/big/index.js', new Uint8Array(await (await fetch('/bundle5.js')).arrayBuffer())],
      ['/app/node_modules/big/package.json', text('{"name":"big"}')]])
    const { runtime } = runtimeOn(R, projects.compile)
    const require = runtime.createRequire('/app/probe.js')
    const start = performance.now()
    require('big')
    return performance.now() - start
  },
}

// Errors as module resolution and file lookups make them: 20,000 thrown from deep in a call stack and caught, a
// few read. On WebKit the
// runtime rewrites each new Error's stack the way V8 writes it (stack.js); Chromium leaves them alone.
workloads.errors = (R) => {
  // installGlobals is what puts stack.js in place (on WebKit), as the runtime's worker does.
  R.installGlobals(R.createRuntime({ send: () => ({ status: 404, body: text('{"code":"ENOENT"}') }), sendAsync: async () => ({ status: 404, body: text('{}') }) }))
  // Thrown from 40 calls down, as a missing module is from inside webpack and Next.
  const deep = (depth, i) => {
    if (depth) return deep(depth - 1, i)
    throw new Error(`Cannot find module 'missing${i}'`)
  }
  const start = performance.now()
  let read = 0
  for (let i = 0; i < 20000; i++) {
    try {
      deep(40, i)
    } catch (error) {
      if (i % 100 === 0) read += error.stack.length
    }
  }
  return performance.now() - start + read * 0
}

// The same bundle on a reopen: a cache of the loader's rewrites kept across runs, as the OPFS store keeps it across
// starts (a build without `transforms` rewrites it every time). The warm-up run fills it.
let keptTransforms = null
workloads.reopenCompile = async (R) => {
  projects.reopenCompile ??= new Map([['/app/node_modules/big/index.js', new Uint8Array(await (await fetch('/bundle5.js')).arrayBuffer())],
    ['/app/node_modules/big/package.json', text('{"name":"big"}')]])
  keptTransforms ??= new Map()
  const transforms = { get: (key) => keptTransforms.get(key), set: (key, code) => keptTransforms.set(key, code) }
  const { runtime } = runtimeOn(R, projects.reopenCompile, { transforms })
  const require = runtime.createRequire('/app/probe.js')
  const start = performance.now()
  require('big')
  return performance.now() - start
}

// Source maps as webpack's eval-source-map writes them: 300 maps of 64 KB to base64.
const mapBytes = Uint8Array.from({ length: 64 << 10 }, (_, at) => 32 + ((at * 7) % 90))
workloads.base64 = (R) => {
  const { runtime } = runtimeOn(R, new Map())
  const Buffer = runtime.require('buffer').Buffer
  const start = performance.now()
  let length = 0
  for (let i = 0; i < 300; i++) length += Buffer.from(mapBytes).toString('base64').length
  return performance.now() - start + length * 0
}

const build = new URLSearchParams(location.search).get('build')
if (build) {
  // A frame of one build: its own globals (Error, which stack.js wraps), so the two builds can't touch each other.
  const R = await import(`/${build}/runtime.js`)
  window.workloadNames = Object.keys(workloads)
  window.runWorkload = (name) => workloads[name](R)
  window.forget = (name) => { delete projects[name] }
  window.parent.postMessage({ ready: build }, '*')
} else {
  // The page: a frame per build, the workloads run in each in turn, alternating which goes first.
  const frames = {}
  const ready = new Promise((resolve) => {
    const seen = new Set()
    addEventListener('message', ({ data }) => {
      if (data?.ready) seen.add(data.ready)
      if (seen.size === 2) resolve()
    })
  })
  for (const name of ['base', 'change']) {
    const frame = document.createElement('iframe')
    frame.src = `/?build=${name}`
    frame.style.display = 'none'
    document.body.append(frame)
    frames[name] = frame
  }
  window.runBenchmarks = async (runs = 5) => {
    await ready
    const builds = { base: frames.base.contentWindow, change: frames.change.contentWindow }
    const results = {}
    for (const name of builds.base.workloadNames) {
      const samples = { base: [], change: [], packsFetched: {} }
      await builds.base.runWorkload(name) // warm up the engine once
      await builds.change.runWorkload(name)
      for (let run = 0; run < runs; run++) {
        for (const side of run % 2 ? ['change', 'base'] : ['base', 'change']) {
          const result = await builds[side].runWorkload(name)
          samples[side].push(typeof result === 'number' ? result : result.ms)
          if (typeof result === 'object') samples.packsFetched[side] = result.packsFetched
        }
      }
      const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1]
      // Each workload's projects and runtimes let go before the next, so the page's memory stays flat.
      builds.base.forget(name)
      builds.change.forget(name)
      await new Promise((resolve) => setTimeout(resolve, 300))
      results[name] = { baseMS: +median(samples.base).toFixed(1), changeMS: +median(samples.change).toFixed(1),
        ratio: +(median(samples.base) / median(samples.change)).toFixed(2), ...(Object.keys(samples.packsFetched).length && { packsFetched: samples.packsFetched }) }
    }
    return results
  }
}
