// The shell's commands that run on the Node runtime: node, the package managers, npx, and a project's own packages'
// commands (vite, next). Each runs as a process of its own beside the session's (host.js's exec processes), on the
// same files, so any number run at once and the dev server runs on throughout. Ctrl+C (the line's signal) ends only
// that process.
//
// Their output goes to the terminal as it comes rather than to the shell, which takes a command's output only once
// it ends: a server's would never show. So a runtime command can't be piped or redirected (`node a.js | grep`).
import { defineCommand } from 'just-bash'

/** The commands every project has: node, the package managers, and what runs a command of a package. */
export const RUNTIME_COMMANDS = ['node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'next', 'cross-env', 'portless']
// The shell's own variables, which aren't the command's: it runs in the project's folder, with the runtime's PATH.
const shellVariables = new Set(['HOME', 'PATH', 'PWD', 'OLDPWD'])

/** The names a project's packages' commands likely have (a package's command is usually its name): its unscoped dependencies. */
export function packageCommandNames(packageJson) {
  return Object.keys({ ...packageJson?.dependencies, ...packageJson?.devDependencies }).filter((name) => /^[a-z0-9][\w.-]*$/.test(name))
}

/**
 * Makes shell commands that run on the runtime, by name. `processes.run(command, { onLine, signal })` runs one
 * (worker.js); `serverRunning()` says whether the session's own dev server is up; `packageJson()` reads the
 * project's. The runtime says what it can't run (commands.ts in @repogo/runtime).
 */
export function runtimeCommands({ processes, mountPoint, serverRunning, packageJson }) {
  async function run(name, args, context) {
    if (context.cwd !== mountPoint && !context.cwd.startsWith(`${mountPoint}/`)) return failure(name, `runs in the project, ${mountPoint}`)
    if (context.signal?.aborted) return { stdout: '', stderr: '', exitCode: 130 }
    if (serverRunning() && startsDevServer(name, args, await packageJson())) {
      return { stdout: 'The dev server is already running: the preview shows it\n', stderr: '', exitCode: 0 }
    }
    const directory = context.cwd === mountPoint ? '/' : context.cwd.slice(mountPoint.length)
    try {
      const { code, killed } = await processes.run({ name, args, env: commandEnv(context), directory }, context.signal)
      return { stdout: '', stderr: '', exitCode: killed ? 130 : code }
    } catch (error) {
      return failure(name, error.message)
    }
  }
  return (names) => names.map((name) => defineCommand(name, (args, context) => run(name, args, context)))
}

// The session's dev server, as `npm run dev` or its script would start another.
function startsDevServer(name, args, packageJson) {
  const line = [name, ...args].join(' ')
  if (/^(npm|pnpm|yarn|bun) run dev$/.test(line) || /^(pnpm|yarn) dev$/.test(line)) return true
  if (name === 'next' && (args[0] === undefined || args[0] === 'dev')) return true
  return typeof packageJson?.scripts?.dev === 'string' && packageJson.scripts.dev.trim() === line
}

function failure(name, message) {
  return { stdout: '', stderr: `${name}: ${message}\n`, exitCode: 1 }
}

/** The variables the command line set (`export`, `NAME=value cmd`), not the shell's own. */
function commandEnv(context) {
  return Object.fromEntries(Object.entries(context.exportedEnv ?? {}).filter(([name]) => !shellVariables.has(name)))
}
