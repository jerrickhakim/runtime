import { expect, test } from 'bun:test'
import { Channel } from './channel.ts'
import { FSError, RuntimeError } from './errors.ts'
import { createSession } from './session.ts'

type Plan = { kind: 'install'; code?: number } | { kind: 'next-dev' | 'node'; port?: number; fails?: boolean; exitWith?: number }

// A session page over a real MessageChannel, answering as session.js does with host.js's page functions: `spawn`
// says the command resolved (the `spawn` event), then answers; `fs` works on files kept here and reports changes.
function fakePage(files: Record<string, string> = {}, plans: Record<string, Plan | 'unsupported'> = {}, { readOnly = false, shared = true } = {}) {
  const { port1, port2 } = new MessageChannel()
  const calls: string[] = []
  const encoder = new TextEncoder()
  const event = (name: string, detail: unknown) => port2.postMessage({ type: 'event', event: name, detail })
  const isFolder = (path: string) => Object.keys(files).some((key) => key.startsWith(`${path}/`))
  port2.onmessage = ({ data }) => {
    calls.push(data.type === 'fs' ? `fs:${data.op}` : data.type)
    const done = (result?: unknown) => port2.postMessage({ type: 'done', id: data.id, result })
    const fail = (error: string, code?: string) => port2.postMessage({ type: 'done', id: data.id, error, code })
    if (data.type === 'spawn') {
      const plan = plans[[data.name, ...data.args].join(' ')]
      if (!plan || plan === 'unsupported') return fail(`${data.name} isn't a command the runtime runs`, 'unsupported-command')
      event('spawn', { kind: plan.kind })
      if (plan.kind === 'install') {
        event('log', 'log: Installing 5 packages from bun.lock')
        return done({ code: plan.code ?? 0 })
      }
      event('log', 'log: Starting Next.js in /')
      event('log', 'log: lifecycle {"phase":"x"}')
      event('log', 'warn: ⚠ a warning')
      if (plan.exitWith !== undefined) event('exit', plan.exitWith)
      return plan.fails ? fail('Next.js did not start') : done({ seconds: 1, port: plan.port ?? 3000 })
    }
    if (data.type === 'fs') {
      const { op, path, options } = data
      if (readOnly && !['readFile', 'stat', 'readdir'].includes(op)) return fail(`change ${path} on disk`, 'EROFS')
      if (op === 'readFile') return path in files ? done(encoder.encode(files[path])) : fail(`ENOENT: ${path}`, 'ENOENT')
      if (op === 'stat') {
        if (path in files) return done({ kind: 'file', size: files[path]!.length, modified: 1000 })
        return isFolder(path) || path === '/' ? done({ kind: 'directory', size: 64, modified: 1000 }) : fail(`ENOENT: ${path}`, 'ENOENT')
      }
      if (op === 'readdir') {
        const prefix = path === '/' ? '/' : `${path}/`
        const names = new Set(Object.keys(files).filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length).split('/')[0]!))
        return done([...names].sort().map((name) => ({ name, path: `${prefix}${name}`.slice(1), kind: `${prefix}${name}` in files ? 'file' : 'directory' })))
      }
      if (op === 'writeFile') {
        const created = !(path in files)
        files[path] = typeof options.contents === 'string' ? options.contents : new TextDecoder().decode(options.contents)
        event('change', [{ kind: created ? 'created' : 'modified', path }])
        return done({ count: 1, ms: 1 })
      }
      if (op === 'rm') {
        if (!(path in files) && !isFolder(path)) return fail(`ENOENT: ${path}`, 'ENOENT')
        if (isFolder(path) && !options.recursive) return fail(`ENOTEMPTY: ${path}`, 'ENOTEMPTY')
        for (const key of Object.keys(files)) if (key === path || key.startsWith(`${path}/`)) delete files[key]
        event('change', [{ kind: 'deleted', path }])
        return done({ count: 1, ms: 1 })
      }
      if (op === 'rename') {
        files[options.to] = files[path]!
        delete files[path]
        return done({ count: 1, ms: 1 })
      }
      return done({ count: 0, ms: 0 })
    }
    // As host.js's repogoExec: the process takes the session's id, and its first lines come before the answer.
    // `quick` ones exit with 3; `broken` ones print a line, then their worker fails before they run.
    if (data.type === 'exec') {
      if (!shared) return fail("The session's files aren't shared", 'unsupported-operation')
      const id = data.process
      const line = [data.name, ...data.args].join(' ')
      if (line.includes('broken')) {
        event('processOutput', { id, line: 'log: loading' })
        return fail('The process worker failed', 'process-crashed')
      }
      event('processOutput', { id, line: `log: ${line} in ${data.directory} with A=${data.env.A}` })
      event('processOutput', { id, line: 'warn: careful' })
      done({ id, kind: 'node' })
      if (line.includes('quick')) setTimeout(() => event('processExit', { id, code: 3 }), 5)
      return
    }
    if (data.type === 'kill') {
      event('processExit', { id: data.process, code: 143 })
      return done()
    }
    // As host.js's repogoTerminal*: the prompt comes before the answer, a line typed is echoed and answered, `exit`
    // ends it with `exitWith`'s code, and close ends it with 0 before it answers.
    if (data.type === 'terminalOpen') {
      if (!shared) return fail("A terminal needs the session's files shared", 'unsupported-operation')
      calls.push(`env ${JSON.stringify(data.options.env)} ${data.options.cols}x${data.options.rows}`)
      event('terminalOutput', { id: data.terminal, data: '~ $ ' })
      return done()
    }
    if (data.type === 'terminalInput') {
      if (data.data === 'exit 4\r') event('terminalExit', { id: data.terminal, code: 4 })
      else event('terminalOutput', { id: data.terminal, data: `${data.data}\nran\r\n~ $ ` })
      return done()
    }
    if (data.type === 'terminalClose') {
      event('terminalExit', { id: data.terminal, code: 0 })
      return done()
    }
    done()
  }
  return { port: port1, calls, files }
}

