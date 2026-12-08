// The runtime in a page: each session frames the runtime's session page (session.html) on the session's origin,
// hidden, and talks to it over a MessagePort the page asks for. The origin serves the runtime's folder at
// /__repogo/node/runtime/ (sw.js with `Service-Worker-Allowed: /`), and NodeFS routes when a session reads from
// them. A Service Worker serves the whole origin from the session, so one session runs per origin at a time.
import { Channel } from './channel.js'
import { RuntimeError } from './errors.js'
import { normalizeTree, projectPath } from './paths.js'
import { createSession } from './session.js'
import type { CreateOptions, FileTree, Runtime, Session } from './types.js'

export interface BootOptions {
  /** The session's origin, such as "https://preview-1.example.com": where the runtime's folder is served. */
  origin: string
  /** Where the hidden session page goes; the document's body by default. */
  container?: HTMLElement
  /** How long a session page has to ask for its port, in ms. */
  timeout?: number
  /**
   * Requests the app's server code makes to other sites go through the origin's server, which isn't held to CORS:
   * POST /__repogo/node/fetch, answered by `createFetchHandler` from `@repogo/runtime/server`. `true` gives each
   * session a random token; `{ token }` is one your server issued, to check in `authorize`. Off by default: the
   * runtime's fetch is the browser's, and only sites that allow CORS answer it.
   */
  outbound?: boolean | { token: string }
}

const SESSION_PAGE = '/__repogo/node/runtime/session.html'

export function boot({ origin, container, timeout = 30_000, outbound = false }: BootOptions): Runtime {
  const { origin: normalized } = new URL(origin)
  let current: Session | null = null

  return {
    async create(options: CreateOptions): Promise<Session> {
      if (current) throw new RuntimeError('session-unavailable', `${normalized} already runs a session; dispose it first`)
      const files = 'files' in options ? normalizeTree(options.files) : null
      const cwd = options.cwd === undefined ? '/' : projectPath(options.cwd)
      const frame = document.createElement('iframe')
      frame.hidden = true
      frame.title = 'Node runtime session'
      frame.src = `${normalized}${SESSION_PAGE}`
      // In a cross-origin isolated page the session is isolated too, if its origin sends the headers for it
      // (COEP, and CORP for a cross-origin frame). Elsewhere this does nothing.
      frame.allow = 'cross-origin-isolated'
      const release = () => {
        frame.remove()
        current = null
      }
      ;(container ?? document.body).append(frame)
      let channel: Channel
      try {
        channel = new Channel(await connect(frame, normalized, timeout))
      } catch (error) {
        release()
        throw error
      }
      try {
        const source = files
          ? { files: toTransfer(files), dependencies: 'dependencies' in options ? options.dependencies : undefined, shared: 'sharedFiles' in options && options.sharedFiles === true }
          : { fs: (options as { fs: unknown }).fs }
        await channel.call('mount', { source })
      } catch (error) {
        channel.close(new RuntimeError('disposed', 'The session was disposed'))
        release()
        throw new RuntimeError('session-unavailable', `The session couldn't mount its files: ${(error as Error).message}`, { cause: error })
      }
      const fetchToken = outbound === true ? crypto.randomUUID() : outbound ? outbound.token : null
      current = createSession(channel, { origin: normalized, env: options.env ?? {}, cwd, fetchToken, release })
      return current
    },
  }
}

// The port the session page asks for: it repeats its ask, with its load's id, until answered.
function connect(frame: HTMLIFrameElement, origin: string, timeout: number): Promise<MessagePort> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      removeEventListener('message', onMessage)
      reject(new RuntimeError('session-unavailable', `${origin}${SESSION_PAGE} didn't answer within ${timeout} ms; is the runtime's folder served there?`))
    }, timeout)
    function onMessage(event: MessageEvent) {
      if (event.origin !== origin || event.source !== frame.contentWindow || event.data?.type !== 'repogo-session-ready') return
      removeEventListener('message', onMessage)
      clearTimeout(timer)
      const { port1, port2 } = new MessageChannel()
      ;(event.source as Window).postMessage({ type: 'repogo-session', load: event.data.load }, origin, [port2])
      resolve(port1)
    }
    addEventListener('message', onMessage)
  })
}

// Copies, so the session's record of the files stays the caller's to read.
function toTransfer(files: FileTree): FileTree {
  return Object.fromEntries(Object.entries(files).map(([path, contents]) => [path, typeof contents === 'string' ? contents : contents.slice()]))
}
