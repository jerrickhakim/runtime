// `node -e` and `node -p` in a child process, and a child's console, which writes to the child's own stdout and
// stderr, as each Node process's console does.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime } from '../src/runtime.js'
import { files } from '../src/files.js'

function run(tree, args) {
  const runtime = createRuntime({ ...files(tree), cwd: '/', stdout: () => {}, stderr: () => {} })
  return new Promise((resolve) => {
    const child = runtime.require('child_process').spawn('node', args)
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (data) => (stdout += data))
    child.stderr.on('data', (data) => (stderr += data))
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

test('node -p prints what the code comes to, with built-ins as globals', async () => {
  assert.deepEqual(await run({}, ['-p', 'url.parse("http://a.com/x?y=1").pathname']), { code: 0, stdout: '/x\n', stderr: '' })
  assert.equal((await run({}, ['-p', '({ a: [1, 2] })'])).stdout, '{ a: [ 1, 2 ] }\n')
})

test('node -e runs CommonJS as [eval] in the working folder, with the arguments after it', async () => {
  const { code, stdout } = await run({ 'a.txt': 'hi' },
    ['-e', 'console.log(process.argv.slice(1), typeof require, __filename, fs.readFileSync("/a.txt", "utf8"))', 'x', 'y'])
  assert.equal(code, 0)
  assert.equal(stdout, "[ 'x', 'y' ] function /[eval] hi\n")
})

test("node -e's exit code: a throw is 1, process.exitCode its own", async () => {
  const thrown = await run({}, ['-e', 'throw new Error("boom")'])
  assert.equal(thrown.code, 1)
  assert.match(thrown.stdout + thrown.stderr, /boom/)
  assert.equal((await run({}, ['-e', 'process.exitCode = 4'])).code, 4)
})

test("a child's console writes to its own stdout and stderr", async () => {
  const child = await run({ 'child.js': 'console.log("out", 1); console.info("info"); console.error("err"); console.warn("warn")' }, ['child.js'])
  assert.deepEqual(child, { code: 0, stdout: 'out 1\ninfo\n', stderr: 'err\nwarn\n' })
})

test("a child spawned with stdio 'inherit' writes to its parent's stdout and stderr, and has no streams of its own", async () => {
  let written = ''
  const runtime = createRuntime({ ...files({ 'child.js': 'console.log("out"); console.error("err")' }), cwd: '/',
    stdout: (text) => (written += `stdout ${text}`), stderr: (text) => (written += `stderr ${text}`) })
  const child = runtime.require('child_process').spawn('node', ['child.js'], { stdio: 'inherit' })
  assert.equal(child.stdout, null)
  await new Promise((resolve) => child.on('close', resolve))
  assert.equal(written, 'stdout out\nstderr err\n')
})

test('node --require and --import load their modules before the script, from the working folder', async () => {
  const child = await run({ 'first.cjs': 'globalThis.order = ["first"]', 'second.mjs': 'globalThis.order.push("second")',
    'main.js': 'console.log(globalThis.order.join(" "))' }, ['--require', './first.cjs', '--import', './second.mjs', 'main.js'])
  assert.deepEqual(child, { code: 0, stdout: 'first second\n', stderr: '' })
})
