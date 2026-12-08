// The commands a session runs, and what runs for each. A documented subset, not a shell:
// - `node <file> [args]`: the file, as Node runs it (TypeScript too, as Node 22 strips types);
// - `next dev [--webpack] [-p|--port <n>] [-H|--hostname <host>]`, or bare `next` (its default command): Next's dev
//   server, which the runtime starts
//   itself, compiling with webpack and SWC's WebAssembly build; `--turbopack` is dropped, with a note saying so, so a
//   script written for a computer runs as it is;
// - `<bin> [args]`, also through `npx`: an installed package's command (its package.json `bin`), run with Node;
// - `<npm|pnpm|yarn|bun> install` (`i`, `npm ci`, bare `yarn`): the packages the lockfile lists (without one,
//   package.json's ranges resolved from the registry), installed in the session (install.js on the runtime's side);
// - `npm install <name[@range]>…` (`i`, `add`), `pnpm|yarn|bun add <name>…`, with `-D` (`--save-dev`, `--dev`) for
//   devDependencies: the packages added to package.json (`add`), then installed as above;
// - `<npm|pnpm|yarn|bun> run <script>`: package.json's script, which must be one of the above;
// - `portless <name> <command>`, `portless run <command>`: the command, as the app gives the port;
// - `NAME=value … <command>`, also through `cross-env`: the command with those variables (`env`). A value may be
//   quoted and may hold `$PWD` (`${PWD}`), the folder the command runs in, which `commandEnv` fills in.
// Other shell syntax (pipes, `&&`, other variables, substitutions) and Node's own flags fail with
// `unsupported-command`, as does anything that can't be resolved.
import { RuntimeError } from './errors.js'

export type Plan =
  /** `add`, packages to put in package.json first: each name with its range, if the command gave one. */
  | { kind: 'install'; add?: { packages: Array<{ name: string; range?: string }>; dev: boolean } }
  /** `note` is what the runtime changed about the command, to say before it runs (a dropped `--turbopack`). */
  | { kind: 'next-dev'; port: number; note?: string; env?: Variables }
  | { kind: 'node'; script: string; args: string[]; env?: Variables; eval?: string; print?: boolean }
  /** An installed package's command, to resolve through its package.json `bin`. */
  | { kind: 'bin'; name: string; args: string[]; env?: Variables }

/** The variables a command line sets before its command, as written: `$PWD` stays for `commandEnv`. */
export type Variables = Record<string, string>

const packageManagers = new Set(['npm', 'pnpm', 'yarn', 'bun'])
const EVAL_FLAGS = new Set(['-e', '--eval', '-p', '--print', '-pe', '-ep'])
// Flags of an install that change nothing here: the lockfile is followed exactly either way.
const installFlags = new Set(['--frozen-lockfile', '--immutable', '--prefer-offline', '--no-audit', '--no-fund', '--silent'])
// An added package's place: devDependencies (`-D` and its spellings), or dependencies, as `--save` and npm's default
// put it. `--save-exact` and `--legacy-peer-deps` change nothing here.
const devFlags = new Set(['-D', '--save-dev', '--dev'])
const saveFlags = new Set(['-S', '--save', '--save-prod', '-P', '-E', '--save-exact', '--exact', '--legacy-peer-deps'])

// `name` or `name@range` (`@scope/name@range`), as a registry package: git, file: and URL specs aren't installed here.
function packageSpec(word: string, described: string) {
  const at = word.indexOf('@', 1)
  const name = at === -1 ? word : word.slice(0, at)
  const range = at === -1 ? undefined : word.slice(at + 1)
  if (!/^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i.test(name) || range?.includes(':') || range === '') {
    throw new RuntimeError('unsupported-command', `${described}: the runtime adds registry packages (name or name@range), not ${word}`)
  }
  return range === undefined ? { name } : { name, range }
}

