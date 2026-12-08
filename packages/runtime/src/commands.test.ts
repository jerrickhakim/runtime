import { expect, test } from 'bun:test'
import { binScript, commandEnv, devScript, resolveCommand, runPlan } from './commands.ts'
import { RuntimeError } from './errors.ts'

const refused = (run: () => unknown, message: RegExp) => {
  expect(run).toThrow(RuntimeError)
  expect(run).toThrow(message)
}

test('next dev, directly or through a package script, with the flags the runtime honours', () => {
  expect(resolveCommand('next', ['dev'], undefined)).toEqual({ kind: 'next-dev', port: 3000 })
  expect(resolveCommand('npx', ['next', 'dev', '-p', '4000'], undefined)).toEqual({ kind: 'next-dev', port: 4000 })
  expect(resolveCommand('npm', ['run', 'dev'], { dev: 'next dev --webpack --port=5000' })).toEqual({ kind: 'next-dev', port: 5000 })
  expect(resolveCommand('bun', ['run', 'dev'], { dev: 'next dev -H 0.0.0.0' })).toEqual({ kind: 'next-dev', port: 3000 })
})

test('bare `next` is `next dev`, as Next runs its default command (vercel/nextjs-portfolio-starter)', () => {
  expect(resolveCommand('npm', ['run', 'dev'], { dev: 'next' })).toEqual({ kind: 'next-dev', port: 3000 })
  expect(resolveCommand('next', ['-p', '4000'], undefined)).toEqual({ kind: 'next-dev', port: 4000 })
  refused(() => resolveCommand('npm', ['run', 'dev'], { dev: 'next start' }), /runs `next dev`/)
  refused(() => resolveCommand('npm', ['run', 'dev'], { dev: 'next ./site' }), /runs `next dev`/)
})

test('variables before the command, also through cross-env, with $PWD as the folder it runs in', () => {
  // timlrx/tailwind-nextjs-starter-blog's dev script.
  const blog = resolveCommand('yarn', ['run', 'dev'], { dev: 'cross-env INIT_CWD=$PWD next dev' })
  expect(blog).toEqual({ kind: 'next-dev', port: 3000, env: { INIT_CWD: '$PWD' } })
  expect(commandEnv(blog, '/')).toEqual({ INIT_CWD: '/' })
  expect(commandEnv(blog, '/project/site')).toEqual({ INIT_CWD: '/project/site' })
  expect(resolveCommand('npm', ['run', 'dev'], { dev: 'NODE_OPTIONS="--inspect --x" DEBUG=app:* node server.js' }))
    .toEqual({ kind: 'node', script: 'server.js', args: [], env: { NODE_OPTIONS: '--inspect --x', DEBUG: 'app:*' } })
  expect(resolveCommand('npm', ['run', 'dev'], { dev: 'npx cross-env A=1 B="${PWD}/data" vite --port 5173' }))
    .toEqual({ kind: 'bin', name: 'vite', args: ['--port', '5173'], env: { A: '1', B: '$PWD/data' } })
  expect(resolveCommand('npm', ['run', 'dev'], { dev: "next dev -H 'local host'" })).toEqual({ kind: 'next-dev', port: 3000 })
  expect(commandEnv({ kind: 'next-dev', port: 3000 }, '/')).toEqual({})
})

