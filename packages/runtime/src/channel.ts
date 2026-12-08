// Calls to a session page over its MessagePort (session.js on the runtime's side): `{ id, type, ...payload }`,
// each one of host.js's page functions, answered with `{ type: 'done', id, result }` or
// `{ type: 'done', id, error, code }`. host.js's events arrive as `{ type: 'event', event, detail }`.

export interface Port {
  postMessage(message: unknown, transfer?: Transferable[]): void
  onmessage: ((event: MessageEvent) => void) | null
  close(): void
}

/** host.js's events, as a page receives them: the same ones Swift's `node<Event>` handlers get. */
export interface PageEvents {
  /** A console line, `level: text`. */
  log: string
  /** A command resolved and running. */
  spawn: { kind: 'install' | 'next-dev' | 'node' }
  /** A process's exit code. */
  exit: number
  /** Files the session's processes changed; paths are the runtime's ("/app/page.tsx"). */
  change: { kind: 'created' | 'modified' | 'deleted'; path: string }[]
  /** A console line of a process `exec` started, as `log` gives the session's own. */
  processOutput: { id: number; line: string }
  /** A process `exec` started ended, with its code. */
  processExit: { id: number; code: number }
  /** What a terminal shows, ANSI text. */
  terminalOutput: { id: number; data: string }
  /** A terminal ended, with its code. */
  terminalExit: { id: number; code: number }
}

export class CallError extends Error {
  readonly code: string | undefined

  constructor(message: string, code: string | undefined) {
    super(message)
    this.code = code
  }
}

export class Channel {
  #port: Port
  #nextId = 0
  #waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  #listeners = new Map<keyof PageEvents, Set<(detail: never) => void>>()
  #closed: Error | null = null

  constructor(port: Port) {
    this.#port = port
    port.onmessage = ({ data }) => {
      if (data?.type === 'event') {
        for (const listener of this.#listeners.get(data.event) ?? []) (listener as (detail: unknown) => void)(data.detail)
        return
      }
      if (data?.type !== 'done') return
      const waiting = this.#waiting.get(data.id)
      if (!waiting) return
      this.#waiting.delete(data.id)
      if (data.error !== undefined) waiting.reject(new CallError(String(data.error), data.code ?? undefined))
      else waiting.resolve(data.result)
    }
  }

  call<T = unknown>(type: string, payload: Record<string, unknown> = {}, transfer: Transferable[] = []): Promise<T> {
    if (this.#closed) return Promise.reject(this.#closed)
    return new Promise<T>((resolve, reject) => {
      const id = this.#nextId++
      this.#waiting.set(id, { resolve: resolve as (value: unknown) => void, reject })
      this.#port.postMessage({ ...payload, type, id }, transfer)
    })
  }

  on<E extends keyof PageEvents>(event: E, listener: (detail: PageEvents[E]) => void): () => void {
    const set = this.#listeners.get(event) ?? new Set()
    this.#listeners.set(event, set)
    set.add(listener as (detail: never) => void)
    return () => set.delete(listener as (detail: never) => void)
  }

  /** Every pending call fails with `reason`, and so does every later one. */
  close(reason: Error): void {
    if (this.#closed) return
    this.#closed = reason
    for (const { reject } of this.#waiting.values()) reject(reason)
    this.#waiting.clear()
    this.#listeners.clear()
    this.#port.onmessage = null
    this.#port.close()
  }
}
