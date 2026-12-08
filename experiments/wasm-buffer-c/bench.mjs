// The C validators (buffer-c.wasm, ./build.sh) against the shipped Rust ones (packages/node/app/buffer.wasm), in
// Chromium and WebKit: first that both agree with TextDecoder's fatal UTF-8 on fuzzed and edge-case inputs, then
// each kernel's time per call, alone and with the copy into WebAssembly memory buffer-rust.js makes each call, beside
// the runtime's JavaScript fallbacks (TextDecoder for isUtf8, bytes.every for isAscii).
//   node experiments/wasm-buffer-c/bench.mjs [--rounds N]
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'

const here = import.meta.dirname
const repo = resolve(here, '..', '..')
const { chromium, webkit } = createRequire(join(repo, 'apps/demo/package.json'))('@playwright/test')
const rounds = Number(process.argv[process.argv.indexOf('--rounds') + 1]) || 5
// OLD_RUST=<buffer.wasm>: an earlier Rust build beside the current one (as "rust-old").
const files = { '/rust.wasm': join(repo, 'packages/node/app/buffer.wasm'), '/c.wasm': join(here, 'buffer-c.wasm'),
  ...(process.env.OLD_RUST && { '/rust-old.wasm': process.env.OLD_RUST }) }
// EXTRA=name=path,…: more builds with the same ABI, timed beside them.
const extra = (process.env.EXTRA ?? '').split(',').filter(Boolean).map((one) => one.split('='))
for (const [name, path] of extra) files[`/${name}.wasm`] = path
const hashes = Object.fromEntries(Object.entries(files).map(([name, path]) => [name, createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 12)]))
const server = createServer((request, response) => {
  if (files[request.url]) {
    response.writeHead(200, { 'Content-Type': 'application/wasm' })
    return response.end(readFileSync(files[request.url]))
  }
  response.writeHead(200, { 'Content-Type': 'text/html' })
  response.end('<!doctype html>')
}).listen(0)
const origin = `http://localhost:${server.address().port}`

