// A terminal's shell: just-bash, with the project's files at /project (files.js) and the commands that need Node run
// on the runtime (commands.js). Everything else (pipes, redirects, globs, grep, sed, jq, find) is just-bash's own.
// just-bash starts each line afresh, so the shell carries what a line changed (`cd`, `export`) to the next.
import { Bash, InMemoryFs, MountableFs } from 'just-bash'
import { packageCommandNames, RUNTIME_COMMANDS, runtimeCommands } from './commands.js'
import { ProjectFiles } from './files.js'

export const PROJECT = '/project'

export class Shell {
  #bash
  #files
  #commands
  #registered = new Set()
  #env

  /** `transport`: the files' (files.js). `processes`, `serverRunning`: as commands.js takes them. */
  constructor({ transport, processes, serverRunning, env = {} }) {
    this.#files = new ProjectFiles(transport, { mountPoint: PROJECT })
    // The rest of the file system is the terminal's, gone with it: /tmp for scratch, / for what isn't the project.
    const scratch = new InMemoryFs()
    scratch.mkdirSync('/tmp', { recursive: true })
    const fs = new MountableFs({ base: scratch, mounts: [{ mountPoint: PROJECT, filesystem: this.#files }] })
    this.#commands = runtimeCommands({ processes, mountPoint: PROJECT, serverRunning, packageJson: () => this.#packageJson() })
    // Without defense in depth: it blocks globals (setTimeout, Function) while a line runs, against code the shell
    // runs breaking out. This shell runs no code of its own (no js-exec or python): its commands are just-bash's and
    // the runtime's, which run in workers of their own.
    this.#bash = new Bash({ fs, cwd: PROJECT, env: { ...env, HOME: PROJECT }, defenseInDepth: false })
    this.#env = this.#bash.getEnv()
  }

  /** Where the next line runs. */
  get cwd() {
    return this.#env.PWD ?? PROJECT
  }

  /** Runs a line; its output once it ends (a runtime command's goes to the terminal as it comes). */
  async exec(line, signal) {
    await this.#registerPackageCommands()
    const { stdout, stderr, exitCode, env } = await this.#bash.exec(line, { env: this.#env, cwd: this.cwd, replaceEnv: true, signal })
    // `$?` is the line's own; the rest is what it left for the next.
    const { '?': _status, ...next } = env
    this.#env = next
    return { stdout, stderr, exitCode }
  }

  async #packageJson() {
    try {
      return JSON.parse(await this.#files.readFile('/package.json'))
    } catch {
      return null
    }
  }

  // node and the package managers, then each of the project's packages' commands once it has them.
  async #registerPackageCommands() {
    const names = [...new Set([...RUNTIME_COMMANDS, ...packageCommandNames(await this.#packageJson())])].filter((name) => !this.#registered.has(name))
    if (!names.length) return
    for (const command of this.#commands(names)) {
      this.#bash.registerCommand(command)
      this.#registered.add(command.name)
    }
  }
}