/** What `command args` runs; `scripts` is package.json's, when the command names one. */
export function resolveCommand(command: string, args: string[], scripts: Record<string, string> | undefined): Plan {
  // `node -e <code>`'s code is one argument already, which a shell's split of the line would break at its first `(`.
  if (command === 'node' && EVAL_FLAGS.has(args[0] ?? '')) return resolveWords([command, ...args], [command, ...args].join(' '))
  const line = [command, ...args].join(' ')
  if (packageManagers.has(command) && args[0] === 'run' && args.length === 2) {
    const name = args[1]!
    const script = scripts?.[name]
    if (script === undefined) throw new RuntimeError('unsupported-command', `package.json has no "${name}" script`)
    return resolveLine(script, `${line} ("${script}")`)
  }
  return resolveLine(line, line)
}

function resolveLine(line: string, described: string): Plan {
  const { words, env } = assignments(splitWords(line, described), described)
  const plan = resolveWords(words, described)
  if (!Object.keys(env).length) return plan
  if (plan.kind === 'install') throw new RuntimeError('unsupported-command', `${described}: the runtime doesn't set variables for an install`)
  return { ...plan, env: { ...plan.env, ...env } }
}

function resolveWords(words: string[], described: string): Plan {
  if (words[0] === 'npx') words = words.slice(1)
  if (words[0] === 'portless') return portless(words.slice(1), described)
  const [command, ...rest] = words
  if (command === undefined) throw new RuntimeError('unsupported-command', 'No command to run')
  if (command === 'cross-env-shell') throw new RuntimeError('unsupported-command', `${described}: cross-env-shell runs its command in a shell, which the runtime doesn't have`)
  if (command === 'next' && rest[0] === 'dev') return nextDev(rest.slice(1), described)
  // `next` alone runs its default command, `dev`, with the flags after it.
  if (command === 'next' && (rest[0] === undefined || rest[0].startsWith('-'))) return nextDev(rest, described)
  if (command === 'next') throw new RuntimeError('unsupported-command', `${described}: of Next's commands, the runtime runs \`next dev\``)
  if (command === 'node') {
    // `node -e <code> [args]`, and -p, which prints what the code comes to: the code runs as Node's [eval].
    if (EVAL_FLAGS.has(rest[0] ?? '')) {
      return { kind: 'node', script: '[eval]', eval: rest[1] ?? '', print: rest[0] !== '-e' && rest[0] !== '--eval', args: rest.slice(2) }
    }
    const flag = rest.find((word) => word.startsWith('-'))
    if (rest[0] === undefined || rest[0].startsWith('-')) {
      throw new RuntimeError('unsupported-command', `${described}: the runtime runs \`node <file>\`${flag ? `, without Node's flags (${flag})` : ''}`)
    }
    return { kind: 'node', script: rest[0], args: rest.slice(1) }
  }
  if (packageManagers.has(command) && (['install', 'i', 'ci', 'add'].includes(rest[0] ?? '') || (command === 'yarn' && rest.length === 0))) {
    const words = rest.slice(rest.length ? 1 : 0).filter((word) => !installFlags.has(word))
    const dev = words.some((word) => devFlags.has(word))
    const unknown = words.find((word) => word.startsWith('-') && !devFlags.has(word) && !saveFlags.has(word))
    if (unknown) throw new RuntimeError('unsupported-command', `${described}: the runtime doesn't take ${unknown} for an install`)
    const names = words.filter((word) => !word.startsWith('-'))
    if (!names.length) {
      if (rest[0] === 'add') throw new RuntimeError('unsupported-command', `${described}: name the packages to add`)
      return { kind: 'install' }
    }
    if (rest[0] === 'ci') throw new RuntimeError('unsupported-command', `${described}: \`npm ci\` installs the lockfile; it adds no packages`)
    return { kind: 'install', add: { packages: names.map((name) => packageSpec(name, described)), dev } }
  }
  if (packageManagers.has(command)) {
    throw new RuntimeError('unsupported-command', `${described}: of the package managers' commands, the runtime runs \`${command} install\`, \`${command} add\` and \`${command} run <script>\``)
  }
  if (!/^[@a-z0-9][\w./-]*$/i.test(command)) throw new RuntimeError('unsupported-command', `${described}: "${command}" isn't a command`)
  return { kind: 'bin', name: command, args: rest }
}

// `portless <name> <command>` (or `portless run <command>`, naming it after package.json) gives a dev server a
// `<name>.localhost` URL on a port of its choosing. The app chooses the port here, so the command runs as it is.
function portless(words: string[], described: string): Plan {
  const command = words.slice(1) // after the name, or after `run`
  if (words[0] === undefined || words[0].startsWith('-') || words[0] === 'proxy' || command.length === 0) {
    throw new RuntimeError('unsupported-command', `${described}: the runtime runs \`portless <name> <command>\` as its command, without portless's own flags or subcommands`)
  }
  return resolveWords(command, described)
}

// A word may be quoted as a shell reads it: '…' as written (without a `$`), "…" with `$PWD` filled in. `$PWD` and
// `${PWD}` are marked with a NUL, so only the assignments before the command may hold them. Anything else a shell would
// act on (`| & ; < > ( )`, a backtick, a backslash, another variable) is refused, never passed on.
const PWD = '\0PWD'
function splitWords(line: string, described: string): string[] {
  const words: string[] = []
  let word: string | null = null
  const needsShell = (what: string) => new RuntimeError('unsupported-command', `${described} needs a shell, which the runtime doesn't have (${what})`)
  for (let at = 0; at < line.length; at++) {
    const char = line[at]!
    if (/\s/.test(char)) {
      if (word !== null) words.push(word)
      word = null
      continue
    }
    word ??= ''
    if (char === "'" || char === '"') {
      const end = line.indexOf(char, at + 1)
      if (end < 0) throw needsShell(`an unclosed ${char}`)
      const quoted = line.slice(at + 1, end)
      if (char === '"' && /[`\\]/.test(quoted)) throw needsShell(quoted)
      // '$PWD' is the text itself to a shell; here it would be filled in, so it's refused instead.
      if (char === "'" && quoted.includes('$')) throw needsShell(`'${quoted}'`)
      word += char === '"' ? variables(quoted, needsShell) : quoted
      at = end
    } else if (char === '$') {
      const variable = /^\$(?:PWD\b|\{PWD\})/.exec(line.slice(at))
      if (!variable) throw needsShell(line.slice(at).split(/\s/)[0]!)
      word += PWD
      at += variable[0].length - 1
    } else if (/[|&;<>()`\\]/.test(char)) {
      throw needsShell(char)
    } else {
      word += char
    }
  }
  if (word !== null) words.push(word)
  return words
}

function variables(text: string, needsShell: (what: string) => Error): string {
  return text.replace(/\$(?:PWD\b|\{PWD\}|(\S*))/g, (match, other: string | undefined) => {
    if (other !== undefined) throw needsShell(match)
    return PWD
  })
}

// The `NAME=value` words before the command, and after `cross-env` (which sets them on every platform).
// `cross-env-shell` runs its command in a shell, so it isn't unwrapped.
function assignments(words: string[], described: string): { words: string[]; env: Variables } {
  const env: Variables = {}
  let at = 0
  for (;;) {
    const assignment = /^([A-Za-z_][A-Za-z0-9_]*)=([^]*)$/.exec(words[at] ?? '')
    if (assignment) {
      env[assignment[1]!] = assignment[2]!.replaceAll(PWD, '$PWD')
      at++
    } else if (words[at] === 'cross-env' || (words[at] === 'npx' && words[at + 1] === 'cross-env')) {
      at += words[at] === 'npx' ? 2 : 1
    } else {
      break
    }
  }
  const rest = words.slice(at)
  const marked = rest.find((word) => word.includes(PWD))
  if (marked !== undefined) {
    throw new RuntimeError('unsupported-command', `${described}: the runtime fills in $PWD only in the variables before the command`)
  }
  return { words: rest, env }
}

/** The variables `plan` sets, with `$PWD` as `cwd`, the folder its process runs in. */
export function commandEnv(plan: Plan, cwd: string): Variables {
  if (plan.kind === 'install' || !plan.env) return {}
  return Object.fromEntries(Object.entries(plan.env).map(([name, value]) => [name, value.replaceAll('$PWD', cwd)]))
}

function nextDev(flags: string[], described: string): Plan {
  let port = 3000
  let note: string | undefined
  for (let index = 0; index < flags.length; index++) {
    const word = flags[index]!
    if (word === '--webpack') continue
    if (word === '--turbopack' || word === '--turbo') {
      note = `${described}: the runtime compiles with webpack and SWC's WebAssembly build, not Turbopack, so ${word} is dropped`
      continue
    }
    if (word === '-p' || word === '--port' || word === '-H' || word === '--hostname') {
      const value = flags[++index]
      if (value === undefined) throw new RuntimeError('unsupported-command', `${described}: ${word} needs a value`)
      if (word === '-p' || word === '--port') port = parsePort(value, described)
      continue
    }
    const inline = /^--port=(.+)$/.exec(word)
    if (inline) {
      port = parsePort(inline[1]!, described)
      continue
    }
    throw new RuntimeError('unsupported-command', `${described}: the runtime doesn't support ${word}`)
  }
  return note ? { kind: 'next-dev', port, note } : { kind: 'next-dev', port }
}

function parsePort(value: string, described: string): number {
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new RuntimeError('unsupported-command', `${described}: "${value}" isn't a port`)
  return port
}

/** The script a package's command runs: `bin` is its package.json's, `name` the command. */
export function binScript(name: string, packageName: string, bin: unknown): string {
  const relative = typeof bin === 'string' ? bin : bin && typeof bin === 'object' ? (bin as Record<string, unknown>)[name] : undefined
  if (typeof relative !== 'string') throw new RuntimeError('unsupported-command', `${packageName} has no "${name}" command`)
  return `/node_modules/${packageName}/${relative.replace(/^\.\//, '')}`
}

/** What the worker runs for `plan`: a package's command becomes its script, run with Node. As npm fills
 * node_modules/.bin, the command comes from the package of the same name (vite, tsx) or any the project depends on
 * directly (react-router, from @react-router/dev). `packageJSON` reads one, undefined when it's missing. */
export async function runPlan(plan: Plan, manifest: Record<string, unknown> | undefined,
  packageJSON: (path: string) => Promise<Record<string, unknown> | undefined>): Promise<Exclude<Plan, { kind: 'bin' }>> {
  if (plan.kind !== 'bin') return plan
  const direct = ['dependencies', 'devDependencies', 'optionalDependencies']
    .flatMap((field) => Object.keys((manifest?.[field] as Record<string, string> | undefined) ?? {}))
  const run = (command: string, name: string, bin: unknown) =>
    ({ kind: 'node' as const, script: binScript(command, name, bin), args: plan.args, ...(plan.env ? { env: plan.env } : {}) })
  for (const name of [plan.name, ...direct.filter((one) => one !== plan.name)]) {
    const found = await packageJSON(`/node_modules/${name}/package.json`)
    const bin = found?.bin
    const unscoped = name.slice(name.lastIndexOf('/') + 1)
    if (typeof bin === 'string' ? unscoped === plan.name : bin && typeof bin === 'object' && plan.name in bin) return run(plan.name, name, bin)
    // A package named instead of a command (`npx @11ty/eleventy`), as npx takes it: its only command, or the one
    // named as the package is without its scope.
    if (name === plan.name && bin && typeof bin === 'object') {
      const commands = Object.keys(bin)
      const command = commands.length === 1 ? commands[0] : commands.find((one) => one === unscoped)
      if (command) return run(command, name, bin)
    }
    if (name === plan.name && typeof bin === 'string') return run(unscoped, name, bin)
  }
  throw new RuntimeError('unsupported-command', `No installed package has a ${plan.name} command; run its file with \`node node_modules/<package>/<file>\``)
}

/**
 * The script that runs a project's dev server, as online editors pick it: `dev`, else Gatsby's `develop`, else `start`
 * (Eleventy's `eleventy --serve`). Undefined when package.json has none of them.
 */
export function devScript(scripts: Record<string, string> | undefined): string | undefined {
  return ['dev', 'develop', 'start'].find((name) => typeof scripts?.[name] === 'string')
}