async function inPage([rounds, oldRust, extraNames]) {
  const load = async (url) => (await WebAssembly.instantiate(await (await fetch(url)).arrayBuffer())).instance.exports
  const kernels = { rust: await load('/rust.wasm'), c: await load('/c.wasm') }
  if (oldRust) kernels['rust-old'] = await load('/rust-old.wasm')
  for (const name of extraNames) kernels[name] = await load(`/${name}.wasm`)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const reference = (bytes) => { try { decoder.decode(bytes); return true } catch { return false } }
  const scratch = {}
  for (const [name, k] of Object.entries(kernels)) scratch[name] = k.allocate(1 << 21)
  const call = (name, fn, bytes) => {
    const k = kernels[name]
    new Uint8Array(k.memory.buffer, scratch[name], bytes.length).set(bytes)
    return Boolean(k[fn](scratch[name], bytes.length))
  }

  // Correctness.
  let seed = 12345
  const random = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32
  const encoder = new TextEncoder()
  const randomText = (count) => {
    let text = ''
    for (let i = 0; i < count; i++) {
      const kind = random()
      let point = kind < 0.6 ? Math.floor(random() * 0x80) : kind < 0.8 ? 0x80 + Math.floor(random() * 0x780)
        : kind < 0.95 ? 0x800 + Math.floor(random() * 0xf800) : 0x10000 + Math.floor(random() * 0x100000)
      if (point >= 0xd800 && point <= 0xdfff) point = 0x41
      text += String.fromCodePoint(point)
    }
    return encoder.encode(text)
  }
  const edges = [
    [0x7f], [0x80], [0xc2, 0x80], [0xc0, 0x80], [0xc1, 0xbf], [0xdf, 0xbf], [0xe0, 0x80, 0x80], [0xe0, 0xa0, 0x80],
    [0xed, 0x9f, 0xbf], [0xed, 0xa0, 0x80], [0xed, 0xbf, 0xbf], [0xef, 0xbf, 0xbf], [0xf0, 0x80, 0x80, 0x80],
    [0xf0, 0x90, 0x80, 0x80], [0xf4, 0x8f, 0xbf, 0xbf], [0xf4, 0x90, 0x80, 0x80], [0xf5, 0x80, 0x80, 0x80], [0xff],
    [0xc2], [0xe2, 0x82], [0xf0, 0x9f, 0x98], [0xe2, 0x82, 0xac, 0x80], [0xf8, 0x88, 0x80, 0x80, 0x80],
  ]
  const cases = []
  for (const edge of edges) for (const at of [0, 1, 13, 14, 15, 16, 31, 62, 63, 64, 127, 200]) {
    for (const after of [0, 1, 50, 70]) {
      const bytes = new Uint8Array(at + edge.length + after).fill(0x61)
      bytes.set(edge, at)
      cases.push(bytes)
    }
  }
  for (let i = 0; i < 6000; i++) {
    const bytes = randomText(Math.floor(random() * 300))
    if (i % 3 && bytes.length) {
      const mutations = 1 + Math.floor(random() * 3)
      for (let m = 0; m < mutations; m++) bytes[Math.floor(random() * bytes.length)] = Math.floor(random() * 256)
    }
    cases.push(bytes)
  }
  const disagree = Object.fromEntries(Object.keys(kernels).flatMap((name) => [[`${name} utf8`, 0], [`${name} ascii`, 0]]))
  let valid = 0
  for (const bytes of cases) {
    const expected = reference(bytes)
    valid += expected
    const ascii = bytes.every((byte) => byte < 0x80)
    for (const name of Object.keys(kernels)) {
      if (call(name, 'is_utf8', bytes) !== expected) disagree[`${name} utf8`]++
      if (call(name, 'is_ascii', bytes) !== ascii) disagree[`${name} ascii`]++
    }
  }
  const correctness = { cases: cases.length, valid, disagree }

  // Timing inputs: ASCII (source code), mixed (mostly ASCII with some accents, symbols and emoji), CJK (3-byte
  // heavy), and mixed with one bad byte at the very end.
  const sizes = [4096, 65536, 1 << 20]
  const make = (kind, size) => {
    const bytes = new Uint8Array(size)
    if (kind === 'ascii') {
      for (let i = 0; i < size; i++) bytes[i] = 0x20 + (i * 7) % 95
      return bytes
    }
    const unit = encoder.encode(kind === 'cjk' ? '漢字かなカナ한국어' : 'const café = "naïve – ✓ 😀";\n')
    for (let i = 0; i + unit.length <= size; i += unit.length) bytes.set(unit, i)
    const used = Math.floor(size / unit.length) * unit.length
    bytes.fill(0x20, used)
    if (kind === 'bad-end') bytes[size - 1] = 0xff
    return bytes
  }
  const timeOne = (fn) => {
    let calls = 1
    for (;;) {
      const start = performance.now()
      for (let i = 0; i < calls; i++) fn()
      const ms = performance.now() - start
      if (ms >= 20) return (ms * 1000) / calls
      calls *= 2
    }
  }
  const results = []
  for (const size of sizes) {
    for (const kind of ['ascii', 'mixed', 'cjk', 'bad-end']) {
      const bytes = make(kind, size)
      const variants = {}
      for (const name of Object.keys(kernels)) {
        const k = kernels[name]
        const into = new Uint8Array(k.memory.buffer, scratch[name], size)
        into.set(bytes)
        variants[`${name} utf8`] = () => k.is_utf8(scratch[name], size)
        variants[`${name} utf8 + copy`] = () => { new Uint8Array(k.memory.buffer, scratch[name], size).set(bytes); return k.is_utf8(scratch[name], size) }
        if (kind === 'ascii') {
          variants[`${name} ascii`] = () => k.is_ascii(scratch[name], size)
          variants[`${name} ascii + copy`] = () => { new Uint8Array(k.memory.buffer, scratch[name], size).set(bytes); return k.is_ascii(scratch[name], size) }
        }
      }
      variants['js TextDecoder'] = () => reference(bytes)
      if (kind === 'ascii') variants['js every'] = () => bytes.every((byte) => byte < 0x80)
      const samples = Object.fromEntries(Object.keys(variants).map((name) => [name, []]))
      for (let round = 0; round < rounds; round++) {
        const names = Object.keys(variants)
        const order = round % 2 ? names.reverse() : names
        for (const name of order) samples[name].push(timeOne(variants[name]))
      }
      for (const [name, values] of Object.entries(samples)) {
        values.sort((a, b) => a - b)
        results.push({ size, kind, variant: name, us: values[Math.floor(values.length / 2)], min: values[0], max: values[values.length - 1] })
      }
    }
  }
  return { correctness, results }
}

const out = { hashes, rounds, engines: {} }
for (const [name, engine] of Object.entries({ chromium, webkit })) {
  const browser = await engine.launch()
  const page = await browser.newPage()
  await page.goto(origin)
  const result = await page.evaluate(inPage, [rounds, Boolean(process.env.OLD_RUST), extra.map(([name]) => name)])
  out.engines[name] = { version: browser.version(), ...result }
  await browser.close()
  console.log(`\n== ${name} ${browser.version()}: correctness ${JSON.stringify(result.correctness)}`)
  const table = {}
  for (const row of result.results) {
    const key = `${row.size >= 1 << 20 ? '1 MB' : row.size / 1024 + ' KB'} ${row.kind}`
    table[key] ??= {}
    table[key][row.variant] = row.us < 10 ? +row.us.toFixed(2) : Math.round(row.us)
  }
  console.table(table)
}
server.close()
if (process.env.OUT) {
  const { writeFileSync } = await import('node:fs')
  writeFileSync(process.env.OUT, JSON.stringify(out, null, 1))
}
