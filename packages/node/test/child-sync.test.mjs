// spawnSync, execFileSync and execSync as Node shapes them, over a session's `children` (sync-children.js, which needs
// browser threads; here a stand-in), and what they say where there are none.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime } from '../src/runtime.js'
import { files } from '../src/files.js'
import { commandWords } from '../src/child-process.js'

const encoder = new TextEncoder()
function session(children = null) {
  const written = { stdout: '', stderr: '' }
  const runtime = createRuntime({ ...files({}), cwd: '/', children,
    stdout: (text) => (written.stdout += text), stderr: (text) => (written.stderr += text) })
  return { child_process: runtime.require('child_process'), Buffer: runtime.require('buffer').Buffer, written }
}
// A child that prints its arguments and exits with the code its last one names.
const echo = { run: (argv, options) => ({ status: Number(argv.at(-1)), stdout: encoder.encode(`${argv.join(' ')} in ${options.cwd}`),
  stderr: encoder.encode('warned'), error: null }) }

test("spawnSync('node') says ENOSYS where no one can start a child, and another command ENOENT", () => {
  const { child_process } = session()
  const node = child_process.spawnSync('node', ['-v'])
  assert.equal(node.error.code, 'ENOSYS')
  assert.equal(node.error.syscall, 'spawnSync node')
  assert.deepEqual(node.error.spawnargs, ['-v'])
  assert.equal(node.status, null)
  assert.equal(child_process.spawnSync('git', ['status']).error.code, 'ENOENT')
  assert.throws(() => child_process.execSync('node -v'), { code: 'ENOSYS' })
})

test("spawnSync gives the child's output as Buffers, or text with an encoding, and its status", () => {
  const { child_process, Buffer } = session(echo)
  const ran = child_process.spawnSync('node', ['a.js', '0'], { cwd: '/x' })
  assert.equal(ran.status, 0)
  assert.ok(Buffer.isBuffer(ran.stdout))
  assert.equal(String(ran.stdout), 'a.js 0 in /x')
  assert.deepEqual(ran.output.map(String), ['null', 'a.js 0 in /x', 'warned'])
  assert.equal(child_process.spawnSync('node', ['b.js', '3'], { encoding: 'utf8' }).stderr, 'warned')
})

test("execSync splits a command line as sh would, passes stderr through, and throws on a failed child", () => {
  const { child_process, written } = session(echo)
  assert.equal(String(child_process.execSync(`node -e "console.log('a b')" 0`)), "-e console.log('a b') 0 in /")
  assert.equal(written.stderr, 'warned')
  assert.throws(() => child_process.execFileSync('node', ['c.js', '2']), (error) =>
    error.status === 2 && error.message === 'Command failed: node c.js 2\nwarned' && String(error.stdout) === 'c.js 2 in /')
})

test("a timed-out or overflowing child is an error with no status, killed by its signal", () => {
  const { child_process } = session({ run: () => ({ status: null, stdout: new Uint8Array(), stderr: new Uint8Array(), error: 'ETIMEDOUT' }) })
  const ran = child_process.spawnSync('node', ['slow.js'], { timeout: 10 })
  assert.equal(ran.error.code, 'ETIMEDOUT')
  assert.equal(ran.signal, 'SIGTERM')
  assert.equal(ran.status, null)
})

test('commandWords splits on spaces outside quotes and refuses what needs a shell', () => {
  assert.deepEqual(commandWords(`"/bin/node" -p '1 + 1' a\\ b x#y`), ['/bin/node', '-p', '1 + 1', 'a b', 'x#y'])
  for (const line of ['node a.js | cat', 'node a.js > out', 'echo $HOME', 'a && b', 'ls *.js', '# note']) assert.equal(commandWords(line), null)
})

test("a child's process.stdin gives the input it was given, then ends", async () => {
  const runtime = createRuntime({ ...files({}), cwd: '/', stdout: () => {}, stderr: () => {}, stdin: encoder.encode('typed in') })
  let read = ''
  for await (const chunk of runtime.process.stdin) read += chunk
  assert.equal(read, 'typed in')
})

test("a value Node refuses for a flag ends the child with 9, as Node's", async () => {
  const runtime = createRuntime({ ...files({ 'a.js': 'console.log("ran")' }), cwd: '/', stdout: () => {}, stderr: () => {} })
  const child = runtime.require('child_process').spawn('node', ['--unhandled-rejections=foobar', 'a.js'])
  let stderr = ''
  child.stderr.on('data', (data) => (stderr += data))
  const code = await new Promise((resolve) => child.on('close', resolve))
  assert.equal(code, 9)
  assert.equal(stderr, 'node: invalid value for --unhandled-rejections\n')
})