async function lines(stream: ReadableStream<string>, count: number) {
  const reader = stream.getReader()
  const read: string[] = []
  while (read.length < count) {
    const { value, done } = await reader.read()
    if (done) break
    read.push(value)
  }
  reader.releaseLock()
  return read
}

function setup(released = { count: 0 }) {
  return { origin: 'http://site.localhost:3000', env: { A: '1' }, cwd: '/', release: () => { released.count++ } }
}

test('npm run dev goes to the page as typed, streams its console and reports the server', async () => {
  const page = fakePage({}, { 'npm run dev': { kind: 'next-dev', port: 4000 } })
  const session = createSession(new Channel(page.port), setup())
  const ready = new Promise((resolve) => session.on('server-ready', resolve))
  const logged: string[] = []
  session.on('log', ({ line }) => logged.push(line))
  const process = await session.spawn('npm', ['run', 'dev'])
  expect(await ready).toEqual({ processId: process.id, port: 4000, url: 'http://site.localhost:3000/' })
  expect(logged).toContain('log: lifecycle {"phase":"x"}')
  expect(await lines(process.stdout, 1)).toEqual(['Starting Next.js in /\n'])
  expect(await lines(process.stderr, 1)).toEqual(['⚠ a warning\n'])
  await expect(session.spawn('npm', ['run', 'dev'])).rejects.toThrow(/running a process/)
  expect(page.calls).toEqual(['spawn'])
})

test('a start that fails ends the process with 1 and says why on stderr', async () => {
  const session = createSession(new Channel(fakePage({}, { 'npm run dev': { kind: 'next-dev', fails: true } }).port), setup())
  const process = await session.spawn('npm', ['run', 'dev'])
  expect(await process.exited).toBe(1)
  expect((await lines(process.stderr, 5)).at(-1)).toBe('Next.js did not start\n')
})

test('npm install runs as a process of its own, and the dev server after it', async () => {
  const page = fakePage({}, { 'npm install': { kind: 'install' }, 'npm run dev': { kind: 'node', port: 8787 } })
  const session = createSession(new Channel(page.port), setup())
  const install = await session.spawn('npm', ['install'])
  expect(await lines(install.stdout, 1)).toEqual(['Installing 5 packages from bun.lock\n'])
  expect(await install.exited).toBe(0)
  const ready = new Promise((resolve) => session.on('server-ready', resolve))
  await session.spawn('npm', ['run', 'dev'])
  expect(await ready).toMatchObject({ port: 8787 })
})

test('a failed install exits with its code; the session can still run something after', async () => {
  const session = createSession(new Channel(fakePage({}, { 'bun install': { kind: 'install', code: 1 }, 'node server.js': { kind: 'node' } }).port), setup())
  expect(await (await session.spawn('bun', ['install'])).exited).toBe(1)
  expect((await session.spawn('node', ['server.js'])).id).toBe(2)
})

test('a process that exits ends with its code', async () => {
  const session = createSession(new Channel(fakePage({}, { 'node script.js': { kind: 'node', exitWith: 3 } }).port), setup())
  expect(await (await session.spawn('node', ['script.js'])).exited).toBe(3)
})