test('the shell syntax around variables stays refused', () => {
  for (const dev of ['cross-env A=$HOME next dev', 'A=$(pwd) next dev', 'A=`pwd` next dev', 'A="$PWD $USER" next dev',
    "A='$PWD' next dev", 'A=1 next dev | tee log', 'A=1 && next dev', 'A="unclosed next dev', 'A=a\\b next dev',
    'cross-env-shell A=1 next dev']) {
    expect(() => resolveCommand('npm', ['run', 'dev'], { dev })).toThrow(RuntimeError)
  }
  refused(() => resolveCommand('npm', ['run', 'dev'], { dev: 'next dev $PWD' }), /\$PWD only in the variables before the command/)
  refused(() => resolveCommand('npm', ['run', 'dev'], { dev: 'A=$HOME next dev' }), /needs a shell.*\(\$HOME\)/)
  refused(() => resolveCommand('npm', ['run', 'setup'], { setup: 'CI=1 npm install' }), /doesn't set variables for an install/)
})

test('a package command keeps its variables when it resolves to its script', async () => {
  const read = async () => ({ bin: { vite: 'bin/vite.js' } })
  expect(await runPlan({ kind: 'bin', name: 'vite', args: [], env: { A: '1' } }, undefined, read))
    .toEqual({ kind: 'node', script: '/node_modules/vite/bin/vite.js', args: [], env: { A: '1' } })
})

test('--turbopack is dropped with a note, as the runtime compiles with webpack', () => {
  const plan = resolveCommand('pnpm', ['run', 'dev'], { dev: 'next dev --turbopack -p 4000' })
  expect(plan).toMatchObject({ kind: 'next-dev', port: 4000 })
  expect(plan.kind === 'next-dev' && plan.note).toMatch(/not Turbopack, so --turbopack is dropped/)
  expect(resolveCommand('next', ['dev', '--turbo'], undefined)).toMatchObject({ note: expect.stringMatching(/--turbo is dropped/) })
})

test('node runs a file with its arguments; an installed package\'s command resolves through its bin', () => {
  expect(resolveCommand('npm', ['run', 'dev'], { dev: 'node src/index.ts --verbose' })).toEqual({ kind: 'node', script: 'src/index.ts', args: ['--verbose'] })
  expect(resolveCommand('npm', ['run', 'dev'], { dev: 'vite --port 5173' })).toEqual({ kind: 'bin', name: 'vite', args: ['--port', '5173'] })
  expect(resolveCommand('npx', ['tsx', 'server.ts'], undefined)).toEqual({ kind: 'bin', name: 'tsx', args: ['server.ts'] })
  expect(binScript('vite', 'vite', { vite: 'bin/vite.js' })).toBe('/node_modules/vite/bin/vite.js')
  expect(binScript('tsx', 'tsx', './dist/cli.mjs')).toBe('/node_modules/tsx/dist/cli.mjs')
  refused(() => binScript('nope', 'pkg', { other: 'x.js' }), /has no "nope" command/)
})

test('portless is unwrapped to the command it runs, as the app chooses the port', () => {
  expect(resolveCommand('npm', ['run', 'dev'], { dev: 'portless owner next dev' })).toEqual({ kind: 'next-dev', port: 3000 })
  expect(resolveCommand('npm', ['run', 'dev'], { dev: 'portless run vite' })).toEqual({ kind: 'bin', name: 'vite', args: [] })
  expect(resolveCommand('npm', ['run', 'dev'], { dev: 'portless owner next dev --turbopack' })).toMatchObject({ kind: 'next-dev', port: 3000 })
  refused(() => resolveCommand('npm', ['run', 'dev'], { dev: 'portless list' }), /portless <name> <command>/)
  refused(() => resolveCommand('npm', ['run', 'dev'], { dev: 'portless proxy start' }), /portless <name> <command>/)
})

test('installs follow the lockfile, under any package manager\'s name for it', () => {
  for (const [command, args] of [['npm', ['install']], ['npm', ['i']], ['npm', ['ci']], ['bun', ['install', '--frozen-lockfile']],
    ['pnpm', ['install']], ['yarn', []], ['yarn', ['install', '--immutable']]] as const) {
    expect(resolveCommand(command, [...args], undefined)).toEqual({ kind: 'install' })
  }
})

test('an install that names packages adds them to package.json first, devDependencies with -D', () => {
  expect(resolveCommand('npm', ['install', '--save-dev', 'typescript', '@types/react'], undefined)).toEqual(
    { kind: 'install', add: { packages: [{ name: 'typescript' }, { name: '@types/react' }], dev: true } })
  expect(resolveCommand('npm', ['i', 'express@^4.21.0', '@scope/pkg@2'], undefined)).toEqual(
    { kind: 'install', add: { packages: [{ name: 'express', range: '^4.21.0' }, { name: '@scope/pkg', range: '2' }], dev: false } })
  for (const [command, args] of [['yarn', ['add', '--dev', 'zod']], ['pnpm', ['add', '-D', 'zod']], ['bun', ['add', '-D', 'zod']]] as const) {
    expect(resolveCommand(command, [...args], undefined)).toEqual({ kind: 'install', add: { packages: [{ name: 'zod' }], dev: true } })
  }
  refused(() => resolveCommand('npm', ['install', '-g', 'zod'], undefined), /doesn't take -g for an install/)
  refused(() => resolveCommand('npm', ['install', 'github:user/repo'], undefined), /adds registry packages/)
  refused(() => resolveCommand('yarn', ['add'], undefined), /name the packages to add/)
})

test('node -e and -p run their code, with the arguments after it', () => {
  expect(resolveCommand('node', ['-e', 'console.log(1)', 'a'], undefined))
    .toEqual({ kind: 'node', script: '[eval]', eval: 'console.log(1)', print: false, args: ['a'] })
  expect(resolveCommand('node', ['-p', '1 + 1'], undefined)).toEqual({ kind: 'node', script: '[eval]', eval: '1 + 1', print: true, args: [] })
})

test('anything else is refused, never ignored', () => {
  refused(() => resolveCommand('npm', ['publish'], {}), /runs `npm install`, `npm add` and `npm run <script>`/)
  refused(() => resolveCommand('npm', ['run', 'dev'], {}), /no "dev" script/)
  refused(() => resolveCommand('npm', ['run', 'dev'], { dev: 'next build' }), /runs `next dev`/)
  refused(() => resolveCommand('npm', ['run', 'dev'], { dev: 'next dev && echo hi' }), /needs a shell/)
  refused(() => resolveCommand('node', ['--watch', 'src/index.js'], undefined), /without Node's flags \(--watch\)/)
  refused(() => resolveCommand('next', ['dev', '--experimental-https'], undefined), /doesn't support --experimental-https/)
  refused(() => resolveCommand('next', ['dev', '-p', 'x'], undefined), /isn't a port/)
})

test('a package\'s command runs its bin script, found by its own name or through a direct dependency', async () => {
  const installed: Record<string, Record<string, unknown>> = {
    '/node_modules/vite/package.json': { bin: { vite: 'bin/vite.js' } },
    '/node_modules/@react-router/dev/package.json': { bin: { 'react-router': './bin.js' } },
  }
  const read = async (path: string) => installed[path]
  expect(await runPlan({ kind: 'bin', name: 'vite', args: ['--port', '5173'] }, undefined, read))
    .toEqual({ kind: 'node', script: '/node_modules/vite/bin/vite.js', args: ['--port', '5173'] })
  expect(await runPlan({ kind: 'bin', name: 'react-router', args: ['dev'] }, { devDependencies: { '@react-router/dev': '8' } }, read))
    .toEqual({ kind: 'node', script: '/node_modules/@react-router/dev/bin.js', args: ['dev'] })
  expect(await runPlan({ kind: 'next-dev', port: 3000 }, undefined, read)).toEqual({ kind: 'next-dev', port: 3000 })
  await expect(runPlan({ kind: 'bin', name: 'hono', args: [] }, {}, read)).rejects.toThrow(/No installed package has a hono command/)
})

test("the dev server's script: dev, else Gatsby's develop, else start (Eleventy's)", () => {
  expect(devScript({ dev: 'vite', start: 'node server.js' })).toBe('dev')
  expect(devScript({ develop: 'gatsby develop', start: 'gatsby develop' })).toBe('develop')
  expect(devScript({ start: 'npx @11ty/eleventy --serve' })).toBe('start')
  expect(devScript({ build: 'tsc' })).toBeUndefined()
  expect(devScript(undefined)).toBeUndefined()
})

test("npx of a package name runs its command, as npx does (Eleventy's `npx @11ty/eleventy --serve`)", async () => {
  const read = async (path: string) => (path === '/node_modules/@11ty/eleventy/package.json' ? { bin: { eleventy: 'cmd.cjs' } } : undefined)
  expect(await runPlan({ kind: 'bin', name: '@11ty/eleventy', args: ['--serve'] }, {}, read))
    .toEqual({ kind: 'node', script: '/node_modules/@11ty/eleventy/cmd.cjs', args: ['--serve'] })
})
