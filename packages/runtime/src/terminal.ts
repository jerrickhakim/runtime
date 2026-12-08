// A session's terminal over its channel: host.js's repogoTerminal* calls, and its `terminalOutput` and
// `terminalExit` events, which session.ts hands here by the terminal's id. The shell itself runs in the session
// page, in a worker of its own (packages/node/src/terminal/), the same one RepoGo's app opens.
import type { Channel } from './channel.js'
import type { Terminal } from './types.js'

// Chunks queued beyond this, unread, are dropped rather than kept without bound.
const QUEUE_LIMIT = 1000

export class SessionTerminal implements Terminal {
  readonly id: number
  readonly output: ReadableStream<string>
  readonly exited: Promise<number>
  #channel: Channel
  #out!: ReadableStreamDefaultController<string>
  #exit!: (code: number) => void
  #done = false

  constructor(id: number, channel: Channel) {
    this.id = id
    this.#channel = channel
    this.output = new ReadableStream<string>({ start: (controller) => { this.#out = controller } })
    this.exited = new Promise((resolve) => { this.#exit = resolve })
  }

  write(data: string): void {
    if (!this.#done) this.#channel.call('terminalInput', { terminal: this.id, data }).catch(() => {})
  }

  resize(cols: number, rows: number): void {
    if (!this.#done) this.#channel.call('terminalResize', { terminal: this.id, cols, rows }).catch(() => {})
  }

  async close(): Promise<void> {
    if (this.#done) return
    // The page sends `terminalExit` before it answers, so it has ended by then; 0 if the page is gone.
    await this.#channel.call('terminalClose', { terminal: this.id }).catch(() => {})
    this.ended(0)
  }

  /** What the page sent to show. */
  received(data: string): void {
    if (!this.#done && (this.#out.desiredSize ?? 0) > -QUEUE_LIMIT) this.#out.enqueue(data)
  }

  /** It ended, with `code`: the page said so, or the session went. */
  ended(code: number): void {
    if (this.#done) return
    this.#done = true
    this.#out.close()
    this.#exit(code)
  }
}