test('a command the page refuses fails with its code before anything runs', async () => {
  const session = createSession(new Channel(fakePage({}, { 'npm run dev': 'unsupported' }).port), setup())
  await expect(session.spawn('npm', ['run', 'dev'])).rejects.toMatchObject({ code: 'unsupported-command' })
  expect((await session.spawn('npm', ['run', 'dev']).catch((error) => error)) instanceof RuntimeError).toBe(true)
})

test('fs reads, writes and lists by project path, with Node\'s codes', async () => {
  const page = fakePage({ '/package.json': '{"name":"app"}' })
  const session = createSession(new Channel(page.port), setup())
  await session.fs.writeFile('app/page.tsx', 'hello')
  expect(await session.fs.readFile('/app/page.tsx', 'utf8')).toBe('hello')
  expect(new TextDecoder().decode(await session.fs.readFile('app/page.tsx'))).toBe('hello')
  expect(await session.fs.readJSON('package.json')).toEqual({ name: 'app' })
  await session.fs.writeJSON('data.json', { a: 1 })
  expect(page.files['/data.json']).toBe('{\n  "a": 1\n}\n')
  expect(await session.fs.readdir('/')).toEqual([
    { name: 'app', path: 'app', kind: 'directory' },
    { name: 'data.json', path: 'data.json', kind: 'file' },
    { name: 'package.json', path: 'package.json', kind: 'file' },
  ])
  expect(await session.fs.stat('app/page.tsx')).toEqual({ kind: 'file', size: 5, modified: new Date(1000) })
  expect(await session.fs.exists('app/page.tsx')).toBe(true)
  expect(await session.fs.exists('nope.tsx')).toBe(false)
  await expect(session.fs.rm('app')).rejects.toMatchObject({ code: 'ENOTEMPTY' })
  await session.fs.rm('app', { recursive: true })
  const missing = await session.fs.readFile('app/page.tsx').catch((error) => error)
  expect(missing).toBeInstanceOf(FSError)
  expect(missing).toMatchObject({ code: 'ENOENT', path: 'app/page.tsx' })
  await session.fs.rename('data.json', 'moved.json')
  expect(Object.keys(page.files).sort()).toEqual(['/moved.json', '/package.json'])
})

test('a path outside the project is refused without asking the page', async () => {
  const page = fakePage()
  const session = createSession(new Channel(page.port), setup())
  await expect(session.fs.writeFile('../outside', 'x')).rejects.toMatchObject({ code: 'EACCES', path: '../outside' })
  await expect(session.fs.rm('/')).rejects.toMatchObject({ code: 'EACCES' })
  expect(page.calls).toEqual([])
})

test('files on NodeFS routes are read here and changed on disk', async () => {
  const session = createSession(new Channel(fakePage({ '/a.txt': 'disk' }, {}, { readOnly: true }).port), setup())
  expect(await session.fs.readFile('a.txt', 'utf8')).toBe('disk')
  await expect(session.fs.writeFile('a.txt', 'x')).rejects.toMatchObject({ code: 'unsupported-operation' })
})

test('watch hears the changes under its path, project-relative', async () => {
  const session = createSession(new Channel(fakePage().port), setup())
  const app: unknown[] = []
  const everything: unknown[] = []
  const stop = session.fs.watch('app', (change) => app.push(change))
  session.fs.watch('', (change) => everything.push(change))
  await session.fs.writeFile('app/page.tsx', 'a')
  await session.fs.writeFile('readme.md', 'b')
  stop()
  await session.fs.writeFile('app/page.tsx', 'c')
  expect(app).toEqual([{ kind: 'created', path: 'app/page.tsx' }])
  expect(everything).toEqual([
    { kind: 'created', path: 'app/page.tsx' },
    { kind: 'created', path: 'readme.md' },
    { kind: 'modified', path: 'app/page.tsx' },
  ])
})

test('bootstrap installs with the lockfile\'s package manager, then runs dev until it listens', async () => {
  const page = fakePage({ '/bun.lock': '{}' }, { 'bun install': { kind: 'install' }, 'bun run dev': { kind: 'next-dev', port: 3000 } })
  const session = createSession(new Channel(page.port), setup())
  const statuses: string[] = []
  const { install, dev, url } = await session.bootstrap({ onStatus: ({ status, detail }) => statuses.push(`${status}: ${detail}`) })
  expect(install).not.toBeNull()
  expect(dev.id).toBe(2)
  expect(url).toBe('http://site.localhost:3000/')
  expect(statuses).toEqual(['installing: bun install', 'installing: Installing 5 packages from bun.lock', 'starting: bun run dev',
    'starting: Starting Next.js in /', 'starting: ⚠ a warning', 'ready: http://site.localhost:3000/'])
})

