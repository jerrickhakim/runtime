// A terminal: keys in, ANSI text out, as a PTY carries them. The line editor (line.js) takes the keys, the shell
// (shell.js) runs each line, and what they show goes out through `output` (Output, below). Ctrl+C ends the line
// running, or drops the one being typed; `exit` and Ctrl+D end the terminal.
import { LineEditor } from './line.js'
import { PROJECT } from './shell.js'

const color = { dim: '\x1b[2m', red: '\x1b[31m', cyan: '\x1b[36m', reset: '\x1b[0m' }
const DROPPED = `${color.dim}[… output dropped …]${color.reset}\r\n`

export class Terminal {
  #shell
  #output
  #editor
  #onExit
  #running = null
  #ended = false

  /** `shell`: Shell's. `output`: Output's. `onExit(code)`: the terminal ended. */
  constructor({ shell, output, onExit, cols = 80 }) {
    this.#shell = shell
    this.#output = output
    this.#onExit = onExit
    this.#editor = new LineEditor({ write: (text) => output.write(text), onLine: (line) => this.#run(line) })
    this.#editor.cols = cols
  }

  /** Shows the first prompt. */
  start() {
    this.#editor.prompt(this.#prompt())
  }

  /** Keys and pastes, as the view sends them. */
  input(data) {
    if (this.#ended) return
    const parts = data.split('\x03')
    parts.forEach((part, index) => {
      if (index > 0) this.#interrupt()
      if (part) this.#editor.type(part)
    })
  }

  resize(cols) {
    this.#editor.cols = cols
  }

  /** Ends it: what it runs is stopped, and `onExit` hears the code once its output is out. */
  end(code) {
    if (this.#ended) return
    this.#ended = true
    this.#running?.abort()
    this.#output.flush()
    this.#onExit(code)
  }

  #interrupt() {
    if (!this.#running) return this.#editor.cancel()
    this.#output.write(`${color.dim}^C${color.reset}\n`)
    this.#running.abort()
  }

  async #run(line) {
    const exit = /^exit(?:\s+(\d+))?$/.exec(line)
    if (exit) return this.end(Number(exit[1] ?? 0))
    if (line) {
      this.#running = new AbortController()
      try {
        const { signal } = this.#running
        const { stdout, stderr } = await this.#shell.exec(line, signal)
        this.#output.stdout(stdout)
        // just-bash says a line Ctrl+C ended was aborted; a shell shows the ^C alone.
        this.#output.stderr(signal.aborted ? stderr.replace(/^bash: execution aborted\n?/m, '') : stderr)
      } catch (error) {
        this.#output.stderr(`${error.message}\n`)
      } finally {
        this.#running = null
      }
    }
    if (!this.#ended) this.#editor.prompt(this.#prompt())
  }

  #prompt() {
    const cwd = this.#shell.cwd
    const here = cwd === PROJECT ? '~' : cwd.startsWith(`${PROJECT}/`) ? `~${cwd.slice(PROJECT.length)}` : cwd
    return `${color.cyan}${here}${color.reset} $ `
  }
}

/**
 * What a terminal shows, sent on in batches: at most one `send(text)` per `delay` ms, so a long install doesn't
 * cross to the host line by line. Newlines go out as "\r\n", as a PTY sends them. What's waiting is capped at
 * `limit` characters: past it, the oldest lines are dropped for a line saying so.
 */
export class Output {
  #send
  #limit
  #delay
  #pending = ''
  #timer = null

  constructor(send, { limit = 256 * 1024, delay = 16 } = {}) {
    this.#send = send
    this.#limit = limit
    this.#delay = delay
  }

  write(text) {
    if (!text) return
    this.#pending += text.replace(/\r?\n/g, '\r\n')
    if (this.#pending.length > this.#limit) {
      const cut = this.#pending.indexOf('\n', this.#pending.length - this.#limit)
      this.#pending = DROPPED + this.#pending.slice(cut + 1)
    }
    this.#timer ??= setTimeout(() => this.flush(), this.#delay)
  }

  stdout(text) {
    this.write(text)
  }

  stderr(text) {
    if (text) this.write(`${color.red}${text}${color.reset}`)
  }

  /** What the terminal says beside a command's output: what the runtime runs for it. */
  note(text) {
    this.write(`${color.dim}${text.replace(/\n?$/, '\n')}${color.reset}`)
  }

  flush() {
    clearTimeout(this.#timer)
    this.#timer = null
    if (!this.#pending) return
    const text = this.#pending
    this.#pending = ''
    this.#send(text)
  }
}
