// child_process.spawn of a package manager (`npm install -D typescript`, as Next runs it) over a session's `commands`
// (worker.js), and what it says where there are none.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createRuntime } from '../src/runtime.js'
import { files } from '../src/files.js'

function session(commands = null, project = {}) {
  const written = { stdout: '', stderr: '' }
  const runtime = createRuntime({ ...files(project), cwd: '/', commands,
    stdout: (text) => (written.stdout += text), stderr: (text) => (written.stderr += text) })
  return { child_process: runtime.require('child_process'), written }
}
const ended = (child) => new Promise((resolve) => child.on('close', (code) => resolve(code)))
const read = (stream) => new Promise((resolve) => {
  let text = ''
  stream.on('data', (chunk) => (text += chunk))
  stream.on('end', () => resolve(text))
})

test('spawn hands a package manager to the session\'s commands: its output on the child\'s streams, its code at close', async () => {
  const asked = []
  const commands = async (name, args, { cwd, stdout, stderr }) => {
    asked.push([name, args, cwd])
    stdout('added 2 packages\n')
    stderr('warned\n')
    return { code: 0 }
  }
  const { child_process } = session(commands)
  const child = child_process.spawn('npm', ['install', '--save-dev', 'typescript'], { cwd: '/app' })
  const [out, err, code] = await Promise.all([read(child.stdout), read(child.stderr), ended(child)])
  assert.deepEqual(asked, [['npm', ['install', '--save-dev', 'typescript'], '/app']])
  assert.equal(out, 'added 2 packages\n')
  assert.equal(err, 'warned\n')
  assert.equal(code, 0)
})

test('a package manager\'s script runs as node; one it refuses ends with 1 and the reason', async () => {
  const commands = async (name, args) => (args[0] === 'run' ? { node: ['/hello.js', 'there'] } : Promise.reject(new Error('no such script')))
  const { child_process, written } = session(commands, { 'hello.js': 'console.log("hello", process.argv[2])' })
  assert.equal(await ended(child_process.spawn('npm', ['run', 'hello'], { stdio: 'inherit' })), 0)
  assert.match(written.stdout, /hello there/)
  const refused = child_process.spawn('yarn', ['nope'], { stdio: 'inherit' })
  assert.equal(await ended(refused), 1)
  assert.match(written.stderr, /yarn: no such script/)
})

test('without commands, npm is missing, as in Node without it', async () => {
  const { child_process } = session()
  const child = child_process.spawn('npm', ['install'])
  const error = await new Promise((resolve) => child.on('error', resolve))
  assert.equal(error.code, 'ENOENT')
  assert.equal(error.syscall, 'spawn npm')
})
