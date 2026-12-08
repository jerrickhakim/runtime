// A terminal (src/terminal/) under Node, on the runtime's own handed-over files (files.js): the shell, its file
// system, the line editor and the output, with the page's processes played by a fake that runs "scripts" here.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { files as heldFiles } from '../src/files.js'
import { columns, LineEditor } from '../src/terminal/line.js'
import { readOnly } from '../src/terminal/files.js'
import { Shell } from '../src/terminal/shell.js'
import { Output, Terminal } from '../src/terminal/terminal.js'

const plain = (text) => text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')

// A terminal on `tree`, as the worker makes one, with GREETING in every command's variables. `scripts` answer runtime commands by their line ("node a.js"):
// each gets `print` and the call, returns its code, or waits for the signal when it returns 'forever'.
function terminalOn(tree, { scripts = {}, serverRunning = false, readOnly: onlyReads = false } = {}) {
  const changes = []
  const held = heldFiles(tree, { onChange: (some) => changes.push(...some) })
  const transport = onlyReads ? readOnly(held) : held
  const shown = []
  const output = new Output((text) => shown.push(text), { delay: 0 })
  const ran = []
  const processes = {
    async run(command, signal) {
      ran.push(command)
      const script = scripts[[command.name, ...command.args].join(' ')]
      if (!script) throw new Error(`can't run ${command.name}`)
      const code = await script({ print: (text) => output.stdout(`${text}\n`), command, transport })
      if (code !== 'forever') return { code, killed: false }
      await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
      return { code: 130, killed: true }
    },
  }
  let exited = null
  const shell = new Shell({ transport, processes, serverRunning: () => serverRunning, env: { GREETING: 'hi' } })
  const terminal = new Terminal({ shell, output, onExit: (code) => { exited = code } })
  terminal.start()
  return {
    terminal, changes, ran, transport,
    get exited() { return exited },
    screen: () => { output.flush(); return plain(shown.join('')) },
    raw: () => { output.flush(); return shown.join('') },
    // Types a line and waits for the prompt after it.
    async type(line) {
      const before = shown.join('').length
      terminal.input(`${line}\r`)
      for (let tries = 0; tries < 200; tries++) {
        output.flush()
        const after = plain(shown.join('').slice(before))
        if (/\$ $/.test(after) && after.includes('\n') || exited !== null) return after
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      throw new Error(`no prompt after ${line}: ${plain(shown.join('').slice(before))}`)
    },
  }
}

const project = {
  '/package.json': JSON.stringify({ name: 'demo', scripts: { dev: 'next dev', greet: 'node greet.js' }, dependencies: { next: '16' } }),
  '/src/app.js': 'export const answer = 42\n',
  '/README.md': '# Demo\n',
}

test("the shell lists, reads and pipes the session's files", async () => {
  const t = terminalOn(project)
  assert.match(t.screen(), /~ \$ $/)
  assert.match(await t.type('ls'), /README\.md\s+package\.json\s+src/)
  assert.match(await t.type('cat package.json | jq -r .scripts.greet'), /node greet\.js/)
  assert.match(await t.type('grep -rn answer src'), /src\/app\.js:1:export const answer = 42/)
  assert.match(await t.type('echo $GREETING'), /hi/)
})

test('what the shell writes is the session\'s, and reported as a change', async () => {
  const t = terminalOn(project)
  await t.type("echo '# Made in the shell' > MADE.md && sed -i 's/42/43/' src/app.js && rm README.md")
  const read = (path) => new TextDecoder().decode(t.transport.send('read', path).body)
  assert.equal(read('/MADE.md'), '# Made in the shell\n')
  assert.equal(read('/src/app.js'), 'export const answer = 43\n')
  assert.equal(t.transport.send('stat', '/README.md').status, 404)
  const changed = new Set(t.changes.map(({ kind, path }) => `${kind} ${path}`))
  for (const change of ['created /MADE.md', 'deleted /README.md', 'modified /src/app.js']) assert.ok(changed.has(change), change)
})

test('cd and export carry to the next line, and the prompt says where it is', async () => {
  const t = terminalOn(project)
  assert.match(await t.type('cd src'), /~\/src \$ $/)
  assert.match(await t.type('pwd'), /\/project\/src/)
  await t.type('export NAME=there')
  assert.match(await t.type('echo $NAME'), /there/)
})

test('.git is out of reach', async () => {
  const t = terminalOn({ ...project, '/.git/HEAD': 'ref: refs/heads/main\n' })
  assert.doesNotMatch(await t.type('ls -a'), /\.git/)
  assert.match(await t.type('cat .git/HEAD'), /permission denied|No such file/)
  assert.match(await t.type('echo x > .git/x'), /permission denied/)
  assert.equal(t.transport.send('stat', '/.git/x').status, 404)
  assert.match(await t.type('ln -s .git link'), /not supported|ENOTSUP/)
})

test('runtime commands run as processes, in the folder the shell is in, with what the line exported', async () => {
  const t = terminalOn(project, { scripts: { 'node greet.js': ({ print }) => { print('hello'); return 0 }, 'node fail.js': () => 3 } })
  await t.type('cd src')
  assert.match(await t.type('FOO=bar node greet.js && echo after'), /hello\s+after/)
  assert.deepEqual(t.ran[0], { name: 'node', args: ['greet.js'], env: { GREETING: 'hi', FOO: 'bar' }, directory: '/src' })
  assert.match(await t.type('node fail.js; echo code $?'), /code 3/)
  assert.match(await t.type('node missing.js'), /node: can't run node/)
})

test("Ctrl+C ends only the line's process, and the terminal goes on", async () => {
  const t = terminalOn(project, { scripts: { 'node forever.js': () => 'forever', 'node hello.js': ({ print }) => { print('hello'); return 0 } } })
  // As in bash, Ctrl+C ends the whole line, so the echo after it doesn't run.
  t.terminal.input('node forever.js; echo after\r')
  await new Promise((resolve) => setTimeout(resolve, 20))
  t.terminal.input('\x03')
  for (let tries = 0; tries < 100 && !/\^C\s+~ \$ $/.test(t.screen()); tries++) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.match(t.screen(), /forever\.js; echo after\s+\^C\s+~ \$ $/)
  assert.match(await t.type('node hello.js'), /hello/)
})

test("npm run dev while the session's server runs says so, and starts nothing", async () => {
  const t = terminalOn(project, { serverRunning: true })
  assert.match(await t.type('npm run dev'), /already running/)
  assert.match(await t.type('next dev'), /already running/)
  assert.equal(t.ran.length, 0)
})

test('exit and Ctrl+D end the terminal with their code', async () => {
  const one = terminalOn(project)
  await one.type('exit 3')
  assert.equal(one.exited, 3)
  const two = terminalOn(project)
  two.terminal.input('\x04')
  assert.equal(two.exited, 0)
  two.terminal.input('ls\r')
  assert.doesNotMatch(two.screen(), /README/)
})

test('the line editor: history, split escape sequences, emoji, a pasted script, Ctrl+C at the prompt', () => {
  const written = []
  const lines = []
  const editor = new LineEditor({ write: (text) => written.push(text), onLine: (line) => { lines.push(line); editor.prompt('$ ') } })
  editor.prompt('$ ')
  editor.type('first\r')
  editor.type('second\r')
  // ↑ arriving in two pieces still recalls the line before.
  editor.type('\x1b')
  editor.type('[A')
  editor.type('\r')
  assert.deepEqual(lines, ['first', 'second', 'second'])
  // Backspace takes a whole emoji.
  editor.type('a👍\x7f\r')
  assert.equal(lines.at(-1), 'a')
  // A pasted script runs a line at a time, each at its own prompt.
  editor.type('one\ntwo\r\nthree\n')
  assert.deepEqual(lines.slice(-3), ['one', 'two', 'three'])
  // Ctrl+C drops the line being typed.
  editor.type('half')
  editor.cancel()
  editor.type('\r')
  assert.equal(lines.at(-1), '')
})

test('the line editor redraws a wrapped line from its first row', () => {
  const written = []
  const editor = new LineEditor({ write: (text) => written.push(text), onLine: () => {} })
  editor.cols = 10
  editor.prompt('$ ')
  editor.type('abcdefghijkl') // 14 columns with the prompt: two rows
  editor.type('\x7f')
  assert.equal(written.at(-1), '\r\x1b[1A\x1b[J$ abcdefghijk')
  assert.equal(columns('\x1b[36m~\x1b[0m $ 👍'), 6)
})

test('output goes out in batches, with "\\r\\n", capped, and all of it before the exit', async () => {
  const sent = []
  const output = new Output((text) => sent.push(text), { limit: 40, delay: 10 })
  output.write('one\ntwo\n')
  output.write('three\n')
  assert.equal(sent.length, 0)
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(sent, ['one\r\ntwo\r\nthree\r\n'])
  for (let line = 0; line < 20; line++) output.write(`line ${line}\n`)
  output.flush()
  assert.match(sent.at(-1), /output dropped/)
  assert.match(sent.at(-1), /line 19\r\n$/)
  assert.doesNotMatch(sent.at(-1), /line 0\r\n/)
})

test('on read-only files (NodeFS) the shell reads as ever, and a write says the file system is read-only', async () => {
  const t = terminalOn({ 'package.json': '{"name":"app"}', 'src/a.js': 'one' }, { readOnly: true })
  await t.type('ls src')
  await t.type('cat src/a.js')
  await t.type('touch b.js')
  await t.type('echo two > src/a.js')
  const screen = t.screen()
  assert.match(screen, /a\.js/)
  assert.match(screen, /one/)
  assert.match(screen, /touch: .*read-only file system/i)
  assert.equal(new TextDecoder().decode(t.transport.send('read', '/src/a.js').body), 'one')
  assert.deepEqual(t.changes, [])
})
