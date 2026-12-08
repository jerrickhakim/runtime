// A console's lines, kept for a view to draw: the runtime's `level: text` lines, from wherever they come. A session
// gives them through `session.on('log')` (`logs.follow(session)`); RepoGo's app could hand over the same lines its
// `nodeLog` handler gets (`logs.push(line)`). Nothing here draws: a view reads `entries`, and draws again when
// `subscribe`'s listener runs. `ansiSpans` splits a line's colours for it.

export type LogLevel = 'log' | 'info' | 'warn' | 'error'

export interface LogEntry {
  /** Counts up from 1, never reused: a key for a view. */
  readonly id: number
  readonly level: LogLevel
  /** Warnings and errors are stderr, as a process's streams have them. */
  readonly stream: 'stdout' | 'stderr'
  readonly text: string
  /** `Date.now()` when it came. */
  readonly time: number
  /** A `lifecycle {json}` line: the runtime's metrics, which a process's stdout leaves out. */
  readonly metric: boolean
  /** A line the view's own side added (`note`), such as a restart, rather than the runtime's. */
  readonly note: boolean
}

export interface LogBufferOptions {
  /** The lines kept; the oldest go first. 2000 by default. */
  limit?: number
}

export interface LogBuffer {
  /** The lines kept, oldest first. A new array each time they change, so a view can compare it. */
  readonly entries: readonly LogEntry[]
  /** A runtime line, `level: text` (a line without a level is `log`). */
  push(line: string): void
  /** A line of the view's own, such as "Restarting…". */
  note(text: string, level?: LogLevel): void
  clear(): void
  /** Takes a session's lines (or anything with its `on('log')`) until the function returned is called. */
  follow(source: { on(event: 'log', listener: (detail: { line: string }) => void): () => void }): () => void
  /** Runs `listener` once after each batch of changes (a microtask later); returns the function that stops it. */
  subscribe(listener: () => void): () => void
}

const LEVEL = /^(log|info|warn|error): ([\s\S]*)$/

/** A runtime line as an entry, without its id. */
export function parseLogLine(line: string, time = Date.now()): Omit<LogEntry, 'id'> {
  const match = LEVEL.exec(line)
  const level = (match?.[1] ?? 'log') as LogLevel
  const text = (match ? match[2]! : line).replace(/\n+$/, '')
  return { level, stream: level === 'warn' || level === 'error' ? 'stderr' : 'stdout', text, time, metric: text.startsWith('lifecycle '), note: false }
}

export function createLogBuffer({ limit = 2000 }: LogBufferOptions = {}): LogBuffer {
  let kept: LogEntry[] = []
  let shown: readonly LogEntry[] = []
  let nextId = 1
  let queued = false
  const listeners = new Set<() => void>()

  function changed() {
    if (queued) return
    queued = true
    queueMicrotask(() => {
      queued = false
      shown = kept.slice()
      for (const listener of listeners) listener()
    })
  }
  function add(entry: Omit<LogEntry, 'id'>) {
    kept.push({ id: nextId++, ...entry })
    if (kept.length > limit) kept.splice(0, kept.length - limit)
    changed()
  }

  return {
    get entries() {
      return shown
    },
    push: (line) => add(parseLogLine(line)),
    note: (text, level = 'info') => add({ level, stream: level === 'warn' || level === 'error' ? 'stderr' : 'stdout', text, time: Date.now(), metric: false, note: true }),
    clear() {
      kept = []
      changed()
    },
    follow: (source) => source.on('log', ({ line }) => add(parseLogLine(line))),
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

// MARK: colours

/** A run of a line's text in one style. `fg` and `bg` are a colour's number (0–15 the terminal's own, which a view
 * themes; 16–255 xterm's) or a `#rrggbb`. */
export interface AnsiSpan {
  text: string
  fg?: number | string
  bg?: number | string
  bold?: boolean
  dim?: boolean
  italic?: boolean
  underline?: boolean
}

type Style = Omit<AnsiSpan, 'text'>

// CSI sequences (colours are `m`; the rest, cursor moves and erases, are dropped) and OSC ones (hyperlinks, titles).
const ESCAPES = /\x1b\[([0-9;]*)([A-Za-z])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g

/** A line split where its ANSI colours change, the escapes taken out. */
export function ansiSpans(text: string): AnsiSpan[] {
  const spans: AnsiSpan[] = []
  let style: Style = {}
  let at = 0
  const take = (end: number) => {
    if (end > at) spans.push({ text: text.slice(at, end), ...style })
  }
  for (const match of text.matchAll(ESCAPES)) {
    take(match.index)
    at = match.index + match[0].length
    if (match[2] === 'm') style = applySGR(style, match[1]!)
  }
  take(text.length)
  return spans
}

/** A colour's number as CSS: 16–255 from xterm's cube and greys. 0–15 are the theme's, so they have none. */
export function ansiColor(color: number | string): string | undefined {
  if (typeof color === 'string') return color
  if (color < 16) return undefined
  if (color >= 232) {
    const grey = 8 + (color - 232) * 10
    return hex(grey, grey, grey)
  }
  const cube = color - 16
  const level = (n: number) => (n === 0 ? 0 : 55 + n * 40)
  return hex(level(Math.floor(cube / 36)), level(Math.floor(cube / 6) % 6), level(cube % 6))
}

function hex(...channels: number[]) {
  return `#${channels.map((n) => n.toString(16).padStart(2, '0')).join('')}`
}

function applySGR(current: Style, params: string): Style {
  const style = { ...current }
  const codes = params === '' ? [0] : params.split(';').map(Number)
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i]!
    if (code === 0) for (const key of Object.keys(style)) delete style[key as keyof Style]
    else if (code === 1) style.bold = true
    else if (code === 2) style.dim = true
    else if (code === 3) style.italic = true
    else if (code === 4) style.underline = true
    else if (code === 22) { delete style.bold; delete style.dim }
    else if (code === 23) delete style.italic
    else if (code === 24) delete style.underline
    else if (code >= 30 && code <= 37) style.fg = code - 30
    else if (code >= 90 && code <= 97) style.fg = code - 90 + 8
    else if (code === 39) delete style.fg
    else if (code >= 40 && code <= 47) style.bg = code - 40
    else if (code >= 100 && code <= 107) style.bg = code - 100 + 8
    else if (code === 49) delete style.bg
    else if (code === 38 || code === 48) {
      // 38;5;n and 38;2;r;g;b (48 for the background).
      const key = code === 38 ? 'fg' : 'bg'
      if (codes[i + 1] === 5 && codes[i + 2] !== undefined) {
        style[key] = codes[i + 2]!
        i += 2
      } else if (codes[i + 1] === 2 && codes[i + 4] !== undefined) {
        style[key] = hex(codes[i + 2]!, codes[i + 3]!, codes[i + 4]!)
        i += 4
      }
    }
  }
  return style
}
