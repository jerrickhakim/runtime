// The line typed at a terminal's prompt, from the keys a terminal view sends: printable text, Backspace, ↑ and ↓
// through the lines run before, Enter, and Ctrl+D on an empty line (`exit`). It draws by writing ANSI text, so any
// view shows it (xterm.js, SwiftTerm). Keys between Enter and the next prompt aren't typed, but a paste of many lines
// runs them one at a time, each at its own prompt, as a shell does.

// A whole escape sequence: CSI (ESC [ params final) or SS3 (ESC O char). An unfinished one waits for the next input.
const escape = /^\x1b(?:\[[0-?]*[ -/]*[@-~]|O.)/
const unfinished = /^\x1b(?:\[[0-?]*[ -/]*|O?)$/

export class LineEditor {
  #write
  #onLine
  #prompt = ''
  #line = ''
  #history = []
  #back = 0
  #accepting = false
  #pending = '' // the start of an escape sequence, until the rest comes
  #queued = '' // what a paste had after its first line, typed at the next prompt
  #cols = 80

  /** `write(text)` draws; `onLine(line)` runs a line, and calls prompt() when it's done. */
  constructor({ write, onLine }) {
    this.#write = write
    this.#onLine = onLine
  }

  set cols(cols) {
    this.#cols = Math.max(1, cols)
  }

  /** Shows the prompt and takes keys again, typing what a paste left first. */
  prompt(text) {
    this.#prompt = text
    this.#write(text)
    this.#accepting = true
    if (this.#queued) {
      const queued = this.#queued
      this.#queued = ''
      this.type(queued)
    }
  }

  /** Drops the line being typed, and what a paste left, as Ctrl+C at a prompt does. */
  cancel() {
    this.#queued = ''
    if (!this.#accepting) return
    this.#line = ''
    this.#back = 0
    this.#write('^C\r\n')
    this.prompt(this.#prompt)
  }

  type(data) {
    if (!this.#accepting) return
    let rest = this.#pending + data
    this.#pending = ''
    while (rest && this.#accepting) {
      if (rest[0] === '\x1b') {
        const sequence = escape.exec(rest)?.[0]
        if (!sequence && unfinished.test(rest)) {
          this.#pending = rest
          break
        }
        // An escape that starts no sequence is dropped.
        if (!sequence) {
          rest = rest.slice(1)
          continue
        }
        if (sequence === '\x1b[A' || sequence === '\x1bOA') this.#recall(1)
        if (sequence === '\x1b[B' || sequence === '\x1bOB') this.#recall(-1)
        rest = rest.slice(sequence.length)
        continue
      }
      const char = String.fromCodePoint(rest.codePointAt(0))
      rest = rest.slice(char.length)
      if (char === '\r' || char === '\n') {
        if (char === '\r' && rest[0] === '\n') rest = rest.slice(1)
        this.#queued = rest
        rest = ''
        this.#enter()
      } else if (char === '\x7f' || char === '\b') {
        this.#redraw(Array.from(this.#line).slice(0, -1).join(''))
      } else if (char === '\x04') {
        if (!this.#line) {
          this.#line = 'exit'
          this.#write('exit')
          this.#enter()
        }
      } else if (char >= ' ') {
        this.#line += char
        this.#write(char)
      }
    }
  }

  #enter() {
    const line = this.#line.trim()
    this.#line = ''
    this.#back = 0
    this.#accepting = false
    this.#write('\r\n')
    if (line && this.#history.at(-1) !== line) this.#history.push(line)
    this.#onLine(line)
  }

  #recall(step) {
    const back = Math.max(0, Math.min(this.#history.length, this.#back + step))
    if (back === this.#back) return
    this.#back = back
    this.#redraw(back ? this.#history[this.#history.length - back] : '')
  }

  // Draws the prompt and `line` again in place of what's shown, over as many rows as the two wrapped onto: back to
  // the prompt's first row, clear from there down, write both.
  #redraw(line) {
    const shown = columns(this.#prompt) + columns(this.#line)
    const up = shown > 0 ? Math.floor((shown - 1) / this.#cols) : 0
    this.#write(`\r${up ? `\x1b[${up}A` : ''}\x1b[J${this.#prompt}${line}`)
    this.#line = line
  }
}

// The columns `text` takes in a terminal: none for its escape sequences, two for wide characters (CJK, emoji).
export function columns(text) {
  let count = 0
  for (const char of text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')) {
    const code = char.codePointAt(0)
    if (code < 0x20 || (code >= 0x300 && code < 0x370) || code === 0x200d || (code >= 0xfe00 && code <= 0xfe0f)) continue
    count += wide(code) ? 2 : 1
  }
  return count
}

function wide(code) {
  return (code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf) || (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) || (code >= 0xfe30 && code <= 0xfe4f) || (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) || (code >= 0x1f300 && code <= 0x1faff) || (code >= 0x20000 && code <= 0x3fffd)
}