test('bootstrap skips the install when node_modules exists, and a failed install stops it', async () => {
  const installed = fakePage({ '/node_modules/next/package.json': '{}' }, { 'npm run dev': { kind: 'next-dev' } })
  expect((await createSession(new Channel(installed.port), setup()).bootstrap()).install).toBeNull()
  expect(installed.calls.filter((call) => call === 'spawn')).toHaveLength(1)

  const failing = fakePage({}, { 'npm install': { kind: 'install', code: 1 } })
  await expect(createSession(new Channel(failing.port), setup()).bootstrap()).rejects.toMatchObject({ code: 'install-failed' })
})

test('bootstrap fails when the dev server exits before it listens', async () => {
  const page = fakePage({}, { 'npm run dev': { kind: 'node', exitWith: 1, fails: true } })
  await expect(createSession(new Channel(page.port), setup()).bootstrap({ install: false })).rejects.toMatchObject({ code: 'process-crashed' })
})

test('exec runs processes beside spawn\'s, several at once, each with its own output and end', async () => {
  const page = fakePage({}, { 'npm run dev': { kind: 'next-dev' } })
  const session = createSession(new Channel(page.port), setup())
  const server = await session.spawn('npm', ['run', 'dev'])
  const quick = await session.exec('node', ['quick.js'], { cwd: 'src' })
  const slow = await session.exec('node', ['slow.js'])
  expect(quick.id).not.toBe(slow.id)
  // The lines that came before the id did aren't lost.
  expect(await lines(quick.stdout, 1)).toEqual(['node quick.js in /src with A=1\n'])
  expect(await lines(quick.stderr, 1)).toEqual(['careful\n'])
  expect(await quick.exited).toBe(3)
  slow.kill()
  expect(await slow.exited).toBe(143)
  // spawn's process runs on, untouched.
  expect(await Promise.race([server.exited, Bun.sleep(20).then(() => 'running')])).toBe('running')
  expect(page.calls).toEqual(['spawn', 'exec', 'exec', 'kill'])
})

test('exec fails with the reason when its process ends before it runs, and later ones still run', async () => {
  const page = fakePage()
  const session = createSession(new Channel(page.port), setup())
  await expect(session.exec('node', ['broken.js'])).rejects.toMatchObject({ code: 'process-crashed', message: 'The process worker failed' })
  const next = await session.exec('node', ['quick.js'])
  expect(await lines(next.stdout, 1)).toEqual(['node quick.js in / with A=1\n'])
  expect(await next.exited).toBe(3)
})

test('exec says why when the session\'s files aren\'t shared', async () => {
  const session = createSession(new Channel(fakePage({}, {}, { shared: false }).port), setup())
  await expect(session.exec('node', ['a.js'])).rejects.toMatchObject({ code: 'unsupported-operation' })
})

test('a terminal shows the prompt, takes keys, and ends with exit\'s code', async () => {
  const page = fakePage()
  const session = createSession(new Channel(page.port), setup())
  const terminal = await session.openTerminal({ cols: 100, env: { B: '2' } })
  expect(page.calls).toContain('env {"A":"1","B":"2"} 100x24')
  terminal.write('ls\r')
  expect(await lines(terminal.output, 2)).toEqual(['~ $ ', 'ls\r\nran\r\n~ $ '])
  terminal.write('exit 4\r')
  expect(await terminal.exited).toBe(4)
  terminal.write('ignored\r')
  await terminal.close()
  expect(page.calls.filter((call) => call === 'terminalInput')).toHaveLength(2)
})

test('terminals close on their own, and all of them with the session', async () => {
  const session = createSession(new Channel(fakePage().port), setup())
  const one = await session.openTerminal()
  const two = await session.openTerminal()
  await one.close()
  expect(await one.exited).toBe(0)
  await session.dispose()
  expect(await two.exited).toBe(1)
  await expect(session.openTerminal()).rejects.toMatchObject({ code: 'disposed' })
})

test('a terminal says why when the session\'s files aren\'t shared', async () => {
  const session = createSession(new Channel(fakePage({}, {}, { shared: false }).port), setup())
  await expect(session.openTerminal()).rejects.toMatchObject({ code: 'unsupported-operation' })
})

test('dispose stops the worker, releases the page once, and every later call fails', async () => {
  const page = fakePage({}, { 'next dev': { kind: 'next-dev' } })
  const released = { count: 0 }
  const session = createSession(new Channel(page.port), setup(released))
  const process = await session.spawn('next', ['dev'])
  await session.dispose()
  await session.dispose()
  expect(released.count).toBe(1)
  expect(page.calls).toContain('stop')
  expect(await process.exited).toBe(143)
  await expect(session.fs.readFile('package.json')).rejects.toMatchObject({ code: 'disposed' })
})
